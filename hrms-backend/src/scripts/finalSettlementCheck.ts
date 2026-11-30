/**
 * A final settlement keeps the person off payroll (2026-11-30: "final settlement done … they will not [be in] the
 * payroll"). On a scratch database, through the services: a leaver in their last month is on the run until a
 * finance-paid payment ticked "Final settlement" exists — then they're left out of the run (and said so), Generate
 * skips them, and a payslip by hand is refused; one still with finance counts too, one finance refused doesn't; an
 * earlier month's settlement keeps them off later months; unticking puts them back; the tick is refused on a payslip
 * payment, and can be changed after finance paid it; markFinalSettlements ticks by label.
 *
 *   MONGODB_URI=mongodb://127.0.0.1:<port>/hrms-settle-scratch JWT_SECRET=<32+> JWT_REFRESH_SECRET=<32+> \
 *   SUPER_ADMIN_EMAIL=sa@e2e.test SUPER_ADMIN_PASSWORD=x DOTENV_CONFIG_PATH=/nonexistent \
 *   bun --no-env-file src/scripts/finalSettlementCheck.ts
 */
import mongoose, { Types } from "mongoose";
import { spawnSync } from "node:child_process";

const uri = process.env.MONGODB_URI ?? "";
if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/[\w-]*scratch[\w-]*$/.test(uri)) { console.error(`Refusing: needs a local scratch database, got ${uri}`); process.exit(1); }
for (const m of ["web-push", "imapflow", "mailparser"]) {
  try { Bun.resolveSync(m, import.meta.dir); } catch {
    Bun.plugin({ name: `stub-${m}`, setup(build) { build.module(m, () => ({ exports: { default: { setVapidDetails() {}, async sendNotification() {} }, ImapFlow: class {}, simpleParser: async () => ({}) }, loader: "object" })); } });
  }
}
let failures = 0, checks = 0;
const check = (label: string, ok: boolean, detail = "") => { checks++; if (ok) console.log(`  ✓ ${label}`); else { failures++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); } };
const refusal = async (fn: () => Promise<unknown>) => { try { await fn(); return ""; } catch (e) { return (e as Error).message; } };

await mongoose.connect(uri);
await mongoose.connection.dropDatabase();
const db = mongoose.connection.db!;
const { runWithOrg } = await import("../utils/orgContext.js");
const { PayslipService } = await import("../services/payslipService.js");
const { OneTimeAdjustmentService } = await import("../services/oneTimeAdjustmentService.js");
const { OneTimeAdjustment } = await import("../models/OneTimeAdjustment.js");
const slips = new PayslipService();
const oneTime = new OneTimeAdjustmentService();

const org = new Types.ObjectId(), hr = new Types.ObjectId();
const inOrg = <T>(fn: () => Promise<T>) => new Promise<T>((res, rej) => runWithOrg({ orgId: String(org), isSuperAdmin: false }, () => { fn().then(res, rej); }));
await db.collection("organizations").insertOne({ _id: org, name: "Org", code: "ORG" });
await db.collection("users").insertOne({ _id: hr, name: "HR", email: "hr@e2e.test", organization: org, status: "active", password: "x" });
const person = async (name: string, extra: Record<string, unknown> = {}) => {
  const u = new Types.ObjectId(), e = new Types.ObjectId();
  await db.collection("users").insertOne({ _id: u, name, email: `${name.toLowerCase()}@e2e.test`, organization: org, status: "active", password: "x" });
  await db.collection("employees").insertOne({ _id: e, name, employeeCode: name.slice(0, 3).toUpperCase(), user: u, organization: org, status: "active", salary: 3000, currency: "AED", joiningDate: new Date("2025-01-01"), ...extra });
  return String(e);
};
const stay = await person("Stayer");
// Left on 13 Nov: on November's run for the days worked, the way leavers are.
const leaver = await person("Leaver", { status: "terminated" });
await db.collection("resignations").insertOne({ organization: org, employee: new Types.ObjectId(leaver), status: "relieved", lastWorkingDay: new Date("2026-11-13T00:00:00Z"), reason: "x" });

const names = async (month: string) => (await inOrg(() => slips.runPreview(month)) as any).rows.map((r: any) => r.employee.name).sort();
const before = await names("2026-11");
check("before: the leaver is on November's run for their last days", before.includes("Leaver") && before.includes("Stayer"), JSON.stringify(before));
const subject = leaver;
const subjectName = "Leaver";

