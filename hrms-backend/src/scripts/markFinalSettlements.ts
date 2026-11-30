/**
 * Tick "Final settlement" on the one-time payments already entered as one (the user, 2026-11-30: "final settlement done
 * … they will not [be in] the payroll"). Before the tick existed HR typed it as the label, so: finance-paid payments
 * whose label says "final settlement" (any capitals). Once ticked and paid (or still with finance), payroll leaves the
 * person out from that payment's month on. Ticking one finance refused changes nothing for payroll — it only shows the
 * badge.
 *
 * Changes nothing without --apply. Run it where the HRMS .env names the database (hrms-backend):
 *
 *   bun src/scripts/markFinalSettlements.ts                              list what it would tick
 *   bun src/scripts/markFinalSettlements.ts --apply --expect N           tick them (refused unless exactly N)
 *   bun src/scripts/markFinalSettlements.ts --undo <backup.json> --apply untick the ones it ticked
 *
 * Before ticking anything it writes a backup (final-settlements-<time>.json, in the current folder) and reads it back.
 */
import fs from "node:fs";
import mongoose from "mongoose";
import { env } from "../config/env.js";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const valueOf = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const EXPECT = valueOf("--expect");
const UNDO = valueOf("--undo");

const fail = (message: string): never => { console.error(`\n✗ ${message}\n\nNothing changed.`); process.exit(1); };

async function run() {
  await mongoose.connect(env.MONGODB_URI);
  const db = mongoose.connection.db!;
  const col = db.collection("onetimeadjustments");

  if (UNDO) {
    const saved = JSON.parse(fs.readFileSync(UNDO, "utf8")) as { ticked?: string[] };
    const ids = (saved.ticked ?? []).map((id) => new mongoose.Types.ObjectId(id));
    if (!ids.length) fail(`${UNDO} names nothing`);
    console.log(`${UNDO}: ${ids.length} to untick.`);
    if (!APPLY) { console.log("Nothing changed. Add --apply to untick them."); return; }
    const res = await col.updateMany({ _id: { $in: ids } }, { $set: { finalSettlement: false, updatedAt: new Date() } });
    console.log(`✓ ${res.modifiedCount} unticked — payroll covers those people again.`);
    return;
  }

  const filter = { kind: "payment", payVia: "finance", label: { $regex: "final\\s*settlement", $options: "i" }, finalSettlement: { $ne: true } };
  const rows = await col.find(filter).sort({ month: 1, createdAt: 1 }).toArray();
  const emps = new Map((await db.collection("employees").find({ _id: { $in: rows.map((r) => r.employee) } }, { projection: { name: 1, employeeCode: 1, status: 1 } }).toArray()).map((e) => [String(e._id), e]));
  console.log(`Finance payments labelled "final settlement", not yet ticked: ${rows.length}`);
  for (const r of rows) {
    const e = emps.get(String(r.employee));
    const effect = r.financeStatus === "rejected" ? "refused by finance — badge only, payroll unchanged" : `left out of payroll from ${r.month}`;
    console.log(`  ${e?.employeeCode ?? "?"} ${e?.name ?? ""} · "${r.label}" AED ${Number(r.amount).toFixed(2)} · for ${r.month} · ${r.financeStatus}${r.paymentRef ? ` ${r.paymentRef}` : ""} · employee ${e?.status ?? "?"} → ${effect}`);
  }
  const others = await col.countDocuments({ kind: "payment", payVia: "finance", finalSettlement: { $ne: true }, label: { $regex: "settle|f\\s*&\\s*f|full and final", $options: "i" }, _id: { $nin: rows.map((r) => r._id) } });
  if (others) console.log(`(${others} other finance payment${others === 1 ? "" : "s"} mention a settlement in other words — not ticked; tick them by hand under One-time if they are.)`);

  if (!APPLY) { console.log(`\nNothing changed. To tick them: bun src/scripts/markFinalSettlements.ts --apply --expect ${rows.length}`); return; }
  if (EXPECT === undefined || Number(EXPECT) !== rows.length) fail(`--expect ${EXPECT ?? "(missing)"} doesn't match the ${rows.length} found. Read the list, then pass --expect ${rows.length}.`);
  if (!rows.length) { console.log("\nNothing to tick."); return; }

  const file = `final-settlements-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  const backup = { at: new Date().toISOString(), ticked: rows.map((r) => String(r._id)) };
  fs.writeFileSync(file, JSON.stringify(backup, null, 2));
  const reread = JSON.parse(fs.readFileSync(file, "utf8")) as typeof backup;
  if (reread.ticked?.length !== rows.length) fail(`The backup ${file} did not read back whole`);
  console.log(`\nBackup: ${file}`);
  const res = await col.updateMany({ _id: { $in: rows.map((r) => r._id) }, ...filter }, { $set: { finalSettlement: true, updatedAt: new Date() } });
  console.log(`✓ ${res.modifiedCount} ticked "Final settlement".`);
  console.log(`  To untick them: bun src/scripts/markFinalSettlements.ts --undo ${file} --apply`);
}

run()
  .catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
