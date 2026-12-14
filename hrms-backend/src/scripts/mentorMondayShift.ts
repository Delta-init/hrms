/**
 * The Dubai mentors work 10am–7pm on Mondays (the user, 2026-12-14: "monday all mentors shift will change to 10 - 7"
 * — every Monday from Mon 21 Dec 2026; the rest of the week as it is; a mentor whose day off is Monday keeps it off).
 *
 * A work schedule has one set of hours for all its days, so this is done with the HRMS's roster: one roster
 * assignment per mentor per Monday, to the "10:00am - 7:00pm" schedule (Asia/Dubai, 10:00–19:00), covering that
 * Monday in Dubai — 00:00 to 23:59:59 Dubai time — so clock-in, attendance and the mentor calendars (CS Portal, LMS)
 * read 10–7 on that day and the mentor's own schedule on every other.
 *
 * Who: employees whose designation says "mentor", active or on probation, in the Delta International organization,
 * on a Dubai-time schedule that has Monday as a working day. Left out, and listed why: Bangalore's, mentors on India
 * time, those with Monday off, those already on 10–7 (their Mondays are 10–7 already), and those with no HRMS login
 * (a roster is read by the login). A Monday already rostered for someone is left as it is.
 *
 *   bun src/scripts/mentorMondayShift.ts                                    show who and which Mondays
 *   bun src/scripts/mentorMondayShift.ts --expect 182 --write               add them (the count the dry run gave)
 *   bun src/scripts/mentorMondayShift.ts --undo mentor-monday-shift-….json  take them away again
 * Options: --from 2026-12-21 (a Monday) · --weeks 26 (how many Mondays). Run again later with a later --from to go on.
 *
 * Run from hrms-backend on the server (the .env's MONGODB_URI). An undo file is saved before anything is written.
 */
import mongoose, { Types } from "mongoose";
import { readFileSync, writeFileSync } from "node:fs";

export const NOTE = "Monday 10am–7pm for mentors (2026-12-14)";
export const TARGET_SCHEDULE = { name: "10:00am - 7:00pm", loginTime: "10:00", logoutTime: "19:00", timeZone: "Asia/Dubai" };
const DUBAI_OFFSET_MS = 4 * 3_600_000;
const DAY_MS = 86_400_000;

/** A Monday's span in Dubai, as instants: 00:00:00.000 to 23:59:59.999 Dubai time. */
export function mondaySpan(day: string): { from: Date; to: Date } {
  const midnightUtc = Date.parse(`${day}T00:00:00.000Z`);
  return { from: new Date(midnightUtc - DUBAI_OFFSET_MS), to: new Date(midnightUtc - DUBAI_OFFSET_MS + DAY_MS - 1) };
}

/** `weeks` Mondays from `from` (YYYY-MM-DD, itself a Monday). */
export function mondaysFrom(from: string, weeks: number): string[] {
  const start = Date.parse(`${from}T00:00:00.000Z`);
  if (!Number.isFinite(start) || new Date(start).getUTCDay() !== 1) throw new Error(`--from must be a Monday, as YYYY-MM-DD (got ${from})`);
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 104) throw new Error("--weeks must be 1 to 104");
  return Array.from({ length: weeks }, (_, i) => new Date(start + i * 7 * DAY_MS).toISOString().slice(0, 10));
}

export interface Planned { employeeId: string; userId: string; name: string; code: string; from: Date; to: Date; day: string }
export interface Plan { target: { id: string; name: string } | null; add: Planned[]; skipped: string[]; taken: string[] }

