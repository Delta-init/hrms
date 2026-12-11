import { Router } from "express";
import { authenticate } from "../middleware/auth.js";
import { checkPermission } from "../middleware/permissions.js";
import { listEmails, getEmail, listActivity, activityAreas, listViewAs } from "../controllers/logController.js";

/** The Logs page (2026-12-10): logs:view. */
const router = Router();
router.use(authenticate, checkPermission("logs", "view"));
router.get("/emails", listEmails);
router.get("/emails/:id", getEmail);
router.get("/activity", listActivity);
router.get("/activity/areas", activityAreas);
router.get("/view-as", listViewAs);
export default router;
