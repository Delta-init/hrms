import { Types } from "mongoose";
import { User } from "../models/User.js";
import { Employee } from "../models/Employee.js";
import { Organization } from "../models/Organization.js";
import { Task, TaskCategory } from "../models/Task.js";
import { sendMailDetailed } from "../utils/mailer.js";
import { env } from "../config/env.js";

/*
 * Task emails (2026-11-26): the person gets the task itself by email when it's given to them — a one-off task, a
 * repeating task being set up, a day plan — and when it's sent back for redo. Not for each day's copy of a repeating
 * task, nor for a cancellation.
 *
 * Sent after the record is saved and off the request's path: a slow or failing mail server never holds up or undoes
 * the task, it is only logged. Each organisation's own SMTP settings are used, as for every other HRMS email.
 */

/** `task`: the task the email is about — each address it went to (or why not) is written on its history (2026-12-09). */
export interface Recipient { user?: unknown; employee?: unknown; task?: unknown }

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const PRIORITY: Record<string, string> = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };

async function tzOf(organization: unknown) {
  const o = organization ? await Organization.findById(organization).select("settings.timeZone").lean<{ settings?: { timeZone?: string } } | null>() : null;
  return o?.settings?.timeZone || "Asia/Dubai";
}
const when = (d: Date, tz: string) => d.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz });
const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const clock = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };

/**
 * Each person's addresses: their login's email and the one on their employee record — both when they differ
 * (2026-12-09: a person with an old login email got nothing). People without either come back with none.
 */
async function addresses(people: Recipient[]) {
  const userIds = people.map((p) => p.user).filter(Boolean).map(String);
  const empIds = people.map((p) => p.employee).filter(Boolean).map(String);
  const users = new Map((await User.find({ _id: { $in: userIds.map((x) => new Types.ObjectId(x)) } }).select("name email").lean()).map((u) => [String(u._id), u]));
  const emps = new Map((await Employee.find({ _id: { $in: empIds.map((x) => new Types.ObjectId(x)) } }).select("name email").lean()).map((e) => [String(e._id), e]));
  const out: Array<{ emails: string[]; name: string; task?: unknown }> = [];
  const seen = new Set<string>();
  for (const p of people) {
    const u = p.user ? users.get(String(p.user)) : undefined;
    const e = p.employee ? emps.get(String(p.employee)) : undefined;
    const emails = [...new Set([u?.email, e?.email].map((x) => String(x ?? "").trim().toLowerCase()).filter((x) => x.includes("@")))]
      .filter((x) => !seen.has(x));
    emails.forEach((x) => seen.add(x));
    out.push({ emails, name: String(e?.name || u?.name || ""), task: p.task });
  }
  return out;
}

/** A line on the task's history saying where its email went, so a missing email can be traced from the task itself. */
async function noteOnTask(task: unknown, note: string) {
  if (!task) return;
  await Task.updateOne({ _id: task }, { $push: { history: { at: new Date(), by: null, byName: "HRMS", action: "emailed", note } } });
}

