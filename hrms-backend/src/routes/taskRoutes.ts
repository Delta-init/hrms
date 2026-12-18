import { Router } from "express";
import {
  listTasks, taskSummary, myTaskSummary, getTask, createTask, updateTask, cancelTask, toggleTaskStep, submitTask,
  reviewTask, listTaskCategories, createTaskCategory, updateTaskCategory,
  listTaskSeries, getTaskSeries, updateTaskSeries, setTaskSeriesState, assignableForTasks, startTask, explainLateTask,
} from "../controllers/taskController.js";
import { authenticate } from "../middleware/auth.js";
import { checkPermission, checkPermissionOrDepartmentHead } from "../middleware/permissions.js";
import { uploadTaskFiles, uploadTaskAttachments } from "../middleware/upload.js";
import {
  listDayPlans, getDayPlan, createDayPlan, updateDayPlan, dayOfPlan, myDays, tickDayItem, tickDayStep, addDayItem,
  reorderDay, setDayItemLength, removeDayItem, dayRoundDone,
  requireHrDepartment, dayPlanAccess, hrAddDayItem, hrReorderDay, hrSetDayItemLength, hrRemoveDayItem,
} from "../controllers/dayPlanController.js";

/*
 * Tasks (2026-11-25). Your own tasks — listing, ticking steps, marking done — need no permission: the service only
 * lets the assignee touch them. Everything else is the `tasks` module — or, for a department head, their own team
 * (2026-12-17): the gates below let a head through, and the controller and service keep them to their departments.
 */
const router = Router();
router.use(authenticate);

// Before "/:id".
router.get("/summary", checkPermission("tasks", "view"), taskSummary);
router.get("/mine/summary", myTaskSummary);
router.get("/categories", listTaskCategories);
router.post("/categories", checkPermission("tasks", "create"), createTaskCategory);
router.put("/categories/:id", checkPermission("tasks", "edit"), updateTaskCategory);
// Repeating tasks (Part 2).
router.get("/series", checkPermission("tasks", "view"), listTaskSeries);
router.get("/series/:id", checkPermission("tasks", "view"), getTaskSeries);
router.put("/series/:id", checkPermission("tasks", "edit"), updateTaskSeries);
router.patch("/series/:id/state", checkPermission("tasks", "edit"), setTaskSeriesState);

// Day plans (2026-11-26): HR's routines, and each person's own day.
// The HR department's — not a permission (the user, 2026-11-26: "HR department only").
router.get("/day-plans/access", dayPlanAccess);
router.get("/day-plans", requireHrDepartment, listDayPlans);
router.post("/day-plans", requireHrDepartment, createDayPlan);
router.get("/day-plans/:id", requireHrDepartment, getDayPlan);
router.put("/day-plans/:id", requireHrDepartment, updateDayPlan);
router.get("/day-plans/:id/day", requireHrDepartment, dayOfPlan);
// HR changing someone's today: add, move, resize, remove — not tick.
router.post("/day-plans/day/:dayId/items", requireHrDepartment, hrAddDayItem);
router.put("/day-plans/day/:dayId/order", requireHrDepartment, hrReorderDay);
router.patch("/day-plans/day/:dayId/items/:itemId/length", requireHrDepartment, hrSetDayItemLength);
router.delete("/day-plans/day/:dayId/items/:itemId", requireHrDepartment, hrRemoveDayItem);
router.get("/my-day", myDays);
router.patch("/my-day/:dayId/items/:itemId", tickDayItem);
router.patch("/my-day/:dayId/items/:itemId/steps/:stepId", tickDayStep);
router.patch("/my-day/:dayId/items/:itemId/length", setDayItemLength);
router.delete("/my-day/:dayId/items/:itemId", removeDayItem);
router.post("/my-day/:dayId/items", addDayItem);
router.put("/my-day/:dayId/order", reorderDay);
router.post("/my-day/:dayId/rounds", dayRoundDone);

router.get("/assignable", assignableForTasks);
router.get("/", listTasks);
// No requester to check before the body is read: the service refuses anybody outside the head's departments.
router.post("/", checkPermissionOrDepartmentHead("tasks", "create"), uploadTaskAttachments, createTask);
router.get("/:id", getTask);
// HR's permission, or the head who gave it — decided per task in the controller.
router.put("/:id", updateTask);
router.patch("/:id/cancel", cancelTask);
router.post("/:id/start", startTask);
router.patch("/:id/steps/:stepId", toggleTaskStep);
router.post("/:id/submit", uploadTaskFiles, submitTask);
// The assignee's own task, like submit: the service lets only them, and only once it's overdue.
router.post("/:id/late-reason", explainLateTask);
// tasks:approve, or heading the assignee's department — decided per task in the controller.
router.patch("/:id/review", reviewTask);

export default router;
