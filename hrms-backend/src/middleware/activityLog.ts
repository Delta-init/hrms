import type { Request, Response, NextFunction } from "express";
import { ActivityLog } from "../models/ActivityLog.js";
import { User } from "../models/User.js";

/*
 * The activity log (2026-12-10): one line per change anybody makes — add, edit, approve, delete — and per sign-in
 * or password event. Recorded when the response has gone, so it never slows or blocks the work, and a failure to
 * record is only printed. What was typed is never kept: passwords and pay don't belong in a log.
 */

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/** Token plumbing, not something a person did. */
const SKIP = [/^\/auth\/(refresh-token|exchange)$/, /^\/notifications\b.*\/(read|seen)$/];
/** Sign-in and password events, named. Logged whether or not anybody is signed in. */
const AUTH_EVENTS: Record<string, [ok: string, failed: string]> = {
  "/auth/login": ["signed_in", "sign_in_failed"],
  "/auth/sso-login": ["signed_in_via_root", "sign_in_via_root_failed"],
  "/auth/set-password": ["activated_account", "activation_failed"],
  "/auth/forgot-password": ["asked_for_password_reset", "password_reset_request_failed"],
  "/auth/reset-password": ["reset_password", "password_reset_failed"],
  "/auth/change-password": ["changed_password", "password_change_failed"],
  "/auth/logout": ["signed_out", "sign_out_failed"],
};
const ID = /^[0-9a-f]{24}$/i;
const VERB: Record<string, string> = { POST: "created", PUT: "updated", PATCH: "updated", DELETE: "deleted" };

/** /api/v1/leaves/64ab…/review → area "leaves", record "64ab…", action "review". */
export function describe(method: string, path: string) {
  const parts = path.split("/").filter(Boolean);
  const area = parts[0] ?? "";
  const recordId = parts.find((p) => ID.test(p)) ?? "";
  const words = parts.slice(1).filter((p) => !ID.test(p));
  const last = words[words.length - 1];
  const action = last && !(method === "POST" && words.length === 0) ? last.replace(/-/g, "_") : VERB[method] ?? method.toLowerCase();
  return { area, recordId, action };
}

export function activityLog(req: Request, res: Response, next: NextFunction) {
  if (!WRITES.has(req.method)) { next(); return; }
  const path = (req.originalUrl || req.url).split("?")[0].replace(/^\/api\/v1/, "");
  if (SKIP.some((rx) => rx.test(path))) { next(); return; }
  const startedEmail = typeof (req.body as { email?: unknown })?.email === "string" ? String((req.body as { email: string }).email).toLowerCase().trim() : "";

  res.on("finish", () => {
    void (async () => {
      const r = req as Request & { user?: { userId: string; email: string }; activityOrg?: string | null };
      const event = AUTH_EVENTS[path];
      if (!r.user && !event) return; // devices (the kiosk) and anonymous calls
      const ok = res.statusCode < 400;
      let userId = r.user?.userId ?? null;
      let email = r.user?.email ?? startedEmail;
      let org: unknown = r.activityOrg ?? null;
      if (!r.user && email) {
        const u = await User.findOne({ email }).select("_id organization").lean<{ _id: unknown; organization?: unknown } | null>();
        if (u) { userId = String(u._id); org = u.organization ?? null; }
      }
      const d = describe(req.method, path);
      await ActivityLog.create({
        organization: org, user: userId, email, method: req.method, path: path.slice(0, 300),
        area: d.area, action: event ? event[ok ? 0 : 1] : d.action, recordId: d.recordId,
        status: res.statusCode, ok,
        ip: String(req.ip ?? "").replace(/^::ffff:/, ""),
        device: String(req.headers["user-agent"] ?? "").slice(0, 200),
      });
    })().catch((e) => console.error("📝 activity log failed:", e instanceof Error ? e.message : e));
  });
  next();
}
