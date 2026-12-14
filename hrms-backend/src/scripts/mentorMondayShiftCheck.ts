/**
 * Checks scripts/mentorMondayShift.ts on a scratch database (MONGODB_URI must be 127.0.0.1 and say "check"):
 *   - who: Dubai mentors working Mondays; not Bangalore's, India-time ones, Monday-off ones, 10–7 already, no login;
 *   - the Mondays: a Dubai day each, from the Monday asked, as many as asked; --from not a Monday refused;
 *   - written: the HRMS reads 10–7 for them on a Monday at 10:05 Dubai, their own shift on the Tuesday and Sunday;
 *   - run again: nothing twice; undo: gone, and only those.
 *   bun src/scripts/mentorMondayShiftCheck.ts
 */
import mongoose, { Types } from "mongoose";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const uri = process.env.MONGODB_URI ?? "";
if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/[^?]*check/i.test(uri)) { console.error(`Refusing: ${uri}`); process.exit(1); }
const { planMondays, writeMondays, undoMondays, mondaysFrom, NOTE } = await import("./mentorMondayShift.js");
const { resolveWorkScheduleForUser } = await import("../services/workScheduleService.js");
let fail = 0, n = 0;
const check = (label: string, ok: boolean, detail = "") => { n++; if (ok) console.log(`  ✓ ${label}`); else { fail++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); } };

await mongoose.connect(uri);
const db = mongoose.connection.db!;
await db.dropDatabase();
const INTL = new Types.ObjectId(), BLR = new Types.ObjectId();
await db.collection("organizations").insertMany([{ _id: INTL, name: "Delta International Management" }, { _id: BLR, name: "Delta Banglore" }]);
const sched = (name: string, login: string, logout: string, tz: string, days: number[], org = INTL) =>
  ({ _id: new Types.ObjectId(), organization: org, name, loginTime: login, logoutTime: logout, timeZone: tz, workDays: days, graceMinutes: 15 });
const TEN = sched("10:00am - 7:00pm", "10:00", "19:00", "Asia/Dubai", [1, 2, 3, 4, 5, 6]);
const NINE_SUN = sched("9 Hr Shift - sun off", "09:00", "00:00", "Asia/Dubai", [1, 2, 3, 4, 5, 6]);
const NINE_MON = sched("9 Hr Shift - Mon off", "09:00", "00:00", "Asia/Dubai", [0, 2, 3, 4, 5, 6]);
const IST = sched("2:30 To 11:30 (IST)", "14:30", "23:30", "Asia/Kolkata", [1, 2, 3, 4, 5, 6]);
const BLR_S = sched("10:00am - 7:00pm", "10:00", "19:00", "Asia/Dubai", [1, 2, 3, 4, 5, 6], BLR);
await db.collection("workschedules").insertMany([TEN, NINE_SUN, NINE_MON, IST, BLR_S]);
const person = async (name: string, s: { _id: Types.ObjectId }, o: Record<string, unknown> = {}) => {
  const uid = new Types.ObjectId(), eid = new Types.ObjectId();
  if (o.noLogin !== true) await db.collection("users").insertOne({ _id: uid, name, workSchedule: s._id });
  await db.collection("employees").insertOne({ _id: eid, organization: o.org ?? INTL, name, employeeCode: `E-${name}`, designation: o.designation ?? "Forex Mentor",
    status: o.status ?? "active", workSchedule: s._id, user: o.noLogin === true ? null : uid });
  return { uid: String(uid), eid: String(eid) };
};
const asha = await person("Asha", NINE_SUN);
const bina = await person("Bina", NINE_MON);
const cara = await person("Cara", TEN);
await person("Dev", IST);
await person("Eli", NINE_SUN, { org: BLR });
await person("Fay", NINE_SUN, { noLogin: true });
await person("Gil", NINE_SUN, { status: "terminated" });
await person("Hal", NINE_SUN, { designation: "Sales Executive" });

