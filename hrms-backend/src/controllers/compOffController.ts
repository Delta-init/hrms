import type { Response, NextFunction } from "express";
import type { AuthenticatedRequest } from "../types/index.js";
import { CompOffService } from "../services/compOffService.js";
import {
  grantCompOffSchema, requestCompOffSchema, approveCompOffSchema, rejectCompOffSchema, approveManyCompOffSchema,
} from "../validations/compOffValidation.js";
import { sendSuccess, sendError } from "../utils/response.js";

const service = new CompOffService();

export const grantCompOff = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = grantCompOffSchema.safeParse(req.body);
    if (!parsed.success) { sendError(res, "Validation failed", 400, parsed.error.flatten().fieldErrors); return; }
    sendSuccess(res, "Comp-off credited", await service.grant(parsed.data, req.user!.userId), 201);
  } catch (error) { next(error); }
};

export const getCompOffCredits = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Credits retrieved", await service.list(req.query as Record<string, string>)); } catch (error) { next(error); }
};

export const revokeCompOffCredit = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Credit revoked", await service.revoke(req.params.id)); } catch (error) { next(error); }
};

export const getCompOffSuggestions = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const days = req.query.days ? parseInt(req.query.days as string, 10) : 60;
    sendSuccess(res, "Suggestions retrieved", await service.suggestions(Number.isFinite(days) ? days : 60));
  } catch (error) { next(error); }
};

export const getMyCompOffBalance = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Balance retrieved", await service.balanceFor(req.user!.userId)); } catch (error) { next(error); }
};

export const getMyCompOffCredits = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Credits retrieved", await service.myCredits(req.user!.userId)); } catch (error) { next(error); }
};

export const getMyCompOffDays = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Worked days retrieved", await service.daysFor(req.user!.userId)); } catch (error) { next(error); }
};

export const getCompOffDaysFor = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Worked days retrieved", await service.daysFor(req.params.userId)); } catch (error) { next(error); }
};

export const getCompOffBalanceFor = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Balance retrieved", await service.balanceFor(req.params.userId)); } catch (error) { next(error); }
};

export const requestCompOff = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = requestCompOffSchema.safeParse(req.body);
    if (!parsed.success) { sendError(res, "Validation failed", 400, parsed.error.flatten().fieldErrors); return; }
    sendSuccess(res, "Comp-off requested", await service.request(req.user!.userId, parsed.data), 201);
  } catch (error) { next(error); }
};

export const approveCompOff = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = approveCompOffSchema.safeParse(req.body ?? {});
    if (!parsed.success) { sendError(res, "Validation failed", 400, parsed.error.flatten().fieldErrors); return; }
    sendSuccess(res, "Comp-off approved", await service.approve(req.params.id, parsed.data, req.user!.userId));
  } catch (error) { next(error); }
};

export const approveManyCompOff = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = approveManyCompOffSchema.safeParse(req.body);
    if (!parsed.success) { sendError(res, "Validation failed", 400, parsed.error.flatten().fieldErrors); return; }
    sendSuccess(res, "Comp-off approved", await service.approveMany(parsed.data.ids, req.user!.userId));
  } catch (error) { next(error); }
};

export const rejectCompOff = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = rejectCompOffSchema.safeParse(req.body);
    if (!parsed.success) { sendError(res, "Validation failed", 400, parsed.error.flatten().fieldErrors); return; }
    sendSuccess(res, "Comp-off rejected", await service.reject(req.params.id, parsed.data.note, req.user!.userId));
  } catch (error) { next(error); }
};
