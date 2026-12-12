/**
 * One-off (2026-12-12): tick the Windows PCs and laptops for the monthly security audit, and record each computer's OS.
 *
 * Picks computers by name, or category laptop / mini_pc (most desktops are filed as "monitor" with "Desktop" in the name),
 * the same way as the audit timetable:
 *   - Mac / MacBook / iMac → os "mac", not ticked
 *   - Chromebook           → os "chromeos", not ticked
 *   - chargers, keyboards, mice → left alone (a laptop listed "+ Charger" is still a laptop)
 *   - every other computer → os "windows", ticked
 * Retired assets are left alone. Only assets not yet ticked change.
 *
 * Dry run by default — prints what it would change. To write:
 *   bun src/scripts/markSecurityAuditMachines.ts --write --expect <number the dry run said it would tick>
 */
import mongoose from "mongoose";
import { connectDB } from "../config/database.js";
import { Asset } from "../models/Asset.js";

const COMPUTER = /\b(laptops?|notebooks?|macbooks?|pcs?|desktops?|computers?|imacs?|cpus?|workstations?|mac ?mini|all[- ]in[- ]one|thinkpad|elitebook|probook|latitude|inspiron|vostro|ideapad|pavilion)\b/i;
const write = process.argv.includes("--write");
const expectAt = process.argv.indexOf("--expect");
const expected = expectAt > -1 ? Number(process.argv[expectAt + 1]) : null;

await connectDB();
const assets: any[] = await Asset.find({ status: { $ne: "retired" } }).select("organization name category assetTag os securityAudit status").lean();
const plan: Array<{ a: any; os: string; tick: boolean }> = [];
for (const a of assets) {
  const text = `${a.category ?? ""} ${a.name ?? ""}`;
  if (!(a.category === "laptop" || a.category === "mini_pc" || COMPUTER.test(text))) continue;
  // A charger on its own is left out; a laptop listed "+ Charger" is still a laptop (2026-12-12: 7 were skipped).
  if (a.category === "charger" || (/\bcharger\b/i.test(a.name ?? "") && !/\+\s*charger/i.test(a.name ?? ""))) continue;
  // Peripherals filed under a computer category (a keyboard under mini_pc).
  if (/\b(keyboard|mouse|headphones?|webcam)\b/i.test(a.name ?? "")) continue;
  const os = /\b(mac|macbook|imac)\b/i.test(text) ? "mac" : /chromebook/i.test(text) ? "chromeos" : "windows";
  plan.push({ a, os, tick: os === "windows" });
}
const changes = plan.filter((p) => p.a.os !== p.os || !!p.a.securityAudit !== p.tick);
const ticks = changes.filter((p) => p.tick && !p.a.securityAudit);
for (const p of changes) console.log(`${p.tick ? "TICK " : "     "} ${String(p.a.assetTag).padEnd(32)} ${String(p.a.name).slice(0, 44).padEnd(44)} os ${p.a.os || "—"} → ${p.os}${p.a.status === "maintenance" ? "  (in repair)" : ""}`);
console.log(`\nComputers found: ${plan.length} (Windows ${plan.filter((p) => p.os === "windows").length}, Mac ${plan.filter((p) => p.os === "mac").length}, Chromebook ${plan.filter((p) => p.os === "chromeos").length})`);
console.log(`Would change ${changes.length}; would tick ${ticks.length} for the audit.`);
if (!write) { console.log("\nDry run — nothing written. Add --write --expect " + ticks.length + " to write."); await mongoose.disconnect(); process.exit(0); }
if (expected !== ticks.length) { console.log(`\nRefused: --expect ${expected} but ${ticks.length} would be ticked. Nothing written.`); await mongoose.disconnect(); process.exit(1); }
let n = 0;
for (const p of changes) { await Asset.updateOne({ _id: p.a._id }, { $set: { os: p.os, ...(p.tick ? { securityAudit: true } : {}) } }); n++; }
console.log(`\nWritten: ${n} assets changed, ${ticks.length} ticked.`);
await mongoose.disconnect();
