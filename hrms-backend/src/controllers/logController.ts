import type { Response, NextFunction } from "express";
import type { AuthenticatedRequest } from "../types/index.js";
import { EmailLog } from "../models/EmailLog.js";
import { ActivityLog } from "../models/ActivityLog.js";
import { AuditLog } from "../models/AuditLog.js";
import { sendSuccess, sendError, buildPagination } from "../utils/response.js";
import { scoped } from "../utils/orgContext.js";
import { searchRegex } from "../utils/query.js";

/* The Logs page (2026-12-10): emails sent, changes made, and "View as" — for the organisation in scope. */

const pageOf = (q: Record<string, unknown>) => {
  const page = Math.max(1, parseInt(String(q.page ?? "1"), 10) || 1);
  const limit = Math.min(200, Math.max(1, parseInt(String(q.limit ?? "50"), 10) || 50));
  return { page, limit, skip: (page - 1) * limit };
};
const dates = (q: Record<string, unknown>) => {
  const range: Record<string, Date> = {};
  if (q.from) range.$gte = new Date(`${String(q.from)}T00:00:00+04:00`);
  if (q.to) range.$lt = new Date(new Date(`${String(q.to)}T00:00:00+04:00`).getTime() + 86_400_000);
  return Object.keys(range).length ? { createdAt: range } : {};
};

export const listEmails = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const q = req.query as Record<string, unknown>;
    const { page, limit, skip } = pageOf(q);
    const filter: Record<string, unknown> = scoped({ ...dates(q) });
    if (q.status && ["sent", "failed", "not_sent"].includes(String(q.status))) filter.status = String(q.status);
    if (q.search) { const rx = searchRegex(String(q.search)); filter.$or = [{ to: rx }, { subject: rx }]; }
    const [rows, total] = await Promise.all([
      EmailLog.find(filter).select("-text").sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      EmailLog.countDocuments(filter),
    ]);
    sendSuccess(res, "Emails", rows, 200, buildPagination(total, page, limit));
  } catch (e) { next(e); }
};

export const getEmail = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const row = await EmailLog.findOne(scoped({ _id: req.params.id })).lean();
    if (!row) { sendError(res, "Email not found", 404); return; }
    sendSuccess(res, "Email", row);
  } catch (e) { next(e); }
};

export const listActivity = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const q = req.query as Record<string, unknown>;
    const { page, limit, skip } = pageOf(q);
    const filter: Record<string, unknown> = scoped({ ...dates(q) });
    if (q.area) filter.area = String(q.area);
    if (q.result === "ok") filter.ok = true;
    if (q.result === "failed") filter.ok = false;
    if (q.search) { const rx = searchRegex(String(q.search)); filter.$or = [{ email: rx }, { path: rx }, { action: rx }, { recordId: String(q.search).trim() }]; }
    const [rows, total] = await Promise.all([
      ActivityLog.find(filter).populate("user", "name").sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      ActivityLog.countDocuments(filter),
    ]);
    sendSuccess(res, "Activity", rows, 200, buildPagination(total, page, limit));
  } catch (e) { next(e); }
};

export const activityAreas = async (_req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Areas", (await ActivityLog.distinct("area", scoped({}))).filter(Boolean).sort()); } catch (e) { next(e); }
};

/** The "View as" record kept since impersonation was added. */
export const listViewAs = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const q = req.query as Record<string, unknown>;
    const { page, limit, skip } = pageOf(q);
    const filter: Record<string, unknown> = scoped({ ...dates(q) });
    const [rows, total] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLog.countDocuments(filter),
    ]);
    sendSuccess(res, "View as", rows, 200, buildPagination(total, page, limit));
  } catch (e) { next(e); }
};
