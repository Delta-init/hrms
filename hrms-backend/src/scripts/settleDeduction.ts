/**
 * Mark a one-time deduction as settled outside payroll (the user, 2026-11-30: "mark as paid this one-time deduction").
 * A pending deduction carries into every later payslip until it is collected; one already settled another way would
 * be taken from the person's pay. This marks it collected — Applied, with nothing left — and notes why, so no payslip
 * takes it. There is no button for this in HRMS.
 *
 * Finds exactly one pending one-time deduction by employee code, month and amount:
 *
 *   bun src/scripts/settleDeduction.ts --code E0016 --month 2026-10 --amount 11016            show it
 *   bun src/scripts/settleDeduction.ts --code E0016 --month 2026-10 --amount 11016 --apply    mark it settled
 *   bun src/scripts/settleDeduction.ts --undo <id> --apply                                     back to pending
 *
 * Refused when none or more than one matches, or when a payslip has already taken part of it.
 */
import mongoose from "mongoose";
import { env } from "../config/env.js";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const valueOf = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const fail = (m: string): never => { console.error(`\n✗ ${m}\n\nNothing changed.`); process.exit(1); };
const NOTE = " · Settled outside payroll (marked 2026-11-30)";

async function run() {
  await mongoose.connect(env.MONGODB_URI);
  const db = mongoose.connection.db!;
  const col = db.collection("onetimeadjustments");

  const undo = valueOf("--undo");
  if (undo) {
    const row = await col.findOne({ _id: new mongoose.Types.ObjectId(undo) });
    if (!row) fail(`No one-time item ${undo}`);
    if (!String(row!.notes ?? "").includes(NOTE)) fail("That item wasn't marked settled by this script");
    console.log(`${row!.label} · AED ${row!.amount} · ${row!.month} → back to pending`);
    if (!APPLY) { console.log("Nothing changed. Add --apply."); return; }
    await col.updateOne({ _id: row!._id }, { $set: { applied: false, appliedAmount: 0, notes: String(row!.notes).replace(NOTE, ""), updatedAt: new Date() } });
    console.log("✓ Back to pending — payroll will take it again.");
    return;
  }

  const code = valueOf("--code"), month = valueOf("--month"), amount = Number(valueOf("--amount"));
  if (!code || !month || !/^\d{4}-\d{2}$/.test(month) || !(amount > 0)) fail("Give --code, --month YYYY-MM and --amount");
  const emps = await db.collection("employees").find({ employeeCode: code }, { projection: { name: 1, employeeCode: 1 } }).toArray();
  if (emps.length !== 1) fail(`${emps.length} employees with code ${code}`);
  const emp = emps[0]!;
  const rows = await col.find({ employee: emp._id, kind: "deduction", month, amount, applied: false }).toArray();
  if (rows.length !== 1) fail(`${rows.length} pending one-time deductions for ${code} in ${month} of ${amount}`);
  const row = rows[0]!;
  console.log(`${emp.employeeCode} ${emp.name} · deduction "${row.label}" · AED ${row.amount} · for ${row.month} · taken so far ${row.appliedAmount ?? 0}`);
  console.log(`  notes: ${String(row.notes ?? "").replace(/\s+/g, " ")}`);
  if ((row.appliedAmount ?? 0) > 0) fail("A payslip has already taken part of it — sort that payslip out first");
  if (row.waived) fail("It's already waived");
  if (!APPLY) { console.log(`\nNothing changed. Add --apply to mark it settled outside payroll.`); return; }
  const notes = `${String(row.notes ?? "")}${NOTE}`.slice(0, 300);
  const res = await col.updateOne({ _id: row._id, applied: false, appliedAmount: { $in: [0, null] } as never }, { $set: { applied: true, appliedAmount: row.amount, notes, updatedAt: new Date() } });
  if (!res.modifiedCount) fail("It changed while this ran");
  console.log(`\n✓ Marked settled — shows as Applied, and no payslip will take it.`);
  console.log(`  To undo: bun src/scripts/settleDeduction.ts --undo ${String(row._id)} --apply`);
}

run()
  .catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
