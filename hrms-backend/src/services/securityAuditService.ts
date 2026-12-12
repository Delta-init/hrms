import { Types } from "mongoose";
import { Asset } from "../models/Asset.js";
import { Employee } from "../models/Employee.js";
import { Department } from "../models/Department.js";
import { User } from "../models/User.js";
import { Organization } from "../models/Organization.js";
import { SecurityAudit, SecurityAuditRound, AUDIT_CHECKS, CHECK_KEYS, MAX_FILES } from "../models/SecurityAudit.js";
import { publicUrl } from "./uploadService.js";
import { scoped, getOrgId, runWithOrg } from "../utils/orgContext.js";
import { todayInTz, zonedTimeToUtc } from "../utils/schedule.js";
import { notify } from "./notificationService.js";
import { sendMail } from "../utils/mailer.js";

/* Monthly security audits (2026-12-12). See models/SecurityAudit.ts. */

const fail = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const LAPTOP = /\b(laptops?|notebooks?|macbooks?|surface|thinkpad|elitebook|probook|latitude|inspiron|ideapad|chromebook)\b/i;

export const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
/** Working days from `from` on: no Saturday, no Sunday, none of the holidays. */
export function* workingDays(from: string, holidays: string[]) {
  const off = new Set(holidays);
  for (let d = from, i = 0; i < 400; d = addDays(d, 1), i++) if (weekday(d) !== 0 && weekday(d) !== 6 && !off.has(d)) yield d;
}
const tzOf = async () => {
  const org = await Organization.findById(getOrgId()).select("settings.timeZone").lean<{ settings?: { timeZone?: string } } | null>();
  return org?.settings?.timeZone || "Asia/Dubai";
};
const nameOf = async (userId: string) => (await User.findById(userId).select("name").lean<{ name?: string } | null>())?.name ?? "";
const tagSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

type FileRow = { key: string; name?: string; at?: Date; byName?: string; removedAt?: Date | null; removedByName?: string };
/** Files as the screens want them: a link for each one still attached; removed ones named, no link. */
export const withUrls = <T extends { files?: FileRow[] }>(doc: T): T => ({
  ...doc,
  files: (doc.files ?? []).map((f) => ({ name: f.name, at: f.at, byName: f.byName, removedAt: f.removedAt ?? null, removedByName: f.removedByName ?? "", key: f.key, url: f.removedAt ? "" : publicUrl(f.key) })),
});

export interface PlanInput { startDate: string; minutesPerMachine?: number; perDay?: number; slots?: string[]; holidays?: string[]; auditors?: string[] }

type Machine = {
  asset: Types.ObjectId; assetTag: string; assetName: string; kind: "pc" | "laptop"; office: string; location: string;
  department: string; holderName: string; holderUser: Types.ObjectId | null; inRepair: boolean;
};

/** The machines ticked for the audit, as the plan copies them. */
async function machines(): Promise<Machine[]> {
  const assets: any[] = await Asset.find(scoped({ securityAudit: true, status: { $ne: "retired" } }))
    .select("name category assetTag branch location status assignedTo assignedDepartment").lean();
  const emps: any[] = await Employee.find({ _id: { $in: assets.map((a) => a.assignedTo).filter(Boolean) } }).select("name user department").lean();
  const empById = new Map(emps.map((e) => [String(e._id), e]));
  const deptIds = [...assets.map((a) => a.assignedDepartment), ...emps.map((e) => e.department)].filter(Boolean);
  const depts = new Map((await Department.find({ _id: { $in: deptIds } }).select("name").lean<any[]>()).map((d) => [String(d._id), d.name as string]));
  return assets.map((a) => {
    const emp = a.assignedTo ? empById.get(String(a.assignedTo)) : null;
    return {
      asset: a._id, assetTag: a.assetTag, assetName: a.name,
      kind: a.category === "laptop" || LAPTOP.test(a.name ?? "") ? "laptop" : "pc",
      office: (a.branch ?? "").trim() || "(no office)", location: a.location ?? "",
      department: a.assignedDepartment ? depts.get(String(a.assignedDepartment)) ?? "" : emp?.department ? depts.get(String(emp.department)) ?? "" : "",
      holderName: emp?.name ?? (a.assignedDepartment ? "Shared" : ""), holderUser: emp?.user ?? null,
      inRepair: a.status === "maintenance",
    };
  });
}

/**
 * The order a month runs in: office by office, the office with the most PCs first, PCs before laptops inside it;
 * machines in repair last, when they're back. A new office starts a new day, so nobody crosses town mid-morning.
 */