function layout(o: { heading: string; intro: string; facts: Array<[string, string]>; body?: string; button: string; note?: string }) {
  const facts = o.facts.filter(([, v]) => v).map(([k, v]) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#888;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:4px 0;color:#222">${v}</td></tr>`).join("");
  return `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;color:#222">` +
    `<h2 style="color:#4f46e5;margin:0 0 6px">${esc(o.heading)}</h2>` +
    `<p style="color:#555;margin:0 0 14px">${o.intro}</p>` +
    (facts ? `<table style="border-collapse:collapse;font-size:14px;margin-bottom:14px">${facts}</table>` : "") +
    (o.body ?? "") +
    (o.note ? `<p style="color:#555;font-size:14px">${o.note}</p>` : "") +
    `<p style="margin-top:18px"><a href="${env.CLIENT_URL}/tasks" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:600">${esc(o.button)}</a></p>` +
    `<p style="color:#999;font-size:12px;margin-top:20px">Sent automatically by Delta HRMS.</p></div>`;
}

const stepsHtml = (steps: string[], title = "Steps") => steps.length
  ? `<p style="margin:0 0 4px;font-weight:600;font-size:14px">${esc(title)}</p><ol style="margin:0 0 12px;padding-left:20px;color:#333;font-size:14px">${steps.map((s) => `<li style="margin:2px 0">${esc(s)}</li>`).join("")}</ol>`
  : "";
const stepsText = (steps: string[]) => (steps.length ? `\nSteps:\n${steps.map((s, i) => `  ${i + 1}. ${s}`).join("\n")}\n` : "");

/**
 * What became of a task's emails, for the person who gave it (2026-12-18). Before, the email went out in the
 * background after "Task assigned" was already on screen, so when it never arrived nobody knew — the reason sat
 * only in the server log and the task's history.
 */
export interface EmailOutcome {
  /** Everyone's emails were dealt with before the wait ran out; when false the rest are still going. */
  finished: boolean;
  sent: number;
  /** People with no email at all on their login or employee record. */
  noAddress: string[];
  failed: Array<{ name: string; reason: string }>;
}

/** How long giving a task waits for its emails before answering; the rest carry on in the background. */
export const EMAIL_WAIT_MS = 15_000;

/**
 * Send each person their email and write the outcome on the task. Never throws (a failure is an outcome).
 * The sending carries on in the background whatever the caller does with the promise.
 */
function sendEach(people: Recipient[], organization: unknown, build: (name: string) => { subject: string; html: string; text: string }): Promise<EmailOutcome> {
  const out: EmailOutcome = { finished: false, sent: 0, noAddress: [], failed: [] };
  return (async () => {
    for (const r of await addresses(people)) {
      if (!r.emails.length) {
        console.warn("✉️  task email skipped: no email on file for", r.name || "someone");
        out.noAddress.push(r.name || "Someone");
        await noteOnTask(r.task, "Not emailed: there is no email on their login or employee record");
        continue;
      }
      const m = build(r.name);
      for (const to of r.emails) {
        // sendMailDetailed logs the send or the failure itself.
        const res = await sendMailDetailed({ to, organization: organization ? String(organization) : null, ...m });
        if (res.sent) out.sent++;
        else out.failed.push({ name: r.name || to, reason: res.reason ?? "unknown reason" });
        await noteOnTask(r.task, res.sent ? `Emailed to ${to}` : `Email to ${to} failed: ${res.reason ?? "unknown reason"}`);
      }
    }
    out.finished = true;
    return out;
  })().catch((e) => {
    const reason = e instanceof Error ? e.message : String(e);
    console.error("✉️  task email failed:", reason);
    out.failed.push({ name: "Everyone", reason });
    out.finished = true;
    return out;
  });
}

/** The outcome so far, waiting at most `ms` for the emails to finish. */
export async function within(p: Promise<EmailOutcome>, ms = EMAIL_WAIT_MS): Promise<EmailOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<EmailOutcome>((done) => { timer = setTimeout(() => done({ finished: false, sent: 0, noAddress: [], failed: [] }), ms); });
  try { return await Promise.race([p, late]); } finally { clearTimeout(timer); }
}

async function categoryName(id: unknown) {
  if (!id) return "";
  const c = await TaskCategory.findById(id).select("name").lean<{ name?: string } | null>();
  return String(c?.name ?? "");
}

interface TaskLike {
  title: string; details?: string; category?: unknown; priority?: string; steps: string[];
  needsApproval: boolean; proofRequired: boolean;
  /** How many files HR attached — named, not linked: file links expire within the hour. */
  attachments?: number;
}
const extras = (t: TaskLike) => [
  t.attachments ? `${t.attachments} file${t.attachments === 1 ? " is" : "s are"} attached to it in HRMS.` : "",
  t.needsApproval ? "When you mark it done, it goes to HR to approve." : "",
  t.proofRequired ? "Attach a photo or file as proof when you mark it done." : "",
].filter(Boolean).join(" ");

export async function emailTaskAssigned(people: Recipient[], t: TaskLike & { dueAt: Date }, byName: string, organization: unknown): Promise<{ done: Promise<EmailOutcome> }> {
  const [tz, cat] = await Promise.all([tzOf(organization), categoryName(t.category)]);
  const due = when(t.dueAt, tz);
  // Wrapped: an async function would flatten a returned promise, and the caller would wait for every email.
  return { done: sendEach(people, organization, (name) => ({
    subject: `New task: ${t.title} (due ${due})`,
    html: layout({
      heading: t.title,
      intro: `Hi ${esc(name || "there")}, ${esc(byName || "HR")} has given you a task.`,
      facts: [["Due", esc(due)], ["Category", esc(cat)], ["Priority", t.priority && t.priority !== "normal" ? esc(PRIORITY[t.priority] ?? t.priority) : ""], ["Details", esc(t.details ?? "").replace(/\n/g, "<br>")]],
      body: stepsHtml(t.steps), note: esc(extras(t)), button: "Open my tasks",
    }),
    text: `Hi ${name || "there"},\n\n${byName || "HR"} has given you a task: ${t.title}\nDue: ${due}\n${cat ? `Category: ${cat}\n` : ""}${t.details ? `\n${t.details}\n` : ""}${stepsText(t.steps)}${extras(t) ? `\n${extras(t)}\n` : ""}\n${env.CLIENT_URL}/tasks\n`,
  })) };
}

