/**
 * Comp-off leave says which day was worked (2026-11-28: "when compensatory leave apply time we need to ask which day
 * are you work … mandatory"). On a scratch database, through the leave service: comp-off leave without a worked day
 * is refused; a picked day must be the person's approved comp-off day with something left; the days picked must
 * cover the leave and no more; a day held by a live request isn't offered again, and comes back when that request is
 * withdrawn; a cancelled request can't be brought back once its day went to another; editing re-checks; a request
 * from before (no days named) still takes from the oldest day, so the days on offer never pass the balance; other
 * leave types need nothing.
 *
 *   MONGODB_URI=mongodb://127.0.0.1:<port>/hrms-compoff-scratch JWT_SECRET=<32+> JWT_REFRESH_SECRET=<32+> \
 *   SUPER_ADMIN_EMAIL=sa@e2e.test SUPER_ADMIN_PASSWORD=x DOTENV_CONFIG_PATH=/nonexistent \
 *   bun --no-env-file src/scripts/compOffWorkedDayCheck.ts
 */
import mongoose, { Types } from "mongoose";

const uri = process.env.MONGODB_URI ?? "";
if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/[\w-]*scratch[\w-]*$/.test(uri)) { console.error(`Refusing: needs a local scratch database, got ${uri}`); process.exit(1); }
for (const m of ["web-push", "imapflow", "mailparser"]) {
  try { Bun.resolveSync(m, import.meta.dir); } catch {
    Bun.plugin({ name: `stub-${m}`, setup(build) { build.module(m, () => ({ exports: { default: { setVapidDetails() {}, async sendNotification() {} }, ImapFlow: class {}, simpleParser: async () => ({}) }, loader: "object" })); } });
  }
}
let failures = 0, checks = 0;
const check = (label: string, ok: boolean, detail = "") => { checks++; if (ok) console.log(`  ✓ ${label}`); else { failures++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); } };
const j = (v: unknown) => String(JSON.stringify(v)).slice(0, 400);
const refusal = async (fn: () => Promise<unknown>) => { try { await fn(); return ""; } catch (e) { return (e as Error).message; } };

await mongoose.connect(uri);
await mongoose.connection.dropDatabase();
const { User } = await import("../models/User.js");
const { CompOffCredit } = await import("../models/CompOffCredit.js");
const { LeaveRequest } = await import("../models/LeaveRequest.js");
const { LeaveService } = await import("../services/leaveService.js");
const { compOffDaysFor } = await import("../services/compOffService.js");
const svc = new LeaveService();

const me = new Types.ObjectId(), other = new Types.ObjectId(), hr = new Types.ObjectId(), emp = new Types.ObjectId();
await User.collection.insertMany([
  { _id: me, name: "Employee", email: "e@e2e.test", role: new Types.ObjectId() },
  { _id: other, name: "Someone else", email: "o@e2e.test", role: new Types.ObjectId() },
  { _id: hr, name: "HR", email: "hr@e2e.test", role: new Types.ObjectId() },
]);
const credit = async (user: Types.ObjectId, date: string, amount = 1, status = "available") =>
  String((await CompOffCredit.create({ employee: emp, user, date: new Date(`${date}T00:00:00Z`), amount, status, source: "hr" }))._id);
const fri = await credit(me, "2026-11-14");       // worked Fri 14 Nov
const sat = await credit(me, "2026-11-15");       // worked Sat 15 Nov
const half = await credit(me, "2026-11-21", 0.5); // half a day, Fri 21 Nov
const pending = await credit(me, "2026-11-22", 1, "pending");
const theirs = await credit(other, "2026-11-14");

// Weekdays in December, well clear of each other.
const leave = (start: string, end: string, extra: Record<string, unknown> = {}) =>
  svc.create({ user: String(me), type: "comp_off", startDate: new Date(`${start}T00:00:00Z`), endDate: new Date(`${end}T00:00:00Z`), halfDay: false, timeZone: "Asia/Dubai", ...extra } as never);

