/**
 * Move named salary advances from the December 2026 salary to November 2026 (the user, 2026-11-30: "only these 13,
 * move to november"). HR's approve form started on next month, so advances paid in November were set to come out of
 * December's salary.
 *
 * For each advance, by its finance ref: the advance's start month, and its salary loan's first-instalment date (the
 * loan is what payroll deducts from), go from 2026-12 to 2026-11. Any draft payslip for November or December of that
 * person is then worked out again, so the deduction moves with it.
 *
 * Refused — the whole run, nothing changed — when any named advance:
 *   isn't found, isn't paid, isn't set to December 2026 (already moved counts as done and is skipped),
 *   has a loan that already took something back, has HR month plans or direct payments on it,
 *   has a November or December payslip that is issued, paid or imported from a salary sheet,
 *   or its organization's November payroll has already gone to accounts.
 *
 * Changes nothing without --apply. Run it where the HRMS .env names the database (hrms-backend):
 *
 *   bun src/scripts/advancesToNovember.ts                                  list what it would move
 *   bun src/scripts/advancesToNovember.ts --apply --expect N               move them (refused unless exactly N)
 *   bun src/scripts/advancesToNovember.ts --skip EXP-00639 …               leave that one where it is (repeatable)
 *   bun src/scripts/advancesToNovember.ts --undo <backup.json>             list what would go back
 *   bun src/scripts/advancesToNovember.ts --undo <backup.json> --apply     put them back to December
 *
 * Before moving anything it writes a backup (advances-to-november-<time>.json, in the current folder) and reads it back.
 */
import fs from "node:fs";
import mongoose from "mongoose";
import { env } from "../config/env.js";

/** The finance refs of the 13 advances, from the user's screenshots. */
const REFS = [
  "EXP-00396", "EXP-00415", "EXP-00452", "EXP-00502", "EXP-00537", "EXP-00578", "EXP-00624",
  "EXP-00625", "EXP-00637", "EXP-00639", "EXP-00698", "EXP-00712", "EXP-00714",
];
const FROM = "2026-12";
const TO = "2026-11";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const valueOf = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const EXPECT = valueOf("--expect");
const UNDO = valueOf("--undo");
/** --skip <ref> (repeatable): leave that advance where it is (2026-11-30: Maneesh's stays on December as it was). */
const SKIP = new Set(args.flatMap((a, i) => (a === "--skip" && args[i + 1] ? [args[i + 1]!.toUpperCase()] : [])));
const unknownSkip = [...SKIP].filter((r) => !REFS.includes(r));
if (unknownSkip.length) { console.error(`✗ --skip ${unknownSkip.join(", ")} isn't one of the named advances. Nothing changed.`); process.exit(1); }

type Id = mongoose.Types.ObjectId;
type Advance = { _id: Id; organization?: Id | null; employee: Id; user?: Id; amount: number; currency?: string; status: string; months?: number | null; startMonth?: string | null; financeRef?: string; loan?: Id | null; hrReviewedBy?: Id | null; raisedBy?: Id | null };
type Loan = { _id: Id; organization?: Id | null; employee: Id; disbursedDate?: Date | null; amountRepaid?: number; status?: string; notes?: string; monthPlans?: unknown[]; directPayments?: unknown[] };
type Slip = { _id: Id; organization?: Id | null; employee: Id; month: string; status: string; imported?: unknown };

const fail = (message: string): never => { console.error(`\n✗ ${message}\n\nNothing changed.`); process.exit(1); };
const midMonth = (ym: string) => new Date(`${ym}-15T00:00:00.000Z`);
const monthOfDate = (d?: Date | null) => (d ? new Date(d).toISOString().slice(0, 7) : null);

async function recalcDrafts(db: mongoose.mongo.Db, slips: Slip[], actorFor: (s: Slip) => string) {
  if (!slips.length) return 0;
  const { runWithOrg } = await import("../utils/orgContext.js");
  const { PayslipService } = await import("../services/payslipService.js");
  const svc = new PayslipService();
  let n = 0;
  for (const s of slips) {
    const fresh = await db.collection("payslips").findOne({ _id: s._id }, { projection: { deductions: 1, status: 1 } });
    if (!fresh || fresh.status !== "draft") continue;
    const deductions = ((fresh.deductions ?? []) as Array<{ label: string; amount: number }>).map((l) => ({ label: l.label, amount: l.amount }));
    await new Promise<void>((resolve, reject) =>
      runWithOrg({ orgId: s.organization ? String(s.organization) : null, isSuperAdmin: false }, () => {
        svc.update(String(s._id), { deductions } as never, actorFor(s)).then(() => resolve(), reject);
      }));
    n++;
  }
  return n;
}