export function orderMachines<T extends Pick<Machine, "office" | "kind" | "assetTag" | "inRepair">>(list: T[]): T[][] {
  const live = list.filter((m) => !m.inRepair);
  const offices = [...new Set(live.map((m) => m.office))];
  const pcs = (o: string) => live.filter((m) => m.office === o && m.kind === "pc").length;
  const all = (o: string) => live.filter((m) => m.office === o).length;
  offices.sort((a, b) => pcs(b) - pcs(a) || all(b) - all(a) || a.localeCompare(b));
  const groups = offices.map((o) => live.filter((m) => m.office === o).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "pc" ? -1 : 1) || tagSort(a.assetTag, b.assetTag)));
  const repair = list.filter((m) => m.inRepair).sort((a, b) => tagSort(a.assetTag, b.assetTag));
  if (repair.length) groups.push(repair);
  return groups;
}

export class SecurityAuditService {
  async rounds() {
    const rounds = await SecurityAuditRound.find(scoped({})).sort({ month: -1 }).lean();
    const counts = await SecurityAudit.aggregate([
      { $match: { round: { $in: rounds.map((r) => r._id) } } },
      { $group: { _id: "$round", total: { $sum: 1 }, done: { $sum: { $cond: [{ $eq: ["$status", "done"] }, 1, 0] } }, issues: { $sum: { $cond: [{ $eq: ["$result", "issues"] }, 1, 0] } } } },
    ]);
    const byId = new Map(counts.map((c) => [String(c._id), c]));
    return rounds.map((r) => ({ ...r, total: byId.get(String(r._id))?.total ?? 0, done: byId.get(String(r._id))?.done ?? 0, issues: byId.get(String(r._id))?.issues ?? 0 }));
  }

  async round(id: string) {
    const round = await SecurityAuditRound.findOne(scoped({ _id: id })).populate("auditors", "name email").lean();
    if (!round) throw fail("Plan not found", 404);
    const audits = await SecurityAudit.find({ round: round._id }).sort({ date: 1, time: 1 }).lean();
    return { round: withUrls(round as any), audits: audits.map((a) => withUrls(a as any)) };
  }

  /** What would be planned — the machines ticked and how many days they take. */
  async machines() {
    const list = await machines();
    return { machines: list, pcs: list.filter((m) => m.kind === "pc").length, laptops: list.filter((m) => m.kind === "laptop").length, inRepair: list.filter((m) => m.inRepair).length };
  }

  async plan(input: PlanInput, actorId: string) {
    if (!DATE.test(input.startDate ?? "")) throw fail("Pick the first day of the audit month");
    const perDay = Math.round(input.perDay ?? 8);
    const minutes = Math.round(input.minutesPerMachine ?? 30);
    const slots = (input.slots?.length ? input.slots : ["10:00", "10:30", "11:00", "11:30", "14:00", "14:30", "15:00", "15:30"]).map((s) => s.trim()).filter(Boolean);
    if (slots.some((s) => !TIME.test(s))) throw fail("Times must look like 10:30");
    if (new Set(slots).size !== slots.length) throw fail("The same time is in the list twice");
    slots.sort();
    if (perDay < 1 || perDay > slots.length) throw fail(`Machines a day must be between 1 and the ${slots.length} times given`);
    if (minutes < 5 || minutes > 240) throw fail("Minutes per machine must be between 5 and 240");
    const holidays = (input.holidays ?? []).filter((h) => DATE.test(h));
    const month = input.startDate.slice(0, 7);
    if (await SecurityAuditRound.exists(scoped({ month }))) throw fail(`${month} is already planned — delete that plan first to plan it again`, 409);
    const list = await machines();
    if (!list.length) throw fail("No machines are ticked for the security audit. Tick “Include in monthly security audit” on the assets first.");
    const auditors = [...new Set((input.auditors ?? []).filter((a) => Types.ObjectId.isValid(a)))];
    const tz = await tzOf();

    const round = await SecurityAuditRound.create({
      organization: getOrgId(), month, startDate: input.startDate, minutesPerMachine: minutes, perDay, slots, holidays,
      auditors: auditors.length ? auditors : [actorId], createdBy: actorId, createdByName: await nameOf(actorId),
    });
    const days = workingDays(input.startDate, holidays);
    const rows: Record<string, unknown>[] = [];
    let order = 0;
    for (const group of orderMachines(list)) {
      let day = "";
      group.forEach((m, i) => {
        if (i % perDay === 0) day = days.next().value as string;
        const time = slots[i % perDay]!;
        rows.push({ organization: getOrgId(), round: round._id, ...m, order: order++, date: day, time, startsAt: zonedTimeToUtc(day, time, tz) });
      });
    }
    try { await SecurityAudit.insertMany(rows); } catch (e) { await SecurityAuditRound.deleteOne({ _id: round._id }); await SecurityAudit.deleteMany({ round: round._id }); throw e; }
    return this.round(String(round._id));
  }

