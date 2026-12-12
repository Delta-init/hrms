import type { Response, NextFunction } from "express";
import type { AuthenticatedRequest } from "../types/index.js";
import { SecurityAuditService } from "../services/securityAuditService.js";
import { sendSuccess } from "../utils/response.js";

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