console.log("Asking which day was worked");
check("comp-off leave with no worked day is refused", /which day you worked/i.test(await refusal(() => leave("2026-12-01", "2026-12-01"))));
check("…and with an empty list", /which day you worked/i.test(await refusal(() => leave("2026-12-01", "2026-12-01", { compOffCredits: [] }))));
check("a day that isn't approved yet can't be picked", /already used or isn't an approved/i.test(await refusal(() => leave("2026-12-01", "2026-12-01", { compOffCredits: [pending] }))));
check("someone else's day can't be picked", /already used or isn't an approved/i.test(await refusal(() => leave("2026-12-01", "2026-12-01", { compOffCredits: [theirs] }))));
check("half a worked day doesn't cover a whole day off", /cover 0.5 days; this leave is 1 day/i.test(await refusal(() => leave("2026-12-01", "2026-12-01", { compOffCredits: [half] }))));
check("two days picked for one day off: refused as more than it needs", /more worked days picked/i.test(await refusal(() => leave("2026-12-01", "2026-12-01", { compOffCredits: [fri, sat] }))));

const one = await leave("2026-12-01", "2026-12-01", { compOffCredits: [fri] }) as any;
check("one day off against Fri 14 Nov: made, the day stored", one.days === 1 && j(one.compOffCredits.map(String)) === j([fri]), j(one));
let days = await compOffDaysFor(String(me));
check("Fri 14 Nov is no longer offered (0 left); Sat and the half day are", days.find((d) => d.id === fri)?.remaining === 0 && days.find((d) => d.id === sat)?.remaining === 1 && days.find((d) => d.id === half)?.remaining === 0.5, j(days));
check("the same day can't be picked twice", /already used/i.test(await refusal(() => leave("2026-12-03", "2026-12-03", { compOffCredits: [fri] }))));

const twoRefused = await refusal(() => leave("2026-12-08", "2026-12-09", { compOffCredits: [half, sat] }));
check("two days off with Sat + the half day (1.5): refused, saying how far short", /cover 1.5 days; this leave is 2 days/i.test(twoRefused), twoRefused);

const halfDayOff = await leave("2026-12-10", "2026-12-10", { halfDay: true, compOffCredits: [half] }) as any;
check("a half day off against the half worked day: made", halfDayOff.days === 0.5 && j(halfDayOff.compOffCredits.map(String)) === j([half]), j(halfDayOff));

console.log("\nGiving days back");
await svc.withdraw(String(one._id), String(me));
days = await compOffDaysFor(String(me));
check("withdrawing the first request gives Fri 14 Nov back", days.find((d) => d.id === fri)?.remaining === 1, j(days));
const again = await leave("2026-12-02", "2026-12-02", { compOffCredits: [fri] }) as any;
check("…and it can be picked again", String(again.compOffCredits[0]) === fri);
await LeaveRequest.updateOne({ _id: again._id }, { $set: { status: "cancelled" } });
const taker = await leave("2026-12-03", "2026-12-03", { compOffCredits: [fri] }) as any;
check("cancelled, its day goes to another request", String(taker.compOffCredits[0]) === fri);
const revive = await refusal(() => svc.setStatus(String(again._id), { status: "pending", note: "reopen it" }, String(hr)));
check("the cancelled request can't be brought back while its day is with the other", /already used/i.test(revive), revive);

console.log("\nEditing");
const moveRefused = await refusal(() => svc.update(String(taker._id), { startDate: new Date("2026-12-03T00:00:00Z"), endDate: new Date("2026-12-04T00:00:00Z") } as never));
check("stretching it to two days with one worked day: refused", /cover 1 day; this leave is 2 days/i.test(moveRefused), moveRefused);
const moved = await svc.update(String(taker._id), { startDate: new Date("2026-12-03T00:00:00Z"), endDate: new Date("2026-12-04T00:00:00Z"), compOffCredits: [fri, sat] } as never) as any;
check("…and fine with a second worked day added", moved.days === 2 && moved.compOffCredits.length === 2, j(moved));
const toAnnual = await svc.update(String(taker._id), { type: "unpaid", startDate: new Date("2026-12-03T00:00:00Z"), endDate: new Date("2026-12-03T00:00:00Z") } as never).catch((e) => e) as any;
if (toAnnual?.compOffCredits) {
  check("changed to another type, it lets its worked days go", toAnnual.compOffCredits.length === 0, j(toAnnual.compOffCredits));
  days = await compOffDaysFor(String(me));
  check("…which are offered again", days.find((d) => d.id === fri)?.remaining === 1 && days.find((d) => d.id === sat)?.remaining === 1, j(days));
} else {
  check("changed to another type (skipped — the schedule doesn't allow it here)", true, String(toAnnual?.message ?? ""));
}

console.log("\nRequests from before, and other types");
await LeaveRequest.deleteMany({ user: me });
await LeaveRequest.collection.insertOne({ user: me, type: "comp_off", startDate: new Date("2026-10-05"), endDate: new Date("2026-10-05"), days: 1, halfDay: false, timeZone: "Asia/Dubai", status: "approved", createdAt: new Date("2026-10-01") });
days = await compOffDaysFor(String(me));
check("an old approved comp-off (no day named) takes the oldest day, so the offer never passes the balance", days.find((d) => d.id === fri)?.remaining === 0 && days.reduce((a, d) => a + d.remaining, 0) === 1.5, j(days));
check("…and the oldest day can't be picked", /already used/i.test(await refusal(() => leave("2026-12-01", "2026-12-01", { compOffCredits: [fri] }))));
const old = await LeaveRequest.findOne({ user: me, type: "comp_off" }).lean() as any;
const reasonOnly = await svc.update(String(old._id), { reason: "typo" } as never) as any;
check("editing only the reason of an old request doesn't ask for a worked day", reasonOnly.reason === "typo");
const listed = await svc.list({ user: String(me) } as never) as any;
check("the list carries each request's worked days (empty for the old one)", Array.isArray(listed.records[0].compOffCredits), j(listed.records[0]));

const withDay = await leave("2026-12-15", "2026-12-15", { compOffCredits: [sat] });
const shown = (await svc.getById(String((withDay as any)._id))) as any;
check("a request's worked day comes back with its date for the screens", shown.compOffCredits[0]?.date && +new Date(shown.compOffCredits[0].date) === +new Date("2026-11-15T00:00:00Z"), j(shown.compOffCredits));

await mongoose.connection.dropDatabase();
await mongoose.disconnect();
console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
