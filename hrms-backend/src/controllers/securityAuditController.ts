import type { Response, NextFunction } from "express";
import type { AuthenticatedRequest } from "../types/index.js";
import { SecurityAuditService } from "../services/securityAuditService.js";
import { sendSuccess } from "../utils/response.js";
import { putObject, attachmentKey } from "../services/uploadService.js";
import { extFromMime } from "../middleware/upload.js";
import { getOrgId } from "../utils/orgContext.js";
import { hasPermission } from "../middleware/permissions.js";

/* Monthly security audits (2026-12-12). */
const service = new SecurityAuditService();
type H = (req: AuthenticatedRequest) => Promise<unknown>;
const wrap = (message: string, fn: H, status = 200) => async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, message, await fn(req), status); } catch (e) { next(e); }
};
const body = (req: AuthenticatedRequest) => (req.body ?? {}) as Record<string, any>;
const id = (req: AuthenticatedRequest) => String(req.params.id);

export const listRounds = wrap("Plans", () => service.rounds());
export const getRound = wrap("Plan", (req) => service.round(id(req)));
export const getMachines = wrap("Machines", () => service.machines());
export const getPeople = wrap("People", () => service.people());
export const planRound = wrap("Month planned", (req) => service.plan(body(req) as never, req.user!.userId), 201);
export const deleteRound = wrap("Plan deleted", (req) => service.removeRound(id(req)));
export const recordAudit = wrap("Audit saved", (req) => service.record(id(req), body(req) as never, req.user!.userId));
export const missAudit = wrap("Rebooked", (req) => service.miss(id(req), String(body(req).why ?? ""), req.user!.userId));
export const moveAudit = wrap("Moved", (req) => service.move(id(req), body(req) as never, req.user!.userId));
export const fixIssue = wrap("Marked fixed", (req) => service.fix(id(req), String(req.params.key), String(body(req).note ?? ""), req.user!.userId));
export const openIssues = wrap("Open issues", () => service.openIssues());
export const assetAudits = wrap("Audits for asset", (req) => service.forAsset(String(req.params.assetId)));

/* Documents (2026-12-12): sent as multipart "files" (up to 10) — PDF or images, 10 MB each. */
const stored = async (req: AuthenticatedRequest) => {
  const sent = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
  const uploads = [...(sent.file ?? []), ...(sent.files ?? [])];
  const out: Array<{ key: string; name: string }> = [];
  for (const [i, f] of uploads.entries()) {
    const key = attachmentKey(getOrgId(), req.user!.userId, "security-audit", extFromMime(f.mimetype), Date.now() + i);
    await putObject(key, f.buffer, f.mimetype);
    out.push({ key, name: f.originalname });
  }
  return out;
};
export const addAuditFiles = wrap("Attached", async (req) => service.addFiles("audit", id(req), await stored(req), req.user!.userId));
export const removeAuditFile = wrap("Removed", (req) => service.removeFile("audit", id(req), String(req.query.key ?? ""), req.user!.userId));
export const addRoundFiles = wrap("Attached", async (req) => service.addFiles("round", id(req), await stored(req), req.user!.userId));
export const removeRoundFile = wrap("Removed", (req) => service.removeFile("round", id(req), String(req.query.key ?? ""), req.user!.userId));
export const compareRound = wrap("Compared", (req) => service.compare(id(req)));

/* Remote / on-site parts (2026-12-12). */
export const recordOnsite = wrap("On-site check saved", async (req) => {
  const b = body(req);
  let checks: unknown = b.checks;
  if (typeof checks === "string") { try { checks = JSON.parse(checks); } catch { checks = []; } }
  const photos = await stored(req);
  return service.recordOnsite(id(req), { checks: (checks ?? []) as never, notes: typeof b.notes === "string" ? b.notes : "" }, photos, req.user!.userId, hasPermission(req.user?.role, "securityAudits", "edit"));
});
export const setCheckers = wrap("On-site checkers saved", (req) => service.setCheckers(id(req), (body(req).onsiteCheckers ?? []) as never));
export const myOnsite = wrap("My on-site checks", (req) => service.myOnsite(req.user!.userId));
export const scanAudit = wrap("Report read", (req) => service.scan(id(req), body(req).report, String(body(req).fileName ?? ""), req.user!.userId));
