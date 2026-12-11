import bcrypt from "bcryptjs";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { sendMail } from "../utils/mailer.js";
import { env } from "../config/env.js";
import { User } from "../models/User.js";
import { Employee } from "../models/Employee.js";
import { AuditLog } from "../models/AuditLog.js";
import { ConsumedTicket } from "../models/ConsumedTicket.js";
import { signAccessToken, signRefreshToken, verifyRefreshToken, signTicket, verifyTicket } from "../utils/jwt.js";
import type { ImpersonationTicket } from "../utils/jwt.js";
import type { LoginInput, ChangePasswordInput, SetPasswordInput, CompleteProfileInput, ResetPasswordInput } from "../validations/authValidation.js";
import type { IUser, IRole } from "../types/index.js";
import { scoped } from "../utils/orgContext.js";
import { missingRequiredDocs } from "../config/documentRequirements.js";
import { publicUrl } from "./uploadService.js";
import { departmentsHeadedBy } from "./departmentHeadService.js";
import { isMobileUserAgent } from "../utils/userAgent.js";

/**
 * A valid bcrypt hash (of a random string) compared against when no user
 * matches, so an unknown email costs the same time as a wrong password and
 * can't be distinguished by response latency.
 */
const DUMMY_HASH = "$2a$12$vvxe7fcKuugHyGlVDs9h5u71eN2FnKco8UCqdd6BpcubJhQy0MPY2";

/**
 * A login-response user, with the one extra flag the "My Team" attendance tab
 * needs to decide whether it applies — cheap, and false for almost everybody.
 */
async function withHeadFlag(user: { _id: unknown; toJSON: () => unknown }): Promise<Omit<IUser, "password"> & { isDepartmentHead: boolean }> {
  const isDepartmentHead = (await departmentsHeadedBy(String(user._id))).length > 0;
  return { ...(user.toJSON() as Omit<IUser, "password">), isDepartmentHead };
}

/**
 * Refuses a mobile sign-in for a remote employee whose department has opted
 * into it. Queried directly by organization rather than through the usual
 * `scoped()` helper — nothing has authenticated yet at this point in login,
 * so there is no org context for it to read.
 */
async function assertNotRestrictedMobile(user: { _id: unknown; organization?: unknown }, userAgent?: string): Promise<void> {
  if (!isMobileUserAgent(userAgent)) return;
  const employee = await Employee.findOne({ user: user._id, organization: user.organization })
    .select("workMode department mobileLoginAllowed")
    .populate("department", "webOnlyForRemote")
    .lean<{ workMode?: "office" | "wfh"; department?: { webOnlyForRemote?: boolean } | null; mobileLoginAllowed?: boolean } | null>();
  if (employee?.mobileLoginAllowed) return;
  if (employee?.workMode === "wfh" && employee.department?.webOnlyForRemote) {
    throw Object.assign(
      new Error("This account can only sign in from a computer, not a phone or tablet"),
      { statusCode: 403, code: "MOBILE_LOGIN_BLOCKED" }
    );
  }
}

/** How long a forgot-password link works (2026-12-10). */
const RESET_MINUTES = 30;

export class AuthService {
  async login(input: LoginInput, userAgent?: string) {
    const user = await User.findOne({ email: input.email.toLowerCase() })
      .select("+password")
      .populate("role")
      .populate("organization", "name code logo settings.currency settings.timeZone");

    if (!user) {
      // Burn an equivalent bcrypt round before failing — see DUMMY_HASH.
      await bcrypt.compare(input.password, DUMMY_HASH);
      throw Object.assign(new Error("Invalid email or password"), { statusCode: 401 });
    }

    const isPasswordValid = await user.comparePassword(input.password);
    if (!isPasswordValid) {
      throw Object.assign(new Error("Invalid email or password"), { statusCode: 401 });
    }

    // Checked only after the password is proven — otherwise the distinct 403
    // tells an unauthenticated caller that the address is a real account.
    if (user.status === "inactive") {
      throw Object.assign(new Error("Your account has been deactivated"), { statusCode: 403 });
    }

    // Invited users who haven't set a password yet must go through set-password.
    if (user.mustResetPassword) {
      throw Object.assign(
        new Error("You must set a new password before signing in"),
        { statusCode: 403, code: "MUST_RESET_PASSWORD" }
      );
    }

    await assertNotRestrictedMobile(user, userAgent);

    const payload = {
      userId: user._id.toString(),
      email: user.email,
      roleId: (user.role as { _id: { toString(): string } })._id.toString(),
      tokenVersion: user.tokenVersion ?? 0,
    };

    const accessToken = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);