check("--from not a Monday is refused", (() => { try { mondaysFrom("2026-12-22", 4); return false; } catch { return true; } })());
const plan = await planMondays(db, { from: "2026-12-21", weeks: 3 });
check("3 Mondays for Asha only (9 Hr Shift - sun off)", plan.add.length === 3 && plan.add.every((p) => p.name === "Asha") && plan.add.map((p) => p.day).join() === "2026-12-21,2026-12-28,2027-01-04", JSON.stringify(plan.add.map((p) => [p.name, p.day])));
const why = plan.skipped.join("\n");
check("left out, each said why: Monday off, already 10–7, India time, no login", /Bina \(.*\): Monday is their day off/.test(why) && /Cara.*already on/.test(why) && /Dev.*Asia\/Kolkata/.test(why) && /Fay.*no HRMS login/.test(why), why);
check("Bangalore's, a leaver and a non-mentor not even looked at", !/Eli|Gil|Hal/.test(why + JSON.stringify(plan.add)));
const first = plan.add[0]!;
check("a Monday is Dubai's whole day: Sun 20:00 UTC to Mon 19:59:59.999 UTC", first.from.toISOString() === "2026-12-20T20:00:00.000Z" && first.to.toISOString() === "2026-12-21T19:59:59.999Z", `${first.from.toISOString()} ${first.to.toISOString()}`);

const undoFile = join(mkdtempSync(join(tmpdir(), "monday-shift-")), "undo.json");
check("written: 3", (await writeMondays(db, plan, undoFile)) === 3);
const at = (iso: string) => new Date(iso);
const mon = await resolveWorkScheduleForUser(asha.uid, at("2026-12-21T06:05:00.000Z"));        // Mon 10:05 Dubai
const monEarly = await resolveWorkScheduleForUser(asha.uid, at("2026-12-21T05:35:00.000Z"));   // Mon 09:35 Dubai (clock-in opens)
const tue = await resolveWorkScheduleForUser(asha.uid, at("2026-12-22T06:05:00.000Z"));
const sun = await resolveWorkScheduleForUser(asha.uid, at("2026-12-20T15:00:00.000Z"));
check("Monday 10:05 Dubai: 10:00–19:00", mon?.loginTime === "10:00" && mon?.logoutTime === "19:00", JSON.stringify(mon?.name));
check("Monday 09:35 Dubai (clock-in window): 10:00–19:00", monEarly?.loginTime === "10:00", JSON.stringify(monEarly?.name));
check("Tuesday and Sunday: their own shift", tue?.name === "9 Hr Shift - sun off" && sun?.name === "9 Hr Shift - sun off", `${tue?.name} / ${sun?.name}`);
const bMon = await resolveWorkScheduleForUser(bina.uid, at("2026-12-21T06:05:00.000Z"));
check("Bina (Monday off) untouched on Monday", bMon?.name === "9 Hr Shift - Mon off", JSON.stringify(bMon?.name));
void cara;

const again = await planMondays(db, { from: "2026-12-21", weeks: 4 });
check("run again for 4 weeks: only the 4th Monday new, the 3 written ones left as they are", again.add.length === 1 && again.add[0]!.day === "2027-01-11" && again.taken.length === 3, JSON.stringify({ add: again.add.map((p) => p.day), taken: again.taken }));
await db.collection("rosterassignments").insertOne({ _id: new Types.ObjectId(), organization: INTL, employee: new Types.ObjectId(asha.eid), user: new Types.ObjectId(asha.uid), workSchedule: NINE_SUN._id, effectiveFrom: at("2027-02-01T00:00:00.000Z"), effectiveTo: null, notes: "set by HR" });
check("undo: the 3 gone", (await undoMondays(db, undoFile)) === 3 && (await db.collection("rosterassignments").countDocuments({ notes: NOTE })) === 0);
check("…and HR's own roster kept", (await db.collection("rosterassignments").countDocuments({ notes: "set by HR" })) === 1);

console.log(`\n${n - fail}/${n} checks passed`);
await db.dropDatabase();
await mongoose.disconnect();
process.exit(fail ? 1 : 0);
