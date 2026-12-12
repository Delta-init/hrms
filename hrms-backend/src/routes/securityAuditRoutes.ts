import { Router } from "express";
import { authenticate } from "../middleware/auth.js";
import { checkPermission } from "../middleware/permissions.js";
import * as c from "../controllers/securityAuditController.js";
import { uploadTaskFiles } from "../middleware/upload.js";

/** Monthly security audits (2026-12-12): view sees, edit audits, create plans a month, delete drops a plan. */
const router = Router();
router.use(authenticate);
const can = (a: "view" | "create" | "edit" | "delete") => checkPermission("securityAudits", a);
router.get("/rounds", can("view"), c.listRounds);
router.get("/rounds/:id", can("view"), c.getRound);
router.post("/rounds", can("create"), c.planRound);
router.delete("/rounds/:id", can("delete"), c.deleteRound);
router.get("/rounds/:id/compare", can("view"), c.compareRound);
// Documents: the month's report and each audit's (2026-12-12). ?key= names the file to take off.
router.post("/rounds/:id/files", can("edit"), uploadTaskFiles, c.addRoundFiles);
router.delete("/rounds/:id/files", can("edit"), c.removeRoundFile);
router.post("/audits/:id/files", can("edit"), uploadTaskFiles, c.addAuditFiles);
router.delete("/audits/:id/files", can("edit"), c.removeAuditFile);
router.get("/machines", can("view"), c.getMachines);
router.get("/people", can("create"), c.getPeople);
router.get("/issues", can("view"), c.openIssues);
router.get("/asset/:assetId", checkPermission("assets", "view"), c.assetAudits);
router.patch("/audits/:id/record", can("edit"), c.recordAudit);
router.patch("/audits/:id/miss", can("edit"), c.missAudit);
router.patch("/audits/:id/move", can("edit"), c.moveAudit);
router.patch("/audits/:id/issues/:key/fix", can("edit"), c.fixIssue);
export default router;