    const userObj = await withHeadFlag(user);

    return { accessToken, refreshToken, user: userObj };
  }

  /**
   * Sign in somebody the Root portal has already identified.
   *
   * The portal minted a single-use token, the controller spent it, and what
   * arrives here is an email it vouches for. Everything a password login does
   * afterwards still applies — a deactivated account is refused, an invited one
   * still has to set a password — because those rules are about the account,
   * not about how somebody proved who they were.
   *
   * No account here means no session. This server trusts whatever the portal
   * says, so creating one on demand would turn a spoofed portal into an instant
   * employee record.
   */
  async ssoLogin(email: string, userAgent?: string) {
    const user = await User.findOne({ email: email.toLowerCase() })
      .populate("role")
      .populate("organization", "name code logo settings.currency settings.timeZone");

    if (!user) {
      throw Object.assign(
        new Error(
          `There is no HRMS account for ${email}. It has to be created here before the portal can sign anybody in with it.`,
        ),
        { statusCode: 401 },
      );
    }
    if (user.status === "inactive") {
      throw Object.assign(new Error("Your account has been deactivated"), { statusCode: 403 });
    }
    if (user.mustResetPassword) {
      throw Object.assign(
        new Error("You must set a password on this account before signing in"),
        { statusCode: 403, code: "MUST_RESET_PASSWORD" },
      );
    }

    /*
     * The same gate a password login applies. A restriction that says somebody
     * may only sign in from a computer is about the account and the device, not
     * about which door they came through — and a door that skips it is a way
     * round it.
     */
    await assertNotRestrictedMobile(user, userAgent);

    const payload = {
      userId: user._id.toString(),
      email: user.email,
      roleId: (user.role as { _id: { toString(): string } })._id.toString(),
      tokenVersion: user.tokenVersion ?? 0,
    };

    return {
      accessToken: signAccessToken(payload),
      refreshToken: signRefreshToken(payload),
      // Carries the department-head flag, as a password login does: a session
      // that lacks it is one where somebody silently stops being a head.
      user: await withHeadFlag(user),
    };
  }

  async refreshToken(token: string) {
    const decoded = verifyRefreshToken(token);
    const user = await User.findById(decoded.userId).select("status role tokenVersion");

    if (!user || user.status === "inactive") {
      throw Object.assign(new Error("Invalid refresh token"), { statusCode: 401 });
    }
    // A bumped tokenVersion (logout, password change, admin revoke) retires
    // every token issued before it, including this refresh token.
    if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      throw Object.assign(new Error("Invalid refresh token"), { statusCode: 401 });
    }

    const payload = {
      userId: decoded.userId,
      email: decoded.email,
      // Re-read from the user rather than copying the old claim, so a role
      // reassignment takes effect on the next refresh instead of persisting
      // for the refresh token's full lifetime.
      roleId: String(user.role),
      tokenVersion: user.tokenVersion ?? 0,
    };

    const accessToken = signAccessToken(payload);
    const newRefreshToken = signRefreshToken(payload);

    return { accessToken, refreshToken: newRefreshToken };
  }

  /** Invalidate every outstanding token for this user. */
  async logout(userId: string) {
    await User.findByIdAndUpdate(userId, { $inc: { tokenVersion: 1 } });
    return { message: "Signed out successfully" };
  }

  async getProfile(userId: string) {
    const user = await User.findById(userId).populate("role").populate("organization", "name code logo settings.currency settings.timeZone");
    if (!user) {
      throw Object.assign(new Error("User not found"), { statusCode: 404 });
    }
    return withHeadFlag(user);
  }

  /** The welcome guide video has been seen (or skipped) — it won't open by itself again. */
  async markGuideSeen(userId: string) {
    await User.updateOne({ _id: userId, guideSeenAt: null }, { $set: { guideSeenAt: new Date() } });
    const user = await User.findById(userId).select("guideSeenAt").lean<{ guideSeenAt?: Date | null } | null>();
    return { guideSeenAt: user?.guideSeenAt ?? null };
  }

  async changePassword(userId: string, input: ChangePasswordInput) {
    const user = await User.findById(userId).select("+password");
    if (!user) {
      throw Object.assign(new Error("User not found"), { statusCode: 404 });
    }

    const isValid = await user.comparePassword(input.currentPassword);
    if (!isValid) {
      throw Object.assign(new Error("Current password is incorrect"), { statusCode: 400 });
    }

    user.password = input.newPassword;
    // Retire sessions issued against the old password; the caller gets a fresh
    // pair back so changing your own password doesn't sign you out.
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();

    const payload = {
      userId: user._id.toString(),
      email: user.email,
      roleId: String(user.role),
      tokenVersion: user.tokenVersion,
    };
    return {
      message: "Password changed successfully",
      accessToken: signAccessToken(payload),
      refreshToken: signRefreshToken(payload),
    };
  }

  /**
   * First-password / invite-accept flow. An invited user sets their real
   * password using the temporary one the admin issued.
   */
  /**
   * Forgot password (2026-12-10). Emails a link that works once, for 30 minutes. Answers the same whether or not
   * the email has an account, so nobody can probe for accounts; a deactivated account is sent nothing.
   */
  async forgotPassword(email: string) {
    const user = await User.findOne({ email: email.toLowerCase().trim() }).select("name email status organization");
    if (!user || user.status === "inactive") return;
    const token = randomBytes(32).toString("hex");
    user.resetTokenHash = createHash("sha256").update(token).digest("hex");
    user.resetTokenExpires = new Date(Date.now() + RESET_MINUTES * 60_000);
    await user.save();
    const url = `${env.CLIENT_URL}/reset-password?email=${encodeURIComponent(user.email)}&token=${token}`;
    const name = String(user.name || "there").replace(/[&<>"']/g, "");
    const sent = await sendMail({
      to: user.email,
      organization: user.organization ? String(user.organization) : null,
      subject: "Reset your Delta HRMS password",
      private: true,
      html: `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:520px;margin:auto;color:#222">` +
        `<h2 style="color:#4f46e5;margin:0 0 8px">Reset your password</h2>` +
        `<p>Hi ${name}, someone asked to reset the password for your Delta HRMS account.</p>` +
        `<p><a href="${url}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Choose a new password</a></p>` +
        `<p style="color:#666;font-size:13px">The link works once and expires in ${RESET_MINUTES} minutes. If it wasn't you, ignore this email — your password stays as it is.</p></div>`,
      text: `Hi ${name},\n\nReset your Delta HRMS password here (works once, expires in ${RESET_MINUTES} minutes):\n${url}\n\nIf it wasn't you, ignore this email.\n`,
    });
    if (!sent) console.warn(`🔑 password reset email not sent for user ${String(user._id)}`);
  }

  /** Set a new password with a reset link. Signs them out everywhere; an invited account is activated. */
  async resetPassword(input: ResetPasswordInput) {
    const user = await User.findOne({ email: input.email.toLowerCase().trim() }).select("+password +resetTokenHash +resetTokenExpires status");
    const bad = () => Object.assign(new Error("This reset link is invalid or has expired — ask for a new one"), { statusCode: 400 });
    if (!user || user.status === "inactive" || !user.resetTokenHash || !user.resetTokenExpires) throw bad();
    const given = Buffer.from(createHash("sha256").update(input.token).digest("hex"));
    const stored = Buffer.from(user.resetTokenHash);
    if (given.length !== stored.length || !timingSafeEqual(given, stored)) throw bad();
    if (user.resetTokenExpires.getTime() < Date.now()) throw bad();
    user.password = input.newPassword;
    user.mustResetPassword = false;
    if (user.status === "invited") user.status = "active";
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    user.resetTokenHash = null;
    user.resetTokenExpires = null;
    await user.save();
    return { email: user.email };
  }

  async setPassword(input: SetPasswordInput, userAgent?: string) {
    const user = await User.findOne({ email: input.email.toLowerCase() })
      .select("+password")
      .populate("role")
      .populate("organization", "name code logo settings.currency settings.timeZone settings.requireAgreements");

    if (!user) {
      throw Object.assign(new Error("Invalid email or temporary password"), { statusCode: 401 });
    }

    const isValid = await user.comparePassword(input.temporaryPassword);
    if (!isValid) {
      throw Object.assign(new Error("Invalid email or temporary password"), { statusCode: 401 });
    }

    /**
     * The one moment "invited" is true. Read before the status line below
     * overwrites it, and turned into a permanent stamp rather than trusted to
     * still be readable later — by the next request `status` already says
     * "active", indistinguishable from someone who joined years ago.
     */
    const activatingFromInvite = user.status === "invited";
    const org = user.organization as unknown as { settings?: { requireAgreements?: boolean } } | undefined;
    if (activatingFromInvite && org?.settings?.requireAgreements) {
      user.agreementsRequired = true;
    }

    await assertNotRestrictedMobile(user, userAgent);

    user.password = input.newPassword;
    user.mustResetPassword = false;
    if (user.status === "invited") user.status = "active";
    // Setting a password retires anything issued against the temporary one.
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();

    const payload = {
      userId: user._id.toString(),
      email: user.email,
      roleId: (user.role as { _id: { toString(): string } })._id.toString(),
      tokenVersion: user.tokenVersion,
    };

    const accessToken = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);
    const userObj = await withHeadFlag(user);

    return { accessToken, refreshToken, user: userObj };
  }

  // ── Onboarding ───────────────────────────────────────────────────────────
  /**
   * The caller's linked employee (to prefill the onboarding form). If they have
   * no employee to onboard, mark them complete so the gate stops prompting.
   */
  async getMyProfile(userId: string) {
    const employee = await Employee.findOne(scoped({ user: userId }))
      .populate("department", "name code")
      .populate("reportingTo", "name employeeCode");
    if (!employee) {
      await User.findByIdAndUpdate(userId, { profileCompleted: true });
      return { employee: null, profileCompleted: true, photoUrl: "" };
    }
    const user = await User.findById(userId).select("profileCompleted");
    return {
      employee,
      profileCompleted: !!user?.profileCompleted,
      photoUrl: employee.photo ? publicUrl(employee.photo) : "",
    };
  }

  /** Save the mandatory onboarding details onto the caller's own employee. */
  async completeProfile(userId: string, input: CompleteProfileInput) {
    const employee = await Employee.findOne(scoped({ user: userId }));
    if (!employee) {
      throw Object.assign(
        new Error("No employee is linked to your account. Please contact your administrator."),
        { statusCode: 400 }
      );
    }
    // Enforce location-driven document collection: onboarding cannot complete
    // until every required document for the employee's work location is present.
    if (employee.location) {
      const missing = missingRequiredDocs(
        employee.location,
        employee.documents ?? []
      );
      if (missing.length) {
        throw Object.assign(
          new Error(`Please upload required documents: ${missing.join(", ")}.`),
          { statusCode: 400 }
        );
      }
    }

    const rest = { ...input };
    // An empty optional field arrives as "" (the form has nowhere else to put
    // "not answered"), which would otherwise sit in the record as a blank
    // string forever rather than genuinely absent.
    for (const key of [
      "personalEmail", "alternatePhone", "placeOfBirth", "fatherOrSpouseName", "religion", "aadhaarNumber", "panNumber",
    ] as const) {
      if (rest[key] === "") rest[key] = undefined;
    }
    Object.assign(employee, rest);
    await employee.save();

    const user = await User.findByIdAndUpdate(
      userId,
      { profileCompleted: true },
      { new: true }
    ).populate("role");
    return user!.toJSON() as unknown as Omit<IUser, "password">;
  }

  // ── Impersonation ──────────────────────────────────────────────────────────
  private tokensFor(user: IUser) {
    const roleId = (user.role as { _id?: { toString(): string } })?._id?.toString() ?? String(user.role);
    const payload = { userId: user._id.toString(), email: user.email, roleId, tokenVersion: user.tokenVersion ?? 0 };
    return { accessToken: signAccessToken(payload), refreshToken: signRefreshToken(payload) };
  }

  /** Admin requests a short-lived ticket to impersonate a target user. */
  async startImpersonation(impersonatorId: string, targetId: string) {
    if (impersonatorId === targetId) {
      throw Object.assign(new Error("You cannot impersonate yourself"), { statusCode: 400 });
    }
    const [admin, target] = await Promise.all([
      User.findById(impersonatorId).select("name"),
      // Scope to the caller's org so an admin can't impersonate another tenant's user.
      User.findOne(scoped({ _id: targetId })).populate("role"),
    ]);
    if (!target) throw Object.assign(new Error("User not found"), { statusCode: 404 });
    if (target.status === "inactive") {
      throw Object.assign(new Error("Cannot impersonate a deactivated user"), { statusCode: 400 });
    }
    if ((target.role as IRole)?.isSystemRole) {
      throw Object.assign(new Error("You cannot impersonate an administrator"), { statusCode: 403 });
    }
    const ticket = signTicket(
      { kind: "impersonate", targetUserId: targetId, impersonatorId, impersonatorName: admin?.name ?? "Admin" },
      "60s"
    );
    return { ticket, target: { id: targetId, name: target.name } };
  }

  /**
   * Record a ticket's jti so it can only be redeemed once. The unique index
   * turns a concurrent or replayed second redemption into a duplicate-key
   * error, which we surface as a plain 401.
   */
  private async consumeTicket(decoded: ImpersonationTicket) {
    if (!decoded.jti) {
      throw Object.assign(new Error("Invalid or expired ticket"), { statusCode: 401 });
    }
    try {
      await ConsumedTicket.create({
        jti: decoded.jti,
        expiresAt: decoded.exp ? new Date(decoded.exp * 1000) : new Date(Date.now() + 4 * 60 * 60 * 1000),
      });
    } catch {
      throw Object.assign(new Error("This ticket has already been used"), { statusCode: 401 });
    }
  }

  /** Exchange a ticket for a session (used by the NextAuth impersonate provider). */
  async exchange(ticket: string) {
    let decoded;
    try {
      decoded = verifyTicket(ticket);
    } catch {
      throw Object.assign(new Error("Invalid or expired ticket"), { statusCode: 401 });
    }

    if (decoded.kind === "impersonate") {
      const target = await User.findById(decoded.targetUserId).populate("role");
      if (!target || target.status === "inactive") {
        throw Object.assign(new Error("Cannot impersonate this user"), { statusCode: 401 });
      }
      if ((target.role as IRole)?.isSystemRole) {
        throw Object.assign(new Error("You cannot impersonate an administrator"), { statusCode: 403 });
      }
      const { accessToken, refreshToken } = this.tokensFor(target);
      // Carries the target forward so the eventual restore can log who the
      // session was impersonating, without re-deriving it from anywhere else.
      const restoreTicket = signTicket(
        { kind: "restore", userId: decoded.impersonatorId, targetUserId: decoded.targetUserId },
        "4h"
      );
      await AuditLog.create({
        organization: target.organization,
        action: "impersonation.start",
        actor: decoded.impersonatorId,
        actorName: decoded.impersonatorName ?? "Admin",
        target: target._id,
        targetName: target.name,
      });
      return {
        accessToken,
        refreshToken,
        user: await withHeadFlag(target),
        impersonatedBy: { id: decoded.impersonatorId, name: decoded.impersonatorName, restoreTicket },
      };
    }

    if (decoded.kind === "restore") {
      const admin = await User.findById(decoded.userId).populate("role");
      if (!admin) throw Object.assign(new Error("Session cannot be restored"), { statusCode: 401 });
      // Same re-checks the impersonate branch does — an admin deactivated or
      // demoted during the impersonation must not get their session back.
      if (admin.status === "inactive") {
        throw Object.assign(new Error("Session cannot be restored"), { statusCode: 401 });
      }
      const { accessToken, refreshToken } = this.tokensFor(admin);
      // Burned only once a session can actually be handed back. Burning on the
      // way in meant any later failure — a lookup, a hiccup — spent the one
      // ticket out of the impersonation and stranded the admin inside it with
      // nothing left to retry. Replay is still blocked: two copies arriving
      // together both reach here and the unique index on jti admits one.
      await this.consumeTicket(decoded);
      const target = decoded.targetUserId ? await User.findById(decoded.targetUserId).select("name organization") : null;
      await AuditLog.create({
        organization: admin.organization,
        action: "impersonation.end",
        actor: admin._id,
        actorName: admin.name,
        target: target?._id ?? null,
        targetName: target?.name ?? null,
      });
      return { accessToken, refreshToken, user: await withHeadFlag(admin) };
    }

    throw Object.assign(new Error("Unknown ticket"), { statusCode: 400 });
  }
}
