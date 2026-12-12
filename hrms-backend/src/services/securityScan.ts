/**
 * Reads the report the HRMS check script writes on a Windows PC (2026-12-12; script in the website's
 * public/security-check.ps1). Turns it into a suggested pass/fail for the eight remote checks — the auditor
 * looks them over and saves. Admin accounts and software are never decided here: only listed for the auditor.
 */

type Bool = boolean | null | undefined;
type Num = number | null | undefined;
export interface ScanReport {
  tool?: string; version?: number; at?: string; computerName?: string; user?: string; isAdmin?: boolean;
  serial?: string;
  updates?: { lastInstalled?: string | null; daysSince?: Num; pending?: Num };
  antivirus?: { products?: Array<{ name?: string; enabled?: Bool; upToDate?: Bool }>; defender?: { enabled?: Bool; realTime?: Bool; signatureAgeDays?: Num } };
  firewall?: { profiles?: Array<{ name?: string; enabled?: Bool }> };
  screenLock?: { timeoutSeconds?: Num; secure?: Bool; policySeconds?: Num };
  admins?: string[];
  software?: string[];
  bitlocker?: { status?: string; needsAdmin?: Bool };
  usbStorage?: { blocked?: Bool };
}
export type Suggestion = { key: string; result: "pass" | "fail" | ""; why: string };

const MAX_UPDATE_AGE = 40;   // days since the last Windows update before it counts as behind
const MAX_SIGNATURE_AGE = 7; // days for antivirus definitions
const MAX_LOCK = 900;        // seconds before the screen must lock (15 min)
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []) as T[];
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strs = (v: unknown, cap: number) => (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).filter((x) => typeof x === "string").map((x) => (x as string).slice(0, 200)).slice(0, cap);
export const normSerial = (s: unknown) => String(s ?? "").replace(/\s+/g, "").toUpperCase();

export function readScan(raw: unknown): { computerName: string; serial: string; suggestions: Suggestion[]; admins: string[]; software: string[] } {
  if (!raw || typeof raw !== "object") throw Object.assign(new Error("That isn't a check-script report"), { statusCode: 400 });
  const r = raw as ScanReport;
  if (r.tool !== "hrms-security-check") throw Object.assign(new Error("That isn't a report from the HRMS check script"), { statusCode: 400 });
  const out: Suggestion[] = [];
  const say = (key: string, result: Suggestion["result"], why: string) => out.push({ key, result, why });

  // Windows updates
  const days = num(r.updates?.daysSince), pending = num(r.updates?.pending);
  if (pending && pending > 0) say("updates", "fail", `${pending} update(s) waiting to install`);
  else if (days != null && days > MAX_UPDATE_AGE) say("updates", "fail", `Last update installed ${days} days ago`);
  else if (days != null) say("updates", "pass", `Last update ${days} day(s) ago${pending === 0 ? ", nothing waiting" : ""}`);
  else say("updates", "", "Couldn't read the update history");

  // Antivirus
  const products = arr<{ name?: string; enabled?: Bool; upToDate?: Bool }>(r.antivirus?.products).filter((p) => p && typeof p === "object");
  const good = products.find((p) => p.enabled === true && p.upToDate === true);
  const d = r.antivirus?.defender;
  const sig = num(d?.signatureAgeDays);
  if (good) say("antivirus", "pass", `${good.name ?? "Antivirus"} on and up to date`);
  else if (d?.enabled === true && d?.realTime === true && sig != null && sig <= MAX_SIGNATURE_AGE) say("antivirus", "pass", `Microsoft Defender on, definitions ${sig} day(s) old`);
  else if (products.length || d?.enabled != null) {
    const why = products.length ? products.map((p) => `${p.name ?? "?"}: ${p.enabled ? "on" : "off"}, ${p.upToDate ? "up to date" : "out of date"}`).join("; ") : `Defender ${d?.enabled ? "on" : "off"}${d?.realTime === false ? ", real-time off" : ""}${sig != null ? `, definitions ${sig} days old` : ""}`;
    say("antivirus", "fail", why);
  } else say("antivirus", "", "No antivirus reported to Windows — check by hand");

  // Firewall
  const profiles = arr<{ name?: string; enabled?: Bool }>(r.firewall?.profiles).filter((p) => p && typeof p === "object");
  const off = profiles.filter((p) => p.enabled !== true);
  if (!profiles.length) say("firewall", "", "Couldn't read the firewall");
  else if (off.length) say("firewall", "fail", `Off for: ${off.map((p) => p.name ?? "?").join(", ")}`);
  else say("firewall", "pass", "On for every network type");

  // Screen lock: the policy timeout, or a password-protected screen saver
  const policy = num(r.screenLock?.policySeconds);
  const saver = r.screenLock?.secure === true ? num(r.screenLock?.timeoutSeconds) : null;
  const lock = [policy, saver].filter((x): x is number => x != null && x > 0).sort((a, b) => a - b)[0] ?? null;
  if (lock != null && lock <= MAX_LOCK) say("screen_lock", "pass", `Locks after ${Math.round(lock / 60)} min`);
  else if (lock != null) say("screen_lock", "fail", `Locks only after ${Math.round(lock / 60)} min (should be 15 or less)`);
  else say("screen_lock", "fail", "No automatic screen lock found");

  const admins = strs(r.admins, 50);
  say("admin_accounts", "", admins.length ? `${admins.length} admin account(s): ${admins.join(", ")}` : "Couldn't read the admin accounts");
  const software = strs(r.software, 500);
  say("software", "", software.length ? `${software.length} programs installed — look down the list` : "Couldn't read the installed programs");

  // BitLocker
  const bl = String(r.bitlocker?.status ?? "").toLowerCase();
  if (bl === "on") say("encryption", "pass", "BitLocker on for C:");
  else if (bl === "off") say("encryption", "fail", "BitLocker off for C:");
  else say("encryption", "", r.bitlocker?.needsAdmin ? "Run the script as administrator to read BitLocker" : "Couldn't read BitLocker");

  // USB storage
  if (r.usbStorage?.blocked === true) say("usb", "pass", "USB storage blocked");
  else if (r.usbStorage?.blocked === false) say("usb", "", "USB storage is allowed — check it against company policy");
  else say("usb", "", "Couldn't read the USB setting");

  return { computerName: String(r.computerName ?? "").slice(0, 80), serial: String(r.serial ?? "").trim().slice(0, 80), suggestions: out, admins, software };
}
