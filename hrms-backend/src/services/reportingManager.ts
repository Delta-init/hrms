import { Employee } from "../models/Employee.js";
import { orgFilter, getOrgId } from "../utils/orgContext.js";

/**
 * A login from another organisation whose role may switch organisations (not Super Admin) — someone who can be a
 * department head or reporting manager here though they are not on this org's staff (2026-12-15). Null otherwise.
 */
export async function otherOrgSwitcher(userId: unknown) {
  const here = getOrgId();
  if (!here || !userId) return null;
  const { User } = await import("../models/User.js");
  const { Role } = await import("../models/Role.js");
  const u = await User.findOne({ _id: userId, status: "active", organization: { $nin: [here, null] } })
    .select("name email role").lean<{ _id: unknown; name?: string; email?: string; role?: unknown } | null>();
  if (!u?.role) return null;
  const ok = await Role.exists({ _id: u.role, "permissions.orgSwitch.view": true, roleName: { $ne: "Super Admin" } });
  return ok ? u : null;
}

/**
 * The login account of somebody's reporting manager.
 *
 * Two indirections make this less trivial than it reads. A regularization
 * belongs to a *user*, while the reporting line is recorded on the *employee*;
 * and `reportingTo` may point at either an Employee or a User, which is what
 * `reportingToKind` is for. Both ends are resolved back to a user id, because
 * that is what approving and emailing need.
 *
 * Returns null rather than guessing when the chain cannot be followed — an
 * employee with no manager, a manager with no login, or a user with no employee
 * record at all. The caller decides what to do about that; inventing an
 * approver would be worse than admitting there isn't one.
 */
export async function reportingManagerUserId(userId: unknown): Promise<string | null> {
  const employee = await Employee.findOne({ ...orgFilter(), user: userId })
    .select("reportingTo reportingToKind").lean();
  if (!employee?.reportingTo) return null;

  if (employee.reportingToKind === "User") return String(employee.reportingTo);

  const manager = await Employee.findOne({ ...orgFilter(), _id: employee.reportingTo })
    .select("user").lean();
  return manager?.user ? String(manager.user) : null;
}

/** Name and email of a manager, for the escalation notice. */
export async function managerContact(userId: string) {
  const { User } = await import("../models/User.js");
  const here = await User.findOne({ ...orgFilter(), _id: userId })
    .select("name email").lean<{ _id: unknown; name?: string; email?: string } | null>();
  // A manager from another organisation (2026-12-15) is still told.
  return here ?? otherOrgSwitcher(userId);
}
