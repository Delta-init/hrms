import { Router } from "express";
import {
  createOrganization, getOrganizations, getAllOrganizations,
  getOrganizationById, updateOrganization, deleteOrganization,
} from "../controllers/organizationController.js";
import { authenticate } from "../middleware/auth.js";
import { checkPermission, hasPermission } from "../middleware/permissions.js";
import type { AuthenticatedRequest } from "../types/index.js";
import { sendError } from "../utils/response.js";

// Only the Super Admin holds the "organizations" permission, so these are
// effectively Super-Admin-only (Super Admin bypasses the permission check).
const router = Router();
router.use(authenticate);

router.get("/", checkPermission("organizations", "view"), getOrganizations);
// The switcher's list: the Super Admin, or a role that may switch organisation (2026-12-09).
router.get("/all", (req, res, next) => {
  const role = (req as AuthenticatedRequest).user?.role;
  if (hasPermission(role, "organizations", "view") || hasPermission(role, "orgSwitch", "view")) { next(); return; }
  sendError(res, "You don't have access to organizations", 403);
}, getAllOrganizations);
router.post("/", checkPermission("organizations", "create"), createOrganization);
router.get("/:id", checkPermission("organizations", "view"), getOrganizationById);
router.put("/:id", checkPermission("organizations", "edit"), updateOrganization);
router.delete("/:id", checkPermission("organizations", "delete"), deleteOrganization);

export default router;
