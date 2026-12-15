import type { Response, NextFunction } from "express";
import type { AuthenticatedRequest } from "../types/index.js";
import { JobRequisitionService } from "../services/jobRequisitionService.js";
import {
  createRequisitionSchema, updateRequisitionSchema, reviewRequisitionSchema, withdrawRequisitionSchema, setQuestionsSchema,
  setStandingSchema,
} from "../validations/jobRequisitionValidation.js";
import { sendSuccess, sendError } from "../utils/response.js";
import { putObject, attachmentKey } from "../services/uploadService.js";
import { extFromMime } from "../middleware/upload.js";
import { getOrgId } from "../utils/orgContext.js";
import { hasPermission } from "../middleware/permissions.js";

const service = new JobRequisitionService();

/**
 * The caller's id when they are only here as a department head — the route
 * let them in without the hiring permission for this action — so the service
 * scopes to their departments. Undefined for anyone holding the permission.
 */
const headOnly = (req: AuthenticatedRequest, action: "view" | "create" | "edit") =>
  hasPermission(req.user?.role, "hiring", action) ? undefined : req.user!.userId;

export const createRequisition = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = createRequisitionSchema.safeParse(req.body);
    if (!parsed.success) { sendError(res, "Validation failed", 400, parsed.error.flatten().fieldErrors); return; }
    // A team head may raise it for another organisation (2026-12-15).
    const target = parsed.data.organization ? String(parsed.data.organization) : null;
    const record = target && target !== getOrgId()
      ? await service.createForOtherOrg(parsed.data, req.user!.userId, target)
      : await service.create(parsed.data, req.user!.userId, !!headOnly(req, "create"));
    sendSuccess(res, "Requisition raised", record, 201);
  } catch (error) { next(error); }
};

export const getRequisitions = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { records, pagination } = await service.list(req.query as Record<string, string>, headOnly(req, "view"), req.user!.userId);
    sendSuccess(res, "Requisitions retrieved", records, 200, pagination);
  } catch (error) { next(error); }
};

export const getRequisitionById = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Requisition retrieved", await service.getById(req.params.id, headOnly(req, "view"), req.user!.userId)); }
  catch (error) { next(error); }
};

export const updateRequisition = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = updateRequisitionSchema.safeParse(req.body);
    if (!parsed.success) { sendError(res, "Validation failed", 400, parsed.error.flatten().fieldErrors); return; }
    sendSuccess(res, "Requisition updated", await service.update(req.params.id, parsed.data, headOnly(req, "edit"), req.user!.userId));
  } catch (error) { next(error); }
};

/** The interview questions, replaced as a set — by the raiser or HR, before or after approval. */
export const setRequisitionQuestions = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = setQuestionsSchema.safeParse(req.body);
    if (!parsed.success) { sendError(res, "Validation failed", 400, parsed.error.flatten().fieldErrors); return; }
    const record = await service.setQuestions(req.params.id, parsed.data.interviewQuestions, {
      userId: req.user!.userId,
      canEdit: hasPermission(req.user?.role, "hiring", "edit"),
      forHead: !!headOnly(req, "view"),
    });
    sendSuccess(res, "Interview questions saved", record);
  } catch (error) { next(error); }
};

/** Active, closed or cancelled once approved, and/or the priority — the list's dropdowns. */
export const setRequisitionStanding = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = setStandingSchema.safeParse(req.body ?? {});
    if (!parsed.success) { sendError(res, "Validation failed", 400, parsed.error.flatten().fieldErrors); return; }
    const record = await service.setStanding(req.params.id, parsed.data, {
      userId: req.user!.userId,
      canEdit: hasPermission(req.user?.role, "hiring", "edit"),
      forHead: !!headOnly(req, "view"),
    });
    sendSuccess(res, "Requisition updated", record);
  } catch (error) { next(error); }
};

export const reviewRequisition = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = reviewRequisitionSchema.safeParse(req.body);
    if (!parsed.success) { sendError(res, "Validation failed", 400, parsed.error.flatten().fieldErrors); return; }
    const record = await service.review(req.params.id, parsed.data, req.user!.userId, req.user!.role as never);
    sendSuccess(res, `Requisition ${parsed.data.status}`, record);
  } catch (error) { next(error); }
};

/** The raiser (or HR) taking it back before it is decided. */
export const withdrawRequisition = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = withdrawRequisitionSchema.safeParse(req.body ?? {});
    if (!parsed.success) { sendError(res, "Validation failed", 400, parsed.error.flatten().fieldErrors); return; }
    const record = await service.withdraw(
      req.params.id,
      { userId: req.user!.userId, canEdit: hasPermission(req.user?.role, "hiring", "edit") },
      parsed.data.reason
    );
    sendSuccess(res, "Requisition withdrawn", record);
  } catch (error) { next(error); }
};

export const deleteRequisition = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Requisition deleted", await service.remove(req.params.id)); }
  catch (error) { next(error); }
};

/** Attach a JD. Same 10 MB document path as a candidate's CV. */
export const uploadJd = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.file) { sendError(res, "No file uploaded", 400); return; }
    // Checked before the file is stored, so a refused head leaves nothing behind.
    const head = headOnly(req, "edit");
    if (head) await service.assertHeadMayEdit(req.params.id, head);
    const ext = extFromMime(req.file.mimetype);
    const key = attachmentKey(getOrgId(), req.params.id, "jds", ext, Date.now());
    await putObject(key, req.file.buffer, req.file.mimetype);
    sendSuccess(res, "JD attached", await service.setJd(req.params.id, key, req.file.originalname, !!head));
  } catch (error) { next(error); }
};

/** Whether a hiring chain is configured — the page warns when it is not. */
export const getHiringWorkflowState = async (_req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Hiring workflow", await service.workflowState()); }
  catch (error) { next(error); }
};

/** Who a department head could be replacing — their own departments' people. */
export const getOtherOrgs = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Other organisations", await service.otherOrgsFor(req.user!.userId)); }
  catch (error) { next(error); }
};

export const getReplaceable = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, "Replaceable employees", await service.replaceableFor(req.user!.userId)); }
  catch (error) { next(error); }
};