  async removeRound(id: string) {
    const round = await SecurityAuditRound.findOne(scoped({ _id: id }));
    if (!round) throw fail("Plan not found", 404);
    const done = await SecurityAudit.countDocuments({ round: round._id, status: "done" });
    if (done) throw fail(`${done} machine(s) in this plan are already audited, so it can't be deleted`);
    await SecurityAudit.deleteMany({ round: round._id });
    await round.deleteOne();
    return { deleted: true };
  }

  private async audit(id: string) {
    const a = await SecurityAudit.findOne(scoped({ _id: id }));
    if (!a) throw fail("Audit not found", 404);
    return a;
  }

  /** The checklist filled in: every item pass, fail or n/a. Any fail makes the result "issues". Can be redone. */
  async record(id: string, input: { checks: Array<{ key: string; result: string; note?: string }>; notes?: string }, actorId: string) {
    const a = await this.audit(id);
    const given = new Map((input.checks ?? []).map((c) => [c.key, c]));
    const missing = AUDIT_CHECKS.filter((c) => !["pass", "fail", "na"].includes(given.get(c.key)?.result ?? ""));
    if (missing.length) throw fail(`Mark every item — still open: ${missing.map((m) => m.label).join(", ")}`);
    const before = new Map(a.checks.map((c: any) => [c.key, c]));
    a.set("checks", CHECK_KEYS.map((key) => {
      const g = given.get(key)!; const old: any = before.get(key);
      // A fail that was already fixed and is still a fail keeps its fix; anything else starts clean.
      const keepFix = g.result === "fail" && old?.result === "fail" && old.fixedAt;
      return { key, result: g.result, note: (g.note ?? "").slice(0, 300), fixedAt: keepFix ? old.fixedAt : null, fixedByName: keepFix ? old.fixedByName : "", fixedNote: keepFix ? old.fixedNote : "" };
    }));
    a.result = a.checks.some((c: any) => c.result === "fail") ? "issues" : "pass";
    a.status = "done";
    a.notes = (input.notes ?? "").slice(0, 1000);
    a.auditor = new Types.ObjectId(actorId) as never;
    a.auditorName = await nameOf(actorId);
    a.doneAt = new Date();
    await a.save();
    return a.toObject();
  }

  /** Couldn't be done at its time: rebook it into the first free slot after its day (never before tomorrow), in the plan's own times. */
  async miss(id: string, why: string, actorId: string) {
    const a = await this.audit(id);
    if (a.status === "done") throw fail("This machine is already audited");
    if (!why?.trim()) throw fail("Say why it couldn't be done");
    const round = await SecurityAuditRound.findById(a.round).lean<any>();
    const tz = await tzOf();
    const taken = new Set((await SecurityAudit.find({ round: a.round, _id: { $ne: a._id } }).select("date time").lean<any[]>()).map((x) => `${x.date} ${x.time}`));
    // Never its own slot again: the day after it was due, and never before tomorrow.
    const from = [addDays(todayInTz(tz), 1), addDays(a.date, 1), round.startDate].sort().pop()!;
    const slots: string[] = round.slots.slice(0, round.perDay);
    for (const d of workingDays(from, round.holidays)) {
      const t = slots.find((s) => !taken.has(`${d} ${s}`));
      if (t) return this.place(a, d, t, `Missed: ${why.trim()}`, actorId, tz);
    }
    throw fail("No free slot found in the next year");
  }

  async move(id: string, input: { date: string; time: string; why?: string }, actorId: string) {
    const a = await this.audit(id);
    if (a.status === "done") throw fail("This machine is already audited");
    if (!DATE.test(input.date ?? "") || !TIME.test(input.time ?? "")) throw fail("Pick a date and a time");
    if (await SecurityAudit.exists({ round: a.round, _id: { $ne: a._id }, date: input.date, time: input.time })) throw fail("Another machine already has that time");
    return this.place(a, input.date, input.time, input.why?.trim() || "Moved", actorId, await tzOf());
  }

  private async place(a: any, date: string, time: string, why: string, actorId: string, tz: string) {
    a.moves.push({ from: `${a.date} ${a.time}`, to: `${date} ${time}`, why: why.slice(0, 200), byName: await nameOf(actorId), at: new Date() });
    a.date = date; a.time = time; a.startsAt = zonedTimeToUtc(date, time, tz); a.remindedAt = null;
    await a.save();
    return a.toObject();
  }

