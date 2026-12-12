import { z } from "zod";

const envSchema = z.object({
  PORT: z.string().default("5000"),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  /**
   * How many proxies sit in front of this server, or a comma-separated list of
   * their addresses. Unset means none — see index.ts for why that is the safe
   * default and why attendance needs this set correctly in production.
   */
  TRUST_PROXY: z.string().optional(),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  // 32 chars minimum: these are HMAC keys, and a guessable one lets an attacker
  // mint their own access tokens and impersonation tickets outright.
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  JWT_REFRESH_SECRET: z.string().min(32, "JWT_REFRESH_SECRET must be at least 32 characters"),
  JWT_REFRESH_EXPIRES_IN: z.string().default("30d"),

  /* The shared secret the Root portal presents when it asks this server about
     its roles or its people. Separate from INTEGRATION_SECRET, which is the
     signed scheme the finance link uses for payroll — different caller,
     different risk, different credential. Unset means those endpoints are off
     rather than open. Must match the portal's HRMS_SSO_SECRET. */
  ROOT_ERP_SECRET: z.string().default(""),
  /* Where the Root portal's API lives (no /api/v1), for the few things this
     server asks Root rather than the other way round — DGO Points' monthly
     achiever figures. Presents ROOT_ERP_SECRET, the secret both sides already
     share. Unset means those features say Root isn't configured. */
  ROOT_ERP_API_URL: z.string().default(""),
  // Signs impersonation tickets. Optional for backward compatibility; when
  // unset it derives from JWT_SECRET, which is why that now has a real floor.
  // Empty is treated as unset so a blank line in .env doesn't fail the length
  // check on an optional value.
  JWT_TICKET_SECRET: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.string().min(32, "JWT_TICKET_SECRET must be at least 32 characters").optional()
  ),
  SUPER_ADMIN_NAME: z.string().default("Super Admin"),
  // No defaults: a deployment that forgets to set these must fail to boot rather
  // than silently ship a well-known super-admin login.
  SUPER_ADMIN_EMAIL: z.string().email("SUPER_ADMIN_EMAIL is required"),
  SUPER_ADMIN_PASSWORD: z.string().min(1, "SUPER_ADMIN_PASSWORD is required"),
  CLIENT_URL: z.string().default("http://localhost:4030"),
  /**
   * This API's own public origin, used to build the signed file links a browser
   * loads directly. Must be set in production: the default is only right when
   * the API is reached at localhost, and a wrong value here means every photo
   * and document link points somewhere unreachable.
   */
  SERVER_URL: z.string().optional(),

  // SMTP (optional) — when unset, email sending is a logged no-op.
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.string().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_SECURE: z.string().optional(), // "true" | "false"
  MAIL_FROM: z.string().optional(),   // e.g. "HRMS <no-reply@company.com>"

  // Web Push (optional) — when unset, sendPushToUser is a logged no-op, the
  // same way sendMail behaves with no SMTP. Generated once via
  // `npx web-push generate-vapid-keys`; rotating them invalidates every
  // subscription already stored.
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default("mailto:admin@deltainstitutions.com"),

  // WhatsApp (optional) — Creatyvot's Meta Cloud API proxy. When unset,
  // sending is a logged no-op, same as mail and push. The key is a `wc_…`
  // Creatyvot key, not a Meta access token.
  WHATSAPP_API_BASE_URL: z.string().optional(),
  WHATSAPP_API_KEY: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_WABA_ID: z.string().optional(),
  // One general Utility template carries every notification: its single
  // {{1}} holds the text. Must match the name approved in Creatyvot exactly.
  WHATSAPP_TEMPLATE_NAME: z.string().default("hrms_notification"),
  WHATSAPP_TEMPLATE_LANG: z.string().default("en_US"),
  // Cron expression for the daily birthday check (server local time).
  BIRTHDAY_CRON: z.string().default("0 8 * * *"),
  // Daily "what is still waiting for a decision" digest to Super Admins.
  // An hour after the birthday mail, so the two don't arrive together.
  APPROVAL_DIGEST_CRON: z.string().default("0 9 * * *"),
  // Late enough that the morning's check-ins are in, early enough to still be
  // that morning. Anyone arriving after it is told the following day.
  LATE_NOTICE_CRON: z.string().default("30 10 * * *"),
  /**
   * Every five minutes, because a shift opens and closes at a different moment
   * for everybody — ten o'clock in Dubai and eleven-thirty in Kerala are not one
   * time to check. Each send is written down, so frequent runs do not mean
   * frequent mail.
   */
  PUNCH_REMINDER_CRON: z.string().default("*/5 * * * *"),
  /**
   * After the last shift closes — 20:30 in Kerala is 19:00 UTC — so the digest
   * describes a day that has finished and is still the day the reader has in
   * mind. Sending at midnight would describe yesterday to somebody asleep.
   */
  ATTENDANCE_DIGEST_CRON: z.string().default("30 19 * * *"),
  /** Nightly full-database backup. "off" disables it without a deploy. */
  BACKUP_CRON: z.string().default("30 2 * * *"),
  /**
   * Midday, so a request raised overnight is in the queue by the time anybody
   * is told about it and there is still an afternoon left to answer it.
   */
  LEAVE_QUEUE_CRON: z.string().default("0 12 * * *"),
  /**
   * Weekly, on everybody's day off, so fixing a half day or a missed punch
   * does not compete with the working week. Saturday 8am server-local time.
   */
  REGULARIZATION_PROMPT_CRON: z.string().default("0 8 * * 6"),
  /**
   * Daily, after the attendance digest (19:30) has had time to settle the
   * day's punches. Looks back over the last 60 days each run, so a day
   * missed by an outage or a late deploy is picked up the next time it runs
   * rather than lost.
   */
  COMP_OFF_AUTO_CREDIT_CRON: z.string().default("0 21 * * *"),
  /**
   * Starts each new joiner's first days on their joining day and tells them,
   * their head and HR. Early morning UTC is the start of the day in Dubai and
   * India alike. Anyone it has not reached yet is caught the moment they, their
   * head or HR open the app, so a missed run costs nothing.
   */
  FIRST_DAYS_CRON: z.string().default("30 3 * * *"),
  /**
   * Reminds whoever logs recruitment ad spend that last week is not in yet:
   * Monday, and again Wednesday for a week still missing. 06:00 UTC is 10:00
   * in Dubai and 11:30 in India. Only reaches organisations that have set
   * when the log is owed from (Hiring › Ad spend › Settings).
   */
  AD_SPEND_REMIND_CRON: z.string().default("0 6 * * 1,3"),
  /**
   * Document expiry reminders — visa, labour card, Emirates ID, passport,
   * custom documents, company documents — 30, 15, 5, 2 and 1 days before, on
   * the day, and daily after. 05:00 UTC is 9 am in Dubai.
   */
  DOC_REMINDER_CRON: z.string().default("0 5 * * *"),
  /**
   * Joining on or after this day ("YYYY-MM-DD") gets the first-days guide; nobody before it ever does.
   * 30 Oct 2026 so that Pallavi Pradhan, still inside her fifteen days at go-live, gets it too (2026-11-06).
   */
  FIRST_DAYS_FROM: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "FIRST_DAYS_FROM must be YYYY-MM-DD").default("2026-10-30"),
  /**
   * Evening, so the notice reads as "tomorrow" to somebody still at their
   * desk rather than landing after most people have already left for the day.
   */
  HOLIDAY_REMINDER_CRON: z.string().default("0 18 * * *"),
  /** Probation: raise due confirmations, and warn the day before one completes. */
  PROBATION_CRON: z.string().default("10 0 * * *"),
  // DGO Points nightly (expiry, leavers, warnings, nudges, wallet recount), Dubai time. "off" stops it.
  DGO_POINTS_CRON: z.string().default("10 1 * * *"),
  // DGO Points sales KPI import from Root's daily tracker, Dubai time (today and yesterday). "off" stops it.
  DGO_KPI_CRON: z.string().default("45 23 * * *"),
  /** Meeting reminders: 30 minutes before, and as it starts — every minute, so "starting now" is. */
  MEETING_REMINDER_CRON: z.string().default("* * * * *"),
  /** Replies to offers, read from the HR mailbox (read-only). "off" stops it. */
  OFFER_INBOX_CRON: z.string().default("*/5 * * * *"),
  /** Certified Sick Leave: requests past their certificate deadline (9 hours) become unpaid leave. */
  CERTIFIED_SICK_CRON: z.string().default("*/5 * * * *"),
  /**
   * Frequent enough that a reminder's 30-minute and 5-minute stages land
   * close to on time, the same reasoning as the punch reminder's own cadence.
   */
  REMINDER_CRON: z.string().default("*/5 * * * *"),
  // Tasks Part 2: makes repeating tasks' copies, sends overdue notices and the 8 am list. "off" to stop.
  TASK_CRON: z.string().default("*/10 * * * *"),
  SECURITY_AUDIT_CRON: z.string().default("*/15 * * * *"),

  // Cloudflare R2 (S3-compatible) object storage for employee documents/photos.
  // When unset, document upload is disabled (routes return a clear error).
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET_NAME: z.string().optional(),
  R2_PUBLIC_URL: z.string().optional(), // e.g. https://pub-xxxx.r2.dev or a custom domain

  // Vimeo, for video homework picked from the company's Vimeo folder. A
  // personal access token with the read-only "public" and "private" scopes,
  // and the folder's id (the number at the end of its vimeo.com address).
  // When either is unset, "Pick from Vimeo" says Vimeo isn't connected and
  // everything else works as before.
  VIMEO_ACCESS_TOKEN: z.string().optional(),
  VIMEO_FOLDER_ID: z.string().regex(/^\d+$/, "VIMEO_FOLDER_ID must be the folder's number").optional(),
  VIMEO_API_URL: z.string().default("https://api.vimeo.com"),

  // Face recognition service (hrms-face-ditector). When unset, face enrollment
  // and face attendance are disabled and their routes return a clear error —
  // the rest of the API is unaffected.
  FACE_SERVICE_URL: z.string().optional(), // e.g. http://127.0.0.1:8000
  FACE_SERVICE_KEY: z.string().optional(), // must match the service's FACE_SERVICE_KEY
  // How long to wait on the face service. Recognition is CPU inference, so this
  // is seconds rather than the milliseconds a normal internal call would take.
  FACE_SERVICE_TIMEOUT_MS: z.string().default("15000"),
  // Captures required per employee. More angles make matching more forgiving of
  // how someone happens to stand at the kiosk.
  FACE_ENROLL_MIN_CAPTURES: z.string().default("3"),
  FACE_ENROLL_MAX_CAPTURES: z.string().default("5"),
  // Ignore a second recognition of the same person within this window, so
  // lingering in front of the camera doesn't immediately undo the punch.
  FACE_PUNCH_COOLDOWN_SECONDS: z.string().default("60"),
  // How long the frame a punch was made from is kept for dispute resolution.
  FACE_PROOF_RETENTION_DAYS: z.string().default("30"),
  FACE_PROOF_PURGE_CRON: z.string().default("30 3 * * *"),
  // Liveness. "required" makes every kiosk punch prove somebody is actually
  // standing there; "off" is an explicit opt-out for a supervised device and
  // means a printed photo will punch someone in.
  FACE_LIVENESS_MODE: z.enum(["required", "off"]).default("required"),
  // How long somebody has to follow the prompts before the challenge lapses.
  FACE_LIVENESS_TTL_SECONDS: z.string().default("30"),
  // How far below the match threshold still counts as "too alike to enrol".
  // Two faces this close cannot be told apart at the kiosk, so enrolling the
  // second would break both.
  FACE_DUPLICATE_MARGIN: z.string().default("0.1"),

  // ── Delta Finance integration ────────────────────────────────────────────
  // Shared-secret credentials the finance server signs its requests with. Both
  // unset means the integration API is disabled and returns 503 — an
  // unconfigured deployment must not serve the employee directory to anyone
  // who finds the route. The secret has the same 32-char floor as the JWT keys
  // because it guards the same thing: the ability to speak as a trusted party.
  INTEGRATION_CLIENT_ID: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.string().min(1).optional()
  ),
  INTEGRATION_SECRET: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.string().min(32, "INTEGRATION_SECRET must be at least 32 characters").optional()
  ),
  /**
   * "on" sends a hiring requisition that needs accounts (budgetApprovalRequired)
   * to finance once HR approves it: it waits as `finance_pending` until finance
   * decides it over the integration API. Anything else — the default — leaves
   * HR's approval final, as it always was. Only the exact value "on" counts.
   */
  HIRING_FINANCE_STEP: z.string().default(""),
  /**
   * "on" sends a reimbursement claim to finance once HR gives it the last approval (the user, 2026-11-16: "employee
   * request => HR approval => finance approval (paid status)"): it waits as `hr_approved` until finance pays it — the
   * claim is then "paid", with finance's expense number — or refuses it, over the integration API. Such a claim never
   * goes into a payslip. Anything else — the default — leaves HR's approval final: the claim is paid in the payslip of
   * its payout month, as it always was. Only the exact value "on" counts.
   */
  REIMBURSEMENT_FINANCE_STEP: z.string().default(""),
  /**
   * Where the finance API lives, and the pair HRMS signs with when it asks finance something — only the wallet page
   * (2026-11-04): what payroll has paid somebody, and their commission. The same pair finance accepts from its other
   * callers (its INBOUND_CLIENT_ID / INBOUND_INTEGRATION_SECRET). Unset, the wallet shows HRMS's own figures and says
   * finance isn't connected.
   */
  FINANCE_API_URL: z.string().default(""),
  FINANCE_CLIENT_ID: z.string().default(""),
  FINANCE_INTEGRATION_SECRET: z.string().default(""),

  /*
   * The CRMs a leaver is handed over in at final settlement (2026-11-19): their open leads moved to someone else and
   * their login turned off, before the settlement can be finalised. A JSON list, one entry per CRM:
   *
   *   [{"key":"dubai-sales","name":"Sales CRM (Dubai)","url":"https://api.example.com","secret":"<64 hex>"}]
   *
   * `secret` is that CRM's HRMS_HANDOVER_SECRET — its own, never INTEGRATION_SECRET, which every caller of this
   * server shares. Empty, there is no CRM step and finalising works as it always has.
   */
  CRM_HANDOVER_LINKS: z.string().default("").transform((raw, ctx) => {
    if (!raw.trim()) return [] as CrmLink[];
    let list: unknown;
    try { list = JSON.parse(raw); } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "CRM_HANDOVER_LINKS must be a JSON list" });
      return z.NEVER;
    }
    const link = z.object({
      key: z.string().regex(/^[a-z0-9-]{2,40}$/, "key: lowercase letters, digits and dashes"),
      name: z.string().min(1).max(60),
      url: z.string().url(),
      secret: z.string().min(32, "secret must be at least 32 characters"),
    });
    const parsedLinks = z.array(link).max(10).safeParse(list);
    if (!parsedLinks.success) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `CRM_HANDOVER_LINKS: ${parsedLinks.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` });
      return z.NEVER;
    }
    if (new Set(parsedLinks.data.map((l) => l.key)).size !== parsedLinks.data.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "CRM_HANDOVER_LINKS: each key once" });
      return z.NEVER;
    }
    return parsedLinks.data as CrmLink[];
  }),
});

/** One CRM a leaver is handed over in — see CRM_HANDOVER_LINKS. */
export interface CrmLink { key: string; name: string; url: string; secret: string }

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("❌ Invalid environment variables:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