async function run() {
  await mongoose.connect(env.MONGODB_URI);
  const db = mongoose.connection.db!;
  const advances = db.collection<Advance>("salaryadvances");
  const loans = db.collection<Loan>("loans");
  const emps = new Map((await db.collection("employees").find({}, { projection: { name: 1, employeeCode: 1 } }).toArray()).map((e) => [String(e._id), e]));
  const who = (a: { employee: unknown }) => { const e = emps.get(String(a.employee)); return `${e?.employeeCode ?? "?"} ${e?.name ?? ""}`.trim(); };

  // ── Put back ───────────────────────────────────────────────────────────────
  if (UNDO) {
    const saved = JSON.parse(fs.readFileSync(UNDO, "utf8")) as { moved?: Array<{ advance: string; loan: string; startMonth: string; disbursedDate: string; notes?: string }> };
    const moved = saved.moved ?? [];
    if (!moved.length) fail(`${UNDO} names no advances`);
    const back: typeof moved = [];
    for (const m of moved) {
      const a = await advances.findOne({ _id: new mongoose.Types.ObjectId(m.advance) });
      const l = await loans.findOne({ _id: new mongoose.Types.ObjectId(m.loan) });
      if (!a || !l) { console.log(`  ${m.advance}: gone — left`); continue; }
      if (a.startMonth !== TO || (l.amountRepaid ?? 0) > 0) { console.log(`  ${a.financeRef} ${who(a)}: no longer November or already repaid in part — left`); continue; }
      back.push(m);
      console.log(`  ${a.financeRef}  ${who(a)} · ${a.currency ?? "AED"} ${a.amount.toFixed(2)} · ${TO} → ${m.startMonth}`);
    }
    if (!APPLY) { console.log(`\n${back.length} can go back. Nothing changed. Add --apply to put them back.`); return; }
    const slips: Slip[] = [];
    for (const m of back) {
      const a = (await advances.findOne({ _id: new mongoose.Types.ObjectId(m.advance) }))!;
      await advances.updateOne({ _id: a._id }, { $set: { startMonth: m.startMonth, updatedAt: new Date() } });
      await loans.updateOne({ _id: new mongoose.Types.ObjectId(m.loan) }, { $set: { disbursedDate: new Date(m.disbursedDate), ...(m.notes !== undefined ? { notes: m.notes } : {}), updatedAt: new Date() } });
      slips.push(...await db.collection<Slip>("payslips").find({ employee: a.employee, month: { $in: [TO, FROM] }, status: "draft", imported: null }).toArray());
    }
    const actor = String(back.length ? ((await advances.findOne({ _id: new mongoose.Types.ObjectId(back[0]!.advance) }))?.hrReviewedBy ?? "") : "");
    const redone = await recalcDrafts(db, slips, () => actor);
    console.log(`\n✓ ${back.length} put back to ${FROM}; ${redone} draft payslip${redone === 1 ? "" : "s"} worked out again.`);
    return;
  }

  // ── Move ───────────────────────────────────────────────────────────────────
  const found = await advances.find({ financeRef: { $in: REFS } }).toArray();
  const byRef = new Map<string, Advance[]>();
  for (const a of found) byRef.set(a.financeRef!, [...(byRef.get(a.financeRef!) ?? []), a]);
  const problems: string[] = [];
  const todo: Array<{ a: Advance; l: Loan }> = [];
  let done = 0;

  for (const ref of REFS) {
    if (SKIP.has(ref)) { console.log(`  ${ref}: skipped (--skip) — left as it is`); continue; }
    const list = byRef.get(ref) ?? [];
    if (list.length !== 1) { problems.push(`${ref}: ${list.length ? `${list.length} advances carry this ref` : "no advance with this finance ref"}`); continue; }
    const a = list[0]!;
    const line = `${ref} ${who(a)} · ${a.currency ?? "AED"} ${a.amount.toFixed(2)}`;
    if (a.status !== "approved" || !a.loan) { problems.push(`${line}: not paid (status ${a.status})`); continue; }
    if (a.startMonth === TO) { console.log(`  ${line}: already November — skipped`); done++; continue; }
    if (a.startMonth !== FROM) { problems.push(`${line}: set to ${a.startMonth}, not ${FROM}`); continue; }
    const l = await loans.findOne({ _id: a.loan });
    if (!l) { problems.push(`${line}: its loan is missing`); continue; }
    if (l.status === "cancelled") problems.push(`${line}: its loan is cancelled`);
    if ((l.amountRepaid ?? 0) > 0) problems.push(`${line}: ${l.amountRepaid} already taken back`);
    if ((l.monthPlans ?? []).length || (l.directPayments ?? []).length) problems.push(`${line}: the loan has month plans or direct payments — change it by hand`);
    if (monthOfDate(l.disbursedDate) !== FROM) problems.push(`${line}: the loan starts ${monthOfDate(l.disbursedDate)}, not ${FROM}`);
    const slips = await db.collection<Slip>("payslips").find({ employee: a.employee, month: { $in: [TO, FROM] } }).toArray();
    for (const s of slips) {
      if (s.imported) problems.push(`${line}: the ${s.month} payslip was imported from a salary sheet`);
      else if (s.status !== "draft") problems.push(`${line}: the ${s.month} payslip is already ${s.status}`);
    }
    todo.push({ a, l });
  }

  const orgs = [...new Set(todo.map((t) => String(t.a.organization ?? "")))];
  for (const o of orgs) {
    const batch = await db.collection("payrollbatches").findOne({ organization: o ? new mongoose.Types.ObjectId(o) : null, month: TO }, { projection: { status: 1 } });
    if (batch && !["draft", "returned"].includes(String(batch.status))) problems.push(`November 2026 payroll${o ? ` (organization ${o})` : ""} is already ${batch.status} — it can't take new deductions`);
  }

  console.log(`\nNamed: ${REFS.length} · to move ${FROM} → ${TO}: ${todo.length}${done ? ` · already November: ${done}` : ""}`);
  for (const { a } of todo) {
    const drafts = await db.collection<Slip>("payslips").countDocuments({ employee: a.employee, month: { $in: [TO, FROM] }, status: "draft" });
    console.log(`  ${a.financeRef}  ${who(a)} · ${a.currency ?? "AED"} ${a.amount.toFixed(2)} over ${a.months ?? 1} month${(a.months ?? 1) === 1 ? "" : "s"}${drafts ? ` · ${drafts} draft payslip${drafts === 1 ? "" : "s"} to work out again` : ""}`);
  }
  const total = todo.reduce((n, t) => n + t.a.amount, 0);
  if (todo.length) console.log(`  In all: AED ${total.toFixed(2)}`);
  if (problems.length) fail(`Can't move them — sort these out first:\n  ${problems.join("\n  ")}`);

  if (!APPLY) { console.log(`\nNothing changed. To move them: bun src/scripts/advancesToNovember.ts ${[...SKIP].map((r) => `--skip ${r} `).join("")}--apply --expect ${todo.length}`); return; }
  if (EXPECT === undefined || Number(EXPECT) !== todo.length) fail(`--expect ${EXPECT ?? "(missing)"} doesn't match the ${todo.length} found. Read the list, then pass --expect ${todo.length}.`);
  if (!todo.length) { console.log("\nNothing to move."); return; }

  const file = `advances-to-november-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  const backup = { at: new Date().toISOString(), moved: todo.map(({ a, l }) => ({ advance: String(a._id), ref: a.financeRef, loan: String(l._id), startMonth: a.startMonth!, disbursedDate: new Date(l.disbursedDate!).toISOString(), notes: l.notes })) };
  fs.writeFileSync(file, JSON.stringify(backup, null, 2));
  const reread = JSON.parse(fs.readFileSync(file, "utf8")) as typeof backup;
  if (reread.moved?.length !== todo.length || reread.moved.some((m, i) => m.advance !== String(todo[i]!.a._id))) fail(`The backup ${file} did not read back whole`);
  console.log(`\nBackup: ${file}`);

  const slips: Slip[] = [];
  const actors = new Map<string, string>();
  let moved = 0;
  for (const { a, l } of todo) {
    const r1 = await advances.updateOne({ _id: a._id, startMonth: FROM, status: "approved" }, { $set: { startMonth: TO, updatedAt: new Date() } });
    if (!r1.modifiedCount) { console.log(`  ${a.financeRef}: changed while this ran — left`); continue; }
    await loans.updateOne({ _id: l._id, amountRepaid: { $in: [0, null] as never } }, {
      $set: { disbursedDate: midMonth(TO), ...(l.notes ? { notes: l.notes.replace(`from ${FROM}`, `from ${TO}`) } : {}), updatedAt: new Date() },
    });
    moved++;
    const actor = String(a.hrReviewedBy ?? a.raisedBy ?? a.user ?? "");
    for (const s of await db.collection<Slip>("payslips").find({ employee: a.employee, month: { $in: [TO, FROM] }, status: "draft", imported: null }).toArray()) {
      slips.push(s); actors.set(String(s._id), actor);
    }
  }
  const redone = await recalcDrafts(db, slips, (s) => actors.get(String(s._id)) ?? "");
  console.log(`✓ ${moved} moved to the November 2026 salary; ${redone} draft payslip${redone === 1 ? "" : "s"} worked out again.`);
  console.log(`  To put them back: bun src/scripts/advancesToNovember.ts --undo ${file} --apply`);
}

run()
  .catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