  async fix(id: string, key: string, note: string, actorId: string) {
    const a = await this.audit(id);
    const c: any = a.checks.find((x: any) => x.key === key);
    if (!c || c.result !== "fail") throw fail("That item didn't fail");
    if (c.fixedAt) throw fail("Already marked fixed");
    c.fixedAt = new Date(); c.fixedByName = await nameOf(actorId); c.fixedNote = (note ?? "").slice(0, 300);
    await a.save();
    return a.toObject();
  }

  /** Every failed item not yet fixed, newest first. */
  async openIssues() {
    return SecurityAudit.find(scoped({ status: "done", checks: { $elemMatch: { result: "fail", fixedAt: null } } }))
      .select("assetTag assetName office department holderName date doneAt auditorName checks round").sort({ doneAt: -1 }).lean();
  }

  async forAsset(assetId: string) {
    return (await SecurityAudit.find(scoped({ asset: assetId })).sort({ date: -1 }).limit(24).lean()).map((a) => withUrls(a as any));
  }

  /* ── documents ── */

  private async target(kind: "audit" | "round", id: string) {
    const doc: any = kind === "audit" ? await SecurityAudit.findOne(scoped({ _id: id })) : await SecurityAuditRound.findOne(scoped({ _id: id }));
    if (!doc) throw fail(kind === "audit" ? "Audit not found" : "Plan not found", 404);
    return doc;
  }

  async addFiles(kind: "audit" | "round", id: string, files: Array<{ key: string; name: string }>, actorId: string) {
    if (!files.length) throw fail("Choose a file to attach");
    const doc = await this.target(kind, id);
    const live = doc.files.filter((f: FileRow) => !f.removedAt).length;
    if (live + files.length > MAX_FILES) throw fail(`At most ${MAX_FILES} files — ${live} already attached`);
    const byName = await nameOf(actorId);
    for (const f of files) doc.files.push({ key: f.key, name: (f.name || "Document").slice(0, 150), at: new Date(), byName });
    await doc.save();
    return withUrls(doc.toObject());
  }

  /** Taken off the list, never deleted from storage: who and when stay on record. */
  async removeFile(kind: "audit" | "round", id: string, key: string, actorId: string) {
    const doc = await this.target(kind, id);
    const f = doc.files.find((x: FileRow) => x.key === key && !x.removedAt);
    if (!f) throw fail("File not found", 404);
    f.removedAt = new Date(); f.removedByName = await nameOf(actorId);
    await doc.save();
    return withUrls(doc.toObject());
  }

  /* ── this month against the last planned month before it ── */

  async compare(id: string) {
    const round: any = await SecurityAuditRound.findOne(scoped({ _id: id })).lean();
    if (!round) throw fail("Plan not found", 404);
    const prev: any = await SecurityAuditRound.findOne(scoped({ month: { $lt: round.month } })).sort({ month: -1 }).lean();
    const now: any[] = await SecurityAudit.find({ round: round._id }).lean();
    const before: any[] = prev ? await SecurityAudit.find({ round: prev._id }).lean() : [];
    const head = (list: any[]) => {
      const done = list.filter((a) => a.status === "done");
      return { total: list.length, done: done.length, passed: done.filter((a) => a.result === "pass").length, issues: done.filter((a) => a.result === "issues").length };
    };
    const failed = (a: any) => a.status === "done" ? (a.checks ?? []).filter((c: any) => c.result === "fail").map((c: any) => c.key as string) : [];
    const perCheck = AUDIT_CHECKS.map((c) => ({
      key: c.key, label: c.label,
      now: now.filter((a) => failed(a).includes(c.key)).length,
      before: before.filter((a) => failed(a).includes(c.key)).length,
    }));
    const offices = [...new Set([...now, ...before].map((a) => a.office))].sort();
    const perOffice = offices.map((office) => ({ office, now: head(now.filter((a) => a.office === office)), before: head(before.filter((a) => a.office === office)) }));
    const prevByAsset = new Map(before.map((a) => [String(a.asset), a]));
    const nowAssets = new Set(now.map((a) => String(a.asset)));
    const line = (a: any, items: string[] = []) => ({ assetTag: a.assetTag, assetName: a.assetName, office: a.office, holderName: a.holderName, items: items.map((k) => AUDIT_CHECKS.find((c) => c.key === k)?.label ?? k) });
    const newProblems: any[] = [], fixed: any[] = [], stillFailing: any[] = [], newThisMonth: any[] = [];
    for (const a of now) {
      const p = prevByAsset.get(String(a.asset));
      if (!p) { if (prev) newThisMonth.push(line(a)); continue; }
      if (a.status !== "done" || p.status !== "done") continue;
      const fNow = failed(a), fBefore = failed(p);
      if (a.result === "issues" && p.result === "pass") newProblems.push(line(a, fNow));
      if (a.result === "pass" && p.result === "issues") fixed.push(line(a, fBefore));
      const both = fNow.filter((k: string) => fBefore.includes(k));
      if (both.length) stillFailing.push(line(a, both));
    }
    return {
      month: round.month, previousMonth: prev?.month ?? null,
      headline: { now: head(now), before: prev ? head(before) : null },
      perCheck, perOffice,
      machines: {
        newProblems, fixed, stillFailing, newThisMonth,
        notAuditedYet: now.filter((a) => a.status !== "done").map((a) => line(a)),
        goneSinceLastMonth: before.filter((a) => !nowAssets.has(String(a.asset))).map((a) => line(a)),
      },
    };
  }

