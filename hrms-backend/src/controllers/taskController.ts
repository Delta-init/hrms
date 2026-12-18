import type { Response, NextFunction } from "express";
import type { AuthenticatedRequest } from "../types/index.js";
import { TaskService } from "../services/taskService.js";
import {
  createTaskSchema, updateTaskSchema, stepToggleSchema, submitTaskSchema, reviewTaskSchema, cancelTaskSchema,
  listTaskSchema, categorySchema, updateSeriesSchema, seriesStateSchema, lateReasonSchema,
} from "../validations/taskValidation.js";
import { isImage } from "../services/taskService.js";
import { sendSuccess, sendError, buildPagination } from "../utils/response.js";
import { putObject, attachmentKey } from "../services/uploadService.js";
import { extFromMime, attachmentType } from "../middleware/upload.js";
import { getOrgId } from "../utils/orgContext.js";
import { hasPermission } from "../middleware/permissions.js";
import { listSeries, getSeries, updateSeries, setSeriesState } from "../services/taskSeriesService.js";
import { headReach, type TaskViewer } from "../services/taskService.js";

const service = new TaskService();
type Handler = (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;
const can = (req: AuthenticatedRequest, action: "view" | "create" | "edit" | "approve") => hasPermission(req.user?.role, "tasks", action);
const viewerOf = (req: AuthenticatedRequest): TaskViewer => ({
  userId: req.user!.userId, canView: can(req, "view"), canApprove: can(req, "approve"), canEdit: can(req, "edit"),
});
const bad = (res: Response, error: { flatten: () => { fieldErrors: unknown } }) =>
  sendError(res, "Validation failed", 400, error.flatten().fieldErrors as never);

export const listTasks: Handler = async (req, res, next) => {
  try {
    const parsed = listTaskSchema.safeParse(req.query);
    if (!parsed.success) { bad(res, parsed.error); return; }
    // Your own tasks, and the ones you gave out, need nothing; the approval queue needs tasks:approve;
    // everything else needs tasks:view (2026-12-09: an approver couldn't open the tasks they gave someone).
    // A department head sees their own team's tasks, and their team's approval queue, without either (2026-12-17).
    const scope = parsed.data.scope;
    let onlyAssignees: string[] | undefined;
    const headsOnly = scope === "team"
      || (scope === "waiting" && !can(req, "approve") && !can(req, "view"))
      || (scope === "all" && !can(req, "view"));
    if (headsOnly) {
      const reach = await headReach(req.user!.userId);
      if (!reach.departments.length) {
        sendError(res, scope === "team" ? "You don't head a department" : "You don't have access to everyone's tasks", 403);
        return;
      }
      onlyAssignees = reach.employees;
    }
    const out = await service.list({ ...parsed.data, scope: scope === "team" ? "all" : scope }, req.user!.userId, onlyAssignees);
    sendSuccess(res, "Tasks", out.records, 200, buildPagination(out.total, out.page, out.limit));
  } catch (e) { next(e); }
};

/** Who a department head can give a task to (2026-12-17). Empty for anyone who heads nothing. */
export const assignableForTasks: Handler = async (req, res, next) => {
  try { sendSuccess(res, "Who you can give tasks to", await service.assignable(req.user!.userId)); } catch (e) { next(e); }
};

/** "Working on it": the assignee starts the task, and the clock with it (2026-12-17). */
export const startTask: Handler = async (req, res, next) => {
  try { sendSuccess(res, "Started", await service.start(req.params.id, req.user!.userId)); } catch (e) { next(e); }
};

export const taskSummary: Handler = async (_req, res, next) => {
  try { sendSuccess(res, "Task summary", await service.summary()); } catch (e) { next(e); }
};

export const myTaskSummary: Handler = async (req, res, next) => {
  try { sendSuccess(res, "Your tasks", await service.mySummary(req.user!.userId)); } catch (e) { next(e); }
};

export const getTask: Handler = async (req, res, next) => {
  try { sendSuccess(res, "Task", await service.get(req.params.id, viewerOf(req))); }
  catch (e) { next(e); }
};

/** Assign — JSON, or multipart with the task as JSON in `data` and HR's attachments under `files` (2026-11-26). */
export const createTask: Handler = async (req, res, next) => {
  try {
    let body: unknown = req.body;
    if (typeof req.body?.data === "string") {
      try { body = JSON.parse(req.body.data); } catch { sendError(res, "The task details couldn't be read", 400); return; }
    }
    const parsed = createTaskSchema.safeParse(body);
    if (!parsed.success) { bad(res, parsed.error); return; }
    // Stored once; every person's copy points at the same files.
    const attachments: Array<{ key: string; name: string }> = [];
    for (const [i, f] of ((req.files ?? []) as Express.Multer.File[]).entries()) {
      const { ext, mime } = attachmentType(f);
      const key = attachmentKey(getOrgId(), req.user!.userId, "task-files", ext, Date.now() + i);
      await putObject(key, f.buffer, mime);
      attachments.push({ key, name: f.originalname });
    }
    // Past the route's gate without tasks:create means a department head: their own departments only.
    const out = await service.create(parsed.data, req.user!.userId, attachments, !can(req, "create"));
    sendSuccess(res, out.created === 1 ? "Task assigned" : `Task assigned to ${out.created} people`, out, 201);
  } catch (e) { next(e); }
};

export const updateTask: Handler = async (req, res, next) => {
  try {
    const parsed = updateTaskSchema.safeParse(req.body);
    if (!parsed.success) { bad(res, parsed.error); return; }
    if (!(await service.mayManage(req.params.id, viewerOf(req)))) { sendError(res, "Only HR, or the head who gave it, can change this task", 403); return; }
    sendSuccess(res, "Task updated", await service.update(req.params.id, parsed.data, req.user!.userId));
  } catch (e) { next(e); }
};

export const cancelTask: Handler = async (req, res, next) => {
  try {
    const parsed = cancelTaskSchema.safeParse(req.body ?? {});
    if (!parsed.success) { bad(res, parsed.error); return; }
    if (!(await service.mayManage(req.params.id, viewerOf(req)))) { sendError(res, "Only HR, or the head who gave it, can cancel this task", 403); return; }
    sendSuccess(res, "Task cancelled", await service.cancel(req.params.id, parsed.data.note, req.user!.userId));
  } catch (e) { next(e); }
};

export const toggleTaskStep: Handler = async (req, res, next) => {
  try {
    const parsed = stepToggleSchema.safeParse(req.body);
    if (!parsed.success) { bad(res, parsed.error); return; }
    sendSuccess(res, "Step updated", await service.toggleStep(req.params.id, req.params.stepId, parsed.data.done, req.user!.userId));
  } catch (e) { next(e); }
};

/** Mark done — JSON, or multipart with documents (`files`, up to 10; `file`, one, as before) and a `note` field. */
export const submitTask: Handler = async (req, res, next) => {
  try {
    const parsed = submitTaskSchema.safeParse(req.body ?? {});
    if (!parsed.success) { bad(res, parsed.error); return; }
    const sent = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
    const uploads = [...(sent.file ?? []), ...(sent.files ?? [])];
    // Checked before anything is stored, so a submission without a screenshot leaves no files behind.
    if (!uploads.some((f) => isImage({ mime: f.mimetype }))) { sendError(res, "Attach a screenshot as proof that it's done", 400); return; }
    const files: Array<{ key: string; name: string; mime: string }> = [];
    for (const [i, f] of uploads.entries()) {
      const key = attachmentKey(getOrgId(), req.user!.userId, "task-proof", extFromMime(f.mimetype), Date.now() + i);
      await putObject(key, f.buffer, f.mimetype);
      files.push({ key, name: f.originalname, mime: f.mimetype });
    }
    const task = await service.submit(req.params.id, { note: parsed.data.note, lateReason: parsed.data.lateReason, files }, req.user!.userId);
    sendSuccess(res, task.status === "done" ? "Task done" : "Sent for approval", task);
  } catch (e) { next(e); }
};

/** Why an overdue task is late — the assignee, once it's past its due time (2026-12-17). */
export const explainLateTask: Handler = async (req, res, next) => {
  try {
    const parsed = lateReasonSchema.safeParse(req.body ?? {});
    if (!parsed.success) { bad(res, parsed.error); return; }
    sendSuccess(res, "Reason saved", await service.explainLate(req.params.id, parsed.data.reason, req.user!.userId));
  } catch (e) { next(e); }
};

export const reviewTask: Handler = async (req, res, next) => {
  try {
    const parsed = reviewTaskSchema.safeParse(req.body);
    if (!parsed.success) { bad(res, parsed.error); return; }
    if (!(await service.mayReview(req.params.id, viewerOf(req)))) { sendError(res, "Only HR, or the head of their department, can decide this task", 403); return; }
    const task = await service.review(req.params.id, parsed.data.decision, parsed.data.note, req.user!.userId);
    sendSuccess(res, parsed.data.decision === "approve" ? "Task approved" : "Task sent back", task);
  } catch (e) { next(e); }
};

export const listTaskCategories: Handler = async (req, res, next) => {
  try { sendSuccess(res, "Task categories", await service.categories(req.query.all === "true" && can(req, "edit"))); } catch (e) { next(e); }
};

export const createTaskCategory: Handler = async (req, res, next) => {
  try {
    const parsed = categorySchema.safeParse(req.body);
    if (!parsed.success) { bad(res, parsed.error); return; }
    sendSuccess(res, "Category added", await service.createCategory(parsed.data), 201);
  } catch (e) { next(e); }
};

export const updateTaskCategory: Handler = async (req, res, next) => {
  try {
    const parsed = categorySchema.partial().safeParse(req.body);
    if (!parsed.success) { bad(res, parsed.error); return; }
    sendSuccess(res, "Category updated", await service.updateCategory(req.params.id, parsed.data));
  } catch (e) { next(e); }
};

// ── Repeating tasks (Part 2) ─────────────────────────────────────────────────

export const listTaskSeries: Handler = async (req, res, next) => {
  try {
    const state = typeof req.query.state === "string" && ["active", "paused", "ended"].includes(req.query.state) ? req.query.state : undefined;
    sendSuccess(res, "Repeating tasks", await listSeries(state));
  } catch (e) { next(e); }
};

export const getTaskSeries: Handler = async (req, res, next) => {
  try { sendSuccess(res, "Repeating task", await getSeries(req.params.id)); } catch (e) { next(e); }
};

export const updateTaskSeries: Handler = async (req, res, next) => {
  try {
    const parsed = updateSeriesSchema.safeParse(req.body);
    if (!parsed.success) { bad(res, parsed.error); return; }
    sendSuccess(res, "Repeating task updated", await updateSeries(req.params.id, parsed.data, req.user!.userId));
  } catch (e) { next(e); }
};

export const setTaskSeriesState: Handler = async (req, res, next) => {
  try {
    const parsed = seriesStateSchema.safeParse(req.body);
    if (!parsed.success) { bad(res, parsed.error); return; }
    const words = { active: "Resumed", paused: "Paused", ended: "Stopped" } as const;
    sendSuccess(res, words[parsed.data.state], await setSeriesState(req.params.id, parsed.data.state, req.user!.userId));
  } catch (e) { next(e); }
};
