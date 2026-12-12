import cron from "node-cron";
import { cronSetting } from "../utils/cronSetting.js";
import { env } from "../config/env.js";
import { runSecurityAuditJob } from "../services/securityAuditService.js";

/** Security audits (2026-12-12): the day-before notice to the machine's user and the auditors' morning list. */
export function startSecurityAuditCron() {
  const expr = cronSetting("SECURITY_AUDIT_CRON", env.SECURITY_AUDIT_CRON);
  if (!expr) return;
  cron.schedule(expr, () => {
    runSecurityAuditJob().catch((e) => console.error("🛡️  security audit job failed:", e));
  });
  console.log(`🛡️  security audit cron scheduled: "${expr}"`);
}