export async function planMondays(db: mongoose.mongo.Db, opts: { from: string; weeks: number }): Promise<Plan> {
  const days = mondaysFrom(opts.from, opts.weeks);
  const plan: Plan = { target: null, add: [], skipped: [], taken: [] };
  const orgs = await db.collection("organizations").find({ name: /international/i }).project({ name: 1 }).toArray();
  if (orgs.length !== 1) throw new Error(`Expected one Delta International organization, found ${orgs.length}`);
  const org = orgs[0]!._id;
  const target = await db.collection("workschedules").findOne({ organization: org, ...TARGET_SCHEDULE });
  if (!target) throw new Error(`No "${TARGET_SCHEDULE.name}" schedule (10:00–19:00, Asia/Dubai) in ${orgs[0]!.name}`);
  plan.target = { id: String(target._id), name: String(target.name) };
  const schedules = new Map((await db.collection("workschedules").find({ organization: org }).toArray()).map((s) => [String(s._id), s]));

  const employees = await db.collection("employees")
    .find({ organization: org, designation: /mentor/i, status: { $in: ["active", "probation"] } })
    .project({ name: 1, employeeCode: 1, designation: 1, workSchedule: 1, user: 1 }).sort({ name: 1 }).toArray();
  const users = new Map((await db.collection("users").find({ _id: { $in: employees.map((e) => e.user).filter(Boolean) } })
    .project({ workSchedule: 1 }).toArray()).map((u) => [String(u._id), u]));

  for (const e of employees) {
    const who = `${e.name ?? "—"} (${e.employeeCode ?? "no code"}, ${e.designation ?? ""})`;
    const user = e.user ? users.get(String(e.user)) : null;
    if (!user) { plan.skipped.push(`${who}: no HRMS login — a roster is read by the login`); continue; }
    // The schedule the HRMS reads for them: their login's, else the employee record's.
    const own = schedules.get(String(user.workSchedule ?? e.workSchedule ?? ""));
    if (!own) { plan.skipped.push(`${who}: no work schedule`); continue; }
    if (own.timeZone !== "Asia/Dubai") { plan.skipped.push(`${who}: on ${own.name} (${own.timeZone})`); continue; }
    if (!(own.workDays ?? []).includes(1)) { plan.skipped.push(`${who}: Monday is their day off (${own.name}) — kept off`); continue; }
    if (String(own._id) === String(target._id)) { plan.skipped.push(`${who}: already on ${own.name}`); continue; }
    for (const day of days) {
      const { from, to } = mondaySpan(day);
      const clash = await db.collection("rosterassignments").findOne({
        employee: e._id, effectiveFrom: { $lte: to }, $or: [{ effectiveTo: null }, { effectiveTo: { $gte: from } }],
      });
      if (clash) { plan.taken.push(`${who}: ${day} already rostered`); continue; }
      plan.add.push({ employeeId: String(e._id), userId: String(user._id), name: String(e.name ?? ""), code: String(e.employeeCode ?? ""), from, to, day });
    }
  }
  return plan;
}

export async function writeMondays(db: mongoose.mongo.Db, plan: Plan, undoFile: string): Promise<number> {
  const org = (await db.collection("organizations").findOne({ name: /international/i }))!._id;
  const docs = plan.add.map((p) => ({
    _id: new Types.ObjectId(), organization: org, employee: new Types.ObjectId(p.employeeId), user: new Types.ObjectId(p.userId),
    workSchedule: new Types.ObjectId(plan.target!.id), effectiveFrom: p.from, effectiveTo: p.to, notes: NOTE, createdBy: null,
    createdAt: new Date(), updatedAt: new Date(),
  }));
  writeFileSync(undoFile, JSON.stringify(docs.map((d) => String(d._id)), null, 2));
  if ((JSON.parse(readFileSync(undoFile, "utf8")) as string[]).length !== docs.length) throw new Error(`The undo file ${undoFile} didn't read back — nothing written`);
  if (!docs.length) return 0;
  const r = await db.collection("rosterassignments").insertMany(docs);
  return r.insertedCount;
}

/** Takes away the rosters a run added, and only those (its note, its ids). */
export async function undoMondays(db: mongoose.mongo.Db, undoFile: string): Promise<number> {
  const ids = (JSON.parse(readFileSync(undoFile, "utf8")) as string[]).map((id) => new Types.ObjectId(id));
  const r = await db.collection("rosterassignments").deleteMany({ _id: { $in: ids }, notes: NOTE });
  return r.deletedCount;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const arg = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? String(argv[i + 1] ?? "") : ""; };
  const { env } = await import("../config/env.js");
  await mongoose.connect(env.MONGODB_URI);
  const db = mongoose.connection.db!;
  try {
    if (arg("--undo")) {
      console.log(`${await undoMondays(db, arg("--undo"))} Monday rosters taken away.`);
    } else {
      const plan = await planMondays(db, { from: arg("--from") || "2026-12-21", weeks: arg("--weeks") ? Number(arg("--weeks")) : 26 });
      const people = new Map<string, string[]>();
      for (const p of plan.add) people.set(`${p.name} (${p.code})`, [...(people.get(`${p.name} (${p.code})`) ?? []), p.day]);
      console.log(`Schedule: ${plan.target!.name}\n\nMondays to add (${plan.add.length}) for ${people.size} mentors:`);
      for (const [who, days] of people) console.log(`  ${who}: ${days.length} Mondays, ${days[0]} … ${days[days.length - 1]}`);
      console.log(`\nLeft out (${plan.skipped.length}):`);
      for (const s of plan.skipped) console.log(`  ${s}`);
      if (plan.taken.length) { console.log(`\nAlready rostered, left as they are (${plan.taken.length}):`); for (const t of plan.taken) console.log(`  ${t}`); }
      if (argv.includes("--write")) {
        const expect = Number(arg("--expect"));
        if (!Number.isInteger(expect) || expect !== plan.add.length) throw new Error(`--expect ${arg("--expect") || "(none)"} but ${plan.add.length} would be added — nothing written`);
        const undoFile = `mentor-monday-shift-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
        const n = await writeMondays(db, plan, undoFile);
        console.log(`\n✓ ${n} Monday rosters added. Undo file: ${undoFile}`);
      } else {
        console.log(`\nNothing written. Check it, then run again with --expect ${plan.add.length} --write.`);
      }
    }
  } catch (e) {
    console.error(`\n✗ ${(e as Error).message}`);
    process.exitCode = 1;
  }
  await mongoose.disconnect();
}