console.log("\nThe tick");
const { createOneTimeSchema } = await import("../validations/oneTimeAdjustmentValidation.js");
check("refused on a payslip payment", !createOneTimeSchema.safeParse({ employee: subject, kind: "payment", label: "x", amount: 1, month: "2026-11", payVia: "payslip", finalSettlement: true }).success);
const settle = await inOrg(() => oneTime.create({ employee: subject, kind: "payment", label: "final settlement", amount: 1516, month: "2026-11", payVia: "finance", finalSettlement: true } as never, String(hr))) as any;
check("a finance payment can carry it", settle.finalSettlement === true);

console.log("\nWith finance");
let run = await inOrg(() => slips.runPreview("2026-11")) as any;
check("still with finance: left out of the run", !run.rows.some((r: any) => r.employee.name === subjectName), JSON.stringify(run.rows.map((r: any) => r.employee.name)));
check("…and said so, with the payment", run.leftOut?.length === 1 && run.leftOut[0].employee.name === subjectName && run.leftOut[0].amount === 1516, JSON.stringify(run.leftOut));
check("the others are still on the run", run.rows.some((r: any) => r.employee.name === "Stayer"));

console.log("\nPaid");
await OneTimeAdjustment.updateOne({ _id: settle._id }, { $set: { financeStatus: "paid", paidOn: new Date("2026-11-13"), paymentRef: "EXP-00476" } });
run = await inOrg(() => slips.runPreview("2026-11")) as any;
check("paid: left out, with finance's ref", !run.rows.some((r: any) => r.employee.name === subjectName) && run.leftOut?.[0]?.paymentRef === "EXP-00476");
const gen = await inOrg(() => slips.runGenerate("2026-11", String(hr))) as any;
const made = await db.collection("payslips").find({ month: "2026-11" }).toArray();
check("Generate makes no payslip for them", !made.some((p) => String(p.employee) === subject), JSON.stringify(gen));
check("a payslip by hand is refused, saying why", /final settlement/i.test(await refusal(() => inOrg(() => slips.create({ employee: subject, month: "2026-11", earnings: [{ label: "Basic", amount: 3000 }], deductions: [] } as never, String(hr))))));
check("December: still left out (settled in an earlier month)", !(await names("2026-12")).includes(subjectName));
check("October: the settlement is November's, so October still has them", (await names("2026-10")).includes(subjectName));

console.log("\nUnticked, and refused by finance");
await inOrg(() => oneTime.update(String(settle._id), { finalSettlement: false } as never));
check("unticking after finance paid is allowed, and puts them back on the run", (await names("2026-11")).includes(subjectName));
await inOrg(() => oneTime.update(String(settle._id), { finalSettlement: true } as never));
await OneTimeAdjustment.updateOne({ _id: settle._id }, { $set: { financeStatus: "rejected" } });
check("one finance refused doesn't count: back on the run", (await names("2026-11")).includes(subjectName));
await OneTimeAdjustment.updateOne({ _id: settle._id }, { $set: { financeStatus: "paid" } });

console.log("\nmarkFinalSettlements");
await OneTimeAdjustment.collection.insertMany([
  { organization: org, employee: new Types.ObjectId(stay), kind: "payment", label: "Final Settlement", amount: 900, month: "2026-11", payVia: "finance", financeStatus: "paid", finalSettlement: false, applied: false },
  { organization: org, employee: new Types.ObjectId(stay), kind: "payment", label: "Annual leave salary", amount: 4666, month: "2026-11", payVia: "finance", financeStatus: "paid", finalSettlement: false, applied: false },
]);
const env = { ...process.env, MONGODB_URI: uri };
const dry = spawnSync("bun", ["--no-env-file", `${import.meta.dir}/markFinalSettlements.ts`], { env, encoding: "utf8" });
check("dry run lists the one labelled final settlement, not leave salary", /not yet ticked: 1/.test(dry.stdout) && !/Annual leave/.test(dry.stdout), dry.stdout + dry.stderr);
const apply = spawnSync("bun", ["--no-env-file", `${import.meta.dir}/markFinalSettlements.ts`, "--apply", "--expect", "1"], { env, encoding: "utf8" });
check("apply ticks it", /1 ticked/.test(apply.stdout) && (await OneTimeAdjustment.countDocuments({ label: "Final Settlement", finalSettlement: true })) === 1, apply.stdout + apply.stderr);
for (const f of (await import("node:fs")).readdirSync(".").filter((f) => f.startsWith("final-settlements-"))) (await import("node:fs")).unlinkSync(f);

await mongoose.connection.dropDatabase();
await mongoose.disconnect();
console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