export async function emailSeriesCreated(people: Recipient[], t: TaskLike & { repeatText: string; dueTime: string; next: string[]; endsText: string }, byName: string, organization: unknown): Promise<{ done: Promise<EmailOutcome> }> {
  const cat = await categoryName(t.category);
  const next = t.next.map(day).join(", ");
  return { done: sendEach(people, organization, (name) => ({
    subject: `New repeating task: ${t.title} (${t.repeatText})`,
    html: layout({
      heading: t.title,
      intro: `Hi ${esc(name || "there")}, ${esc(byName || "HR")} has given you a repeating task. It appears in your tasks on each day it's due.`,
      facts: [["Repeats", `${esc(t.repeatText)}, due by ${esc(clock(t.dueTime))}`], ["Next", esc(next)], ["Ends", esc(t.endsText)], ["Category", esc(cat)], ["Priority", t.priority && t.priority !== "normal" ? esc(PRIORITY[t.priority] ?? t.priority) : ""], ["Details", esc(t.details ?? "").replace(/\n/g, "<br>")]],
      body: stepsHtml(t.steps), note: esc(extras(t)), button: "Open my tasks",
    }),
    text: `Hi ${name || "there"},\n\n${byName || "HR"} has given you a repeating task: ${t.title}\nRepeats: ${t.repeatText}, due by ${clock(t.dueTime)}\nNext: ${next}\nEnds: ${t.endsText}\n${t.details ? `\n${t.details}\n` : ""}${stepsText(t.steps)}${extras(t) ? `\n${extras(t)}\n` : ""}\n${env.CLIENT_URL}/tasks\n`,
  })) };
}

export function emailDayPlanCreated(person: Recipient, p: { name: string; daysText: string; rounds: number; items: Array<{ start: string; title: string; mins: number; checks: number; kind: string }> }, byName: string, organization: unknown) {
  const rows = p.items.map((i) =>
    `<tr><td style="padding:5px 12px 5px 0;color:#4f46e5;font-weight:600;white-space:nowrap;vertical-align:top">${esc(clock(i.start))}</td>` +
    `<td style="padding:5px 0;color:${i.kind === "break" ? "#888" : "#222"}">${esc(i.title)}<span style="color:#888;font-size:12px"> · ${i.mins} min${i.checks ? ` · ${i.checks} checks` : ""}</span></td></tr>`).join("");
  sendEach([person], organization, (name) => ({
    subject: `Your day plan: ${p.name}`,
    html: layout({
      heading: p.name,
      intro: `Hi ${esc(name || "there")}, ${esc(byName || "HR")} has set up your day by the clock. Open Tasks each morning to tick off each area and its checks. You can add a task anywhere, or move one, and the rest of the day re-times itself.`,
      facts: [["Days", esc(p.daysText)], ["Rounds", p.rounds ? `Every ${p.rounds} minutes` : ""]],
      body: `<table style="border-collapse:collapse;font-size:14px;margin-bottom:10px">${rows}</table>`,
      button: "Open today's plan",
    }),
    text: `Hi ${name || "there"},\n\n${byName || "HR"} has set up your day plan: ${p.name}\nDays: ${p.daysText}\n\n${p.items.map((i) => `${clock(i.start).padStart(8)}  ${i.title} (${i.mins} min)`).join("\n")}\n\nOpen Tasks each morning to tick it off.\n${env.CLIENT_URL}/tasks\n`,
  }));
}

export function emailSentBack(person: Recipient, title: string, reason: string, byName: string, organization: unknown) {
  sendEach([person], organization, (name) => ({
    subject: `Task sent back: ${title}`,
    html: layout({
      heading: `Sent back: ${title}`,
      intro: `Hi ${esc(name || "there")}, ${esc(byName || "HR")} has sent this task back to be done again.`,
      facts: [["Reason", esc(reason).replace(/\n/g, "<br>")]],
      button: "Open the task",
    }),
    text: `Hi ${name || "there"},\n\n${byName || "HR"} has sent "${title}" back to be done again.\nReason: ${reason}\n\n${env.CLIENT_URL}/tasks\n`,
  }));
}