  async people() {
    return User.find(scoped({ status: "active" })).select("name email").sort({ name: 1 }).lean();
  }
}

/* ── the job: the day-before notice to whoever uses the machine, and the auditors' morning list ── */

function inOrg<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => runWithOrg({ orgId, isSuperAdmin: false }, () => { fn().then(resolve, reject); }));
}
const clock = (tz: string, now: Date) => now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz });
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export async function runSecurityAuditJob(now = new Date()) {
  const orgs = await Organization.find({ status: "active" }).select("_id name settings.timeZone").lean<Array<{ _id: Types.ObjectId; name?: string; settings?: { timeZone?: string } }>>();
  let told = 0, lists = 0;
  for (const org of orgs) {
    await inOrg(String(org._id), async () => {
      const tz = org.settings?.timeZone || "Asia/Dubai";
      const today = todayInTz(tz, now);
      const hhmm = clock(tz, now);

      // The morning list, once a day per plan, from 08:00.
      if (hhmm >= "08:00") {
        const rounds = await SecurityAuditRound.find({ organization: org._id, morningListFor: { $ne: today } }).lean<any[]>();
        for (const r of rounds) {
          const due = await SecurityAudit.find({ round: r._id, date: today, status: "scheduled" }).sort({ time: 1 }).select("assetTag time office").lean<any[]>();
          if (due.length) {
            await notify({
              users: r.auditors, kind: "reminder", organization: org._id, href: "/security-audits",
              title: `Security audits today: ${due.length} machine${due.length === 1 ? "" : "s"}`,
              body: `From ${due[0].time} — ${[...new Set(due.map((d) => d.office))].join(", ")}`,
            });
            lists++;
          }
          await SecurityAuditRound.updateOne({ _id: r._id }, { $set: { morningListFor: today } });
        }
      }

      // The day before, from 09:00: the person using the machine.
      if (hhmm >= "09:00") {
        const tomorrow = addDays(today, 1);
        const due = await SecurityAudit.find({ organization: org._id, date: tomorrow, status: "scheduled", remindedAt: null, holderUser: { $ne: null } }).lean<any[]>();
        for (const a of due) {
          const round = await SecurityAuditRound.findById(a.round).select("minutesPerMachine").lean<any>();
          const mins = round?.minutesPerMachine ?? 30;
          const what = `${a.kind === "laptop" ? "laptop" : "computer"} ${a.assetTag}`;
          await notify({
            users: [a.holderUser], kind: "reminder", organization: org._id, href: "",
            title: `Security check on your ${what} tomorrow at ${a.time}`,
            body: `It takes about ${mins} minutes. Keep it on and logged in, and save your work before.`,
          });
          const u = await User.findById(a.holderUser).select("email name").lean<any>();
          if (u?.email) {
            await sendMail({
              to: u.email, organization: org._id,
              subject: `Security check on your ${what} — ${longDay(tomorrow)} at ${a.time}`,
              html: `<p>Hi ${u.name ?? ""},</p><p>Your ${what} (${a.assetName}) has its monthly security check on <b>${longDay(tomorrow)} at ${a.time}</b>. It takes about ${mins} minutes.</p><p>Please keep it switched on and logged in at that time, and save your work before. If that time doesn't work, tell HR or IT.</p><p>— ${org.name ?? "HRMS"}</p>`,
            });
          }
          await SecurityAudit.updateOne({ _id: a._id }, { $set: { remindedAt: now } });
          told++;
        }
      }
    });
  }
  return { told, lists };
}
