import type { Request, Response } from "express";
import { WalletService } from "../services/walletService.js";
import { FirstDaysService } from "../services/firstDaysService.js";
import { directoryService, attendanceNow, attendanceDay } from "../services/directoryService.js";
import { payrollHandoverService } from "../services/payrollHandoverService.js";
import { ProcurementService, FINANCE_PROCUREMENT_STATUSES, type FinanceProcurementStatus } from "../services/procurementService.js";
import { SalaryAdvanceService, FINANCE_ADVANCE_STATUSES, type FinanceAdvanceStatus } from "../services/salaryAdvanceService.js";
import { OneTimeAdjustmentService, FINANCE_ONE_TIME_STATUSES, type FinanceOneTimeStatus } from "../services/oneTimeAdjustmentService.js";
import { JobRequisitionService } from "../services/jobRequisitionService.js";
import { ReimbursementService, FINANCE_REIMBURSEMENT_STATUSES, type FinanceReimbursementStatus } from "../services/reimbursementService.js";
import { payrollBatchService } from "../services/payrollBatchService.js";
import { financeAdjustmentService, type FinanceAdjustmentInput } from "../services/financeAdjustmentService.js";
import { payrollPaymentService, type PaymentLine, type FinanceSettle } from "../services/payrollPaymentService.js";
import { notifyPayrollReturned } from "../services/payrollNotifyService.js";
import { getOrgId } from "../utils/orgContext.js";
import { readAttendanceDayQuery } from "../utils/attendanceDayQuery.js";
import { sendSuccess, sendError } from "../utils/response.js";

/**
 * The integration surface Delta Finance reads. Authenticated by shared-secret
 * signature (see middleware/serviceAuth.ts), not by a user session — there is
 * no person behind these calls and therefore no org context to inherit, so
 * every handler requires the organization to be named explicitly.
 */

const asyncRoute =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response): void => {
    fn(req, res).catch((err: unknown) => {
      const status = (err as { statusCode?: number }).statusCode ?? 500;
      sendError(res, (err as Error).message || "Integration request failed", status);
    });
  };

export const listOrganizations = asyncRoute(async (_req, res) => {
  sendSuccess(res, "Organizations retrieved", await directoryService.organizations());
});

export const listDepartments = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? "").trim();
  if (!organizationId) {
    sendError(res, "organizationId is required", 400);
    return;
  }
  sendSuccess(res, "Departments retrieved", await directoryService.departments(organizationId));
});

export const listEmployees = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? "").trim();
  if (!organizationId) {
    sendError(res, "organizationId is required", 400);
    return;
  }
  const result = await directoryService.employees(organizationId, {
    updatedSince: req.query.updatedSince ? String(req.query.updatedSince) : undefined,
    page: req.query.page ? Number(req.query.page) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : undefined,
    includeInactive: String(req.query.includeInactive ?? "") === "true",
  });
  sendSuccess(res, "Employees retrieved", result.rows, 200, {
    total: result.total,
    page: result.page,
    limit: result.limit,
    totalPages: Math.ceil(result.total / result.limit),
    hasNextPage: result.page * result.limit < result.total,
    hasPrevPage: result.page > 1,
  });
});

/** GET /integrations/directory/employment-history?organizationId=&updatedSince=&page=&limit= — Root's DPMS reads it. */
export const listEmploymentHistory = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? "").trim();
  if (!organizationId) {
    sendError(res, "organizationId is required", 400);
    return;
  }
  const result = await directoryService.employmentHistory(organizationId, {
    updatedSince: req.query.updatedSince ? String(req.query.updatedSince) : undefined,
    page: req.query.page ? Number(req.query.page) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : undefined,
  });
  sendSuccess(res, "Employment history retrieved", result.rows, 200, {
    total: result.total,
    page: result.page,
    limit: result.limit,
    totalPages: Math.ceil(result.total / result.limit),
    hasNextPage: result.page * result.limit < result.total,
    hasPrevPage: result.page > 1,
  });
});

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^\S+@\S+\.\S+$/;

/**
 * GET /integrations/directory/work-hours?emails=a@x,b@y&from=YYYY-MM-DD&to=YYYY-MM-DD[&organizationId=]
 * Each person's work schedule and approved leave in the window — the CS Portal's Mentor Calendar shows its
 * mentors' working hours from here. At most 200 people and 62 days a call.
 */
export const listWorkHours = asyncRoute(async (req, res) => {
  const emails = [...new Set(String(req.query.emails ?? "").split(",").map((e) => e.trim().toLowerCase()).filter((e) => EMAIL.test(e)))];
  const from = String(req.query.from ?? "").trim();
  const to = String(req.query.to ?? "").trim();
  if (!emails.length) { sendError(res, "emails is required", 400); return; }
  if (emails.length > 200) { sendError(res, "At most 200 emails at a time", 400); return; }
  if (!DAY.test(from) || !DAY.test(to) || to < from) { sendError(res, "from and to are dates (YYYY-MM-DD), to not before from", 400); return; }
  if (Date.parse(to) - Date.parse(from) > 62 * 86_400_000) { sendError(res, "At most 62 days at a time", 400); return; }
  const organizationId = String(req.query.organizationId ?? "").trim() || undefined;
  sendSuccess(res, "Work hours retrieved", await directoryService.workHours({ emails, from, to, organizationId }));
});

/**
 * GET /integrations/directory/attendance-now?emails=a@x,b@y[&organizationId=]
 * Who is clocked in now, on leave today, or neither — the Sales CRM splits its
 * new leads during the shift among the people clocked in. At most 200 a call.
 */
export const listAttendanceNow = asyncRoute(async (req, res) => {
  const emails = [...new Set(String(req.query.emails ?? "").split(",").map((e) => e.trim().toLowerCase()).filter((e) => EMAIL.test(e)))];
  if (!emails.length) { sendError(res, "emails is required", 400); return; }
  if (emails.length > 200) { sendError(res, "At most 200 emails at a time", 400); return; }
  const organizationId = String(req.query.organizationId ?? "").trim() || undefined;
  sendSuccess(res, "Attendance retrieved", await attendanceNow({ emails, organizationId }));
});

/**
 * GET /integrations/directory/attendance-day?emails=a@x,b@y&day=YYYY-MM-DD[&organizationId=]
 * Somebody's shift and that day's clock-ins and clock-outs — a sales CRM's Activity and team pages show them. At
 * most 200 a call; a day up to two ahead of today in UTC (utils/attendanceDayQuery.ts says what it takes).
 */
export const listAttendanceDay = asyncRoute(async (req, res) => {
  const q = readAttendanceDayQuery(req.query as Record<string, unknown>);
  if (!q.ok) { sendError(res, q.message, 400); return; }
  sendSuccess(res, "Attendance retrieved", await attendanceDay(q));
});

/** Lets the finance server prove its credentials are right before a real sync. */
export const ping = asyncRoute(async (_req, res) => {
  sendSuccess(res, "Integration reachable", { service: "hrms", time: new Date().toISOString() });
});

// ── Payroll handover ────────────────────────────────────────────────────────
// These carry money and bank details, unlike the directory above. They serve
// only months HR has actually submitted; an unsubmitted month is not visible
// here at all.

const MONTH = /^\d{4}-\d{2}$/;

function requireMonth(req: Request, res: Response): string | null {
  const month = String(req.params.month ?? "").trim();
  if (!MONTH.test(month)) {
    sendError(res, "Month must be in YYYY-MM format", 400);
    return null;
  }
  return month;
}

export const listHandoverBatches = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId);
  const status = req.query.status ? String(req.query.status) : undefined;
  sendSuccess(res, "Payroll batches retrieved", await payrollHandoverService.listBatches(organizationId, status));
});

export const getHandoverBatch = asyncRoute(async (req, res) => {
  const month = requireMonth(req, res);
  if (!month) return;
  const organizationId = String(req.query.organizationId);
  sendSuccess(res, "Payroll batch retrieved", await payrollHandoverService.getBatch(organizationId, month));
});

/**
 * Accounts take possession of a month.
 *
 * Idempotent on the finance run id, because the caller may retry after a
 * timeout it cannot distinguish from a failure. A repeat of the same claim is
 * the answer it already had, not a second entry in the history; a claim by a
 * *different* run is refused, since two payroll runs importing one month is
 * how a month gets paid twice.
 */
export const claimHandoverBatch = asyncRoute(async (req, res) => {
  const month = requireMonth(req, res);
  if (!month) return;
  const financeRunId = String(req.body?.financeRunId ?? "").trim();
  if (!financeRunId) {
    sendError(res, "financeRunId is required", 400);
    return;
  }

  const current = await payrollBatchService.describe(month);
  if (current.status === "in_finance") {
    if (current.financeRunId && current.financeRunId !== financeRunId) {
      sendError(res, `${month} has already been imported by another payroll run (${current.financeRunId})`, 409);
      return;
    }
    sendSuccess(res, `${month} was already claimed`, current);
    return;
  }

  const batch = await payrollBatchService.transition(month, "in_finance", {
    actor: "finance",
    financeRunId,
    note: `Imported as ${financeRunId}`,
  });
  sendSuccess(res, `${month} claimed by accounts`, batch);
});

// ── Accounts' own additions and deductions ──────────────────────────────────

export const listFinanceAdjustments = asyncRoute(async (req, res) => {
  const month = requireMonth(req, res);
  if (!month) return;
  sendSuccess(res, "Adjustments retrieved", await financeAdjustmentService.list(month));
});

export const applyFinanceAdjustments = asyncRoute(async (req, res) => {
  const month = requireMonth(req, res);
  if (!month) return;

  const items = req.body?.items as FinanceAdjustmentInput[] | undefined;
  if (!Array.isArray(items) || items.length === 0) {
    sendError(res, "items must be a non-empty array", 400);
    return;
  }
  // Bounded because each item triggers a payslip rebuild, and an unbounded
  // batch would hold a request open long enough to be retried mid-flight.
  if (items.length > 500) {
    sendError(res, "Send at most 500 adjustments per request", 400);
    return;
  }
  for (const item of items) {
    if (!item?.externalId || !item?.employeeId || !item?.label) {
      sendError(res, "Each item needs externalId, employeeId, kind, label and amount", 400);
      return;
    }
    if (item.kind !== "payment" && item.kind !== "deduction") {
      sendError(res, `kind must be "payment" or "deduction"`, 400);
      return;
    }
    if (typeof item.amount !== "number" || !Number.isFinite(item.amount) || item.amount <= 0) {
      sendError(res, `"${item.label}" must have a positive numeric amount`, 400);
      return;
    }
  }

  const settle = readSettle(req.body?.settle);
  if (settle === "invalid") {
    sendError(res, "settle must be a list of { employeeId, paidSoFar, paymentId }", 400);
    return;
  }
  const result = await financeAdjustmentService.apply(month, items, settle);
  sendSuccess(res, `${result.applied} adjustment(s) applied to ${month}`, result);
});

export const removeFinanceAdjustment = asyncRoute(async (req, res) => {
  const month = requireMonth(req, res);
  if (!month) return;
  const externalId = String(req.params.externalId ?? "").trim();
  if (!externalId) {
    sendError(res, "externalId is required", 400);
    return;
  }
  const settle = req.body?.settle === undefined ? [] : readSettle([{ ...req.body.settle, employeeId: "-" }]);
  if (settle === "invalid") {
    sendError(res, "settle must be { paidSoFar, paymentId }", 400);
    return;
  }
  const result = await financeAdjustmentService.remove(month, externalId, settle[0]);
  sendSuccess(res, result.message, result);
});

/**
 * What finance has paid each person so far, sent with a change to their payslip (2026-11-06), so it says paid or not.
 * Absent from an older finance: nothing then changes a payslip's paid state, as before.
 */
function readSettle(raw: unknown): FinanceSettle[] | "invalid" {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 500) return "invalid";
  const out: FinanceSettle[] = [];
  for (const x of raw as Array<Record<string, unknown>>) {
    if (!x || typeof x.employeeId !== "string" || typeof x.paymentId !== "string" || !x.paymentId.trim()
      || typeof x.paidSoFar !== "number" || !Number.isFinite(x.paidSoFar) || x.paidSoFar < 0) return "invalid";
    out.push({
      employeeId: x.employeeId, paidSoFar: x.paidSoFar, paymentId: x.paymentId.trim().slice(0, 80),
      ...(typeof x.paidOn === "string" ? { paidOn: x.paidOn } : {}),
      ...(typeof x.reference === "string" ? { reference: x.reference.slice(0, 120) } : {}),
      ...(typeof x.method === "string" ? { method: x.method.slice(0, 40) } : {}),
    });
  }
  return out;
}

// ── Approval and payment ────────────────────────────────────────────────────

export const approveHandoverBatch = asyncRoute(async (req, res) => {
  const month = requireMonth(req, res);
  if (!month) return;
  const current = await payrollBatchService.describe(month);
  // Idempotent: re-approving an approved month is the answer it already had.
  if (current.status === "approved") {
    sendSuccess(res, `${month} was already approved`, current);
    return;
  }
  const batch = await payrollBatchService.transition(month, "approved", {
    actor: "finance",
    note: req.body?.note ? String(req.body.note).slice(0, 300) : undefined,
  });
  sendSuccess(res, `${month} approved for payment`, batch);
});

/**
 * Finance undoing its approval (2026-11-01: a month approved by mistake) — the month goes back to accounts, not to HR:
 * nothing about it changes, and finance can approve it again. Refused once any of it is paid (the state machine).
 */
export const unapproveHandoverBatch = asyncRoute(async (req, res) => {
  const month = requireMonth(req, res);
  if (!month) return;
  const current = await payrollBatchService.describe(month);
  // Idempotent: a month already back with accounts is the answer it already had.
  if (current.status === "in_finance") {
    sendSuccess(res, `${month} is with accounts`, current);
    return;
  }
  const batch = await payrollBatchService.transition(month, "in_finance", {
    actor: "finance",
    note: req.body?.reason ? String(req.body.reason).slice(0, 300) : "Approval undone in finance",
  });
  sendSuccess(res, `${month} is back with accounts`, batch);
});

export const returnHandoverBatch = asyncRoute(async (req, res) => {
  const month = requireMonth(req, res);
  if (!month) return;
  const reason = String(req.body?.reason ?? "").trim();
  if (!reason) {
    // Required, because a month landing back with HR and no explanation is a
    // month nobody knows how to fix.
    sendError(res, "A reason is required when sending a payroll back to HR", 400);
    return;
  }
  const batch = await payrollBatchService.transition(month, "returned", { actor: "finance", note: reason });
  // The one notification that cannot wait: the month is unlocked and sitting
  // with HR, and nobody is paid until somebody fixes it and sends it again.
  void notifyPayrollReturned(getOrgId(), month, reason);
  sendSuccess(res, `${month} sent back to HR`, batch);
});

export const recordPayment = asyncRoute(async (req, res) => {
  const month = requireMonth(req, res);
  if (!month) return;

  const paymentId = String(req.body?.paymentId ?? "").trim();
  if (!paymentId) {
    sendError(res, "paymentId is required — it is what makes a retry safe", 400);
    return;
  }
  const lines = req.body?.lines as PaymentLine[] | undefined;
  if (!Array.isArray(lines) || lines.length === 0) {
    sendError(res, "lines must be a non-empty array of { payslipId, amount }", 400);
    return;
  }
  if (lines.length > 2000) {
    sendError(res, "Send at most 2000 payslips per payment", 400);
    return;
  }
  for (const line of lines) {
    if (!line?.payslipId || typeof line.amount !== "number" || !Number.isFinite(line.amount)) {
      sendError(res, "Each line needs a payslipId and a numeric amount", 400);
      return;
    }
  }

  const result = await payrollPaymentService.record(month, {
    paymentId,
    paidOn: req.body?.paidOn ? String(req.body.paidOn) : undefined,
    reference: req.body?.reference ? String(req.body.reference).slice(0, 120) : undefined,
    method: req.body?.method ? String(req.body.method).slice(0, 40) : undefined,
    lines,
  });
  sendSuccess(res, result.message, result);
});

export const reversePayment = asyncRoute(async (req, res) => {
  const month = requireMonth(req, res);
  if (!month) return;
  const paymentId = String(req.params.paymentId ?? "").trim();
  const reason = String(req.body?.reason ?? "").trim();
  if (!reason) {
    sendError(res, "A reason is required to reverse a payment", 400);
    return;
  }
  const result = await payrollPaymentService.reverse(month, paymentId, reason);
  sendSuccess(res, result.message, result);
});

// ── Procurement ──────────────────────────────────────────────────────────────

const procurementService = new ProcurementService();

/**
 * What HR has approved and finance has not yet decided.
 *
 * Only `hr_approved` is offered. A request still with HR is not finance's to
 * see, and one already decided is not theirs to decide twice.
 */
/** ?status= — none: finance's queue (HR-approved, waiting); requested … cancelled | all: finance's full record (2026-10-23). */
export const listProcurementRequests = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId);
  const status = String(req.query.status ?? "hr_approved");
  if (!(FINANCE_PROCUREMENT_STATUSES as readonly string[]).includes(status)) {
    sendError(res, `status must be one of ${FINANCE_PROCUREMENT_STATUSES.join(", ")}`, 400);
    return;
  }
  sendSuccess(res, "Procurement requests retrieved", await procurementService.listForFinance(organizationId, status as FinanceProcurementStatus));
});

/** Finance signs it off, naming the purchase order it raised against it. */
export const approveProcurementRequest = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? req.body?.organizationId);
  const record = await procurementService.recordFinanceDecision(organizationId, String(req.params.id), {
    decision: "approve",
    note: req.body?.note ?? null,
    purchaseOrderRef: req.body?.purchaseOrderRef ?? null,
  });
  sendSuccess(res, "Procurement approved", record);
});

export const rejectProcurementRequest = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? req.body?.organizationId);
  const record = await procurementService.recordFinanceDecision(organizationId, String(req.params.id), {
    decision: "reject",
    note: req.body?.note ?? null,
  });
  sendSuccess(res, "Procurement rejected", record);
});

/**
 * How an approved request stands in finance now (2026-12-10): cancelled or not,
 * why, and how far the vendor's refund has come. Finance sends the whole state.
 */
export const recordProcurementFinanceState = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? req.body?.organizationId);
  const record = await procurementService.recordFinanceState(organizationId, String(req.params.id), {
    cancelled: req.body?.cancelled === true,
    reason: req.body?.reason ?? null,
    cancelledOn: req.body?.cancelledOn ?? null,
    expenseNumber: req.body?.expenseNumber ?? null,
    refundStatus: req.body?.refundStatus ?? null,
    round: typeof req.body?.round === "number" ? req.body.round : null,
  });
  sendSuccess(res, "Procurement state recorded", record);
});

// ── Salary advances ──────────────────────────────────────────────────────────

const salaryAdvanceService = new SalaryAdvanceService();

/** Advances HR has approved, waiting on finance to pay them out. */
/** ?status= — none: finance's queue (HR-approved, waiting); pending | approved | rejected | all: finance's full record. */
export const listSalaryAdvances = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId);
  const status = String(req.query.status ?? "hr_approved");
  if (!(FINANCE_ADVANCE_STATUSES as readonly string[]).includes(status)) {
    sendError(res, `status must be one of ${FINANCE_ADVANCE_STATUSES.join(", ")}`, 400);
    return;
  }
  sendSuccess(res, "Salary advances retrieved", await salaryAdvanceService.listForFinance(organizationId, status as FinanceAdvanceStatus));
});

/** Finance paid it out: HRMS creates the recovery on HR's terms. */
export const approveSalaryAdvance = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? req.body?.organizationId);
  const record = await salaryAdvanceService.recordFinanceDecision(organizationId, String(req.params.id), {
    decision: "approve",
    note: req.body?.note ?? null,
    reference: req.body?.reference ?? null,
    paidOn: req.body?.paidOn ?? null,
    method: req.body?.method ?? null,
    // What finance paid, when it differs from what was asked (2026-11-10).
    amount: req.body?.amount ?? null,
  });
  sendSuccess(res, "Salary advance paid", record);
});

export const rejectSalaryAdvance = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? req.body?.organizationId);
  const record = await salaryAdvanceService.recordFinanceDecision(organizationId, String(req.params.id), {
    decision: "reject",
    note: req.body?.note ?? null,
  });
  sendSuccess(res, "Salary advance rejected", record);
});

// ── Reimbursement claims finance pays (REIMBURSEMENT_FINANCE_STEP=on) ─────────

const reimbursementService = new ReimbursementService();

/** ?status= — none: finance's queue (HR approved, waiting); paid | rejected | all: finance's record. */
export const listReimbursements = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId);
  const status = String(req.query.status ?? "hr_approved");
  if (!(FINANCE_REIMBURSEMENT_STATUSES as readonly string[]).includes(status)) {
    sendError(res, `status must be one of ${FINANCE_REIMBURSEMENT_STATUSES.join(", ")}`, 400);
    return;
  }
  sendSuccess(res, "Reimbursements retrieved", await reimbursementService.listForFinance(organizationId, status as FinanceReimbursementStatus));
});

/** Finance paid it: the claim is "paid", with finance's expense number. */
export const approveReimbursement = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? req.body?.organizationId);
  const record = await reimbursementService.recordFinanceDecision(organizationId, String(req.params.id), {
    decision: "approve",
    note: req.body?.note ?? null,
    reference: req.body?.reference ?? null,
    paidOn: req.body?.paidOn ?? null,
    method: req.body?.method ?? null,
    by: req.body?.by ?? null,
    amount: req.body?.amount ?? null,
  });
  sendSuccess(res, "Reimbursement paid", record);
});

export const rejectReimbursement = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? req.body?.organizationId);
  const record = await reimbursementService.recordFinanceDecision(organizationId, String(req.params.id), {
    decision: "reject",
    note: req.body?.note ?? null,
    by: req.body?.by ?? null,
  });
  sendSuccess(res, "Reimbursement refused", record);
});

// ── One-time payments finance pays directly ──────────────────────────────────

const oneTimeService = new OneTimeAdjustmentService();

/** Payments HR sent to finance to pay, waiting on them. */
/** ?status= — none: finance's queue (sent to finance, waiting); paid | rejected | all: finance's full record. */
export const listOneTimePayments = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId);
  const status = String(req.query.status ?? "with_finance");
  if (!(FINANCE_ONE_TIME_STATUSES as readonly string[]).includes(status)) {
    sendError(res, `status must be one of ${FINANCE_ONE_TIME_STATUSES.join(", ")}`, 400);
    return;
  }
  sendSuccess(res, "One-time payments retrieved", await oneTimeService.listForFinance(organizationId, status as FinanceOneTimeStatus));
});

/** Finance paid it: when, how, and its own reference. */
export const markOneTimePaymentPaid = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? req.body?.organizationId);
  const record = await oneTimeService.recordFinanceDecision(organizationId, String(req.params.id), {
    decision: "paid",
    paidOn: req.body?.paidOn ?? null,
    method: req.body?.method ?? null,
    reference: req.body?.reference ?? null,
    note: req.body?.note ?? null,
  });
  sendSuccess(res, "One-time payment paid", record);
});

export const rejectOneTimePayment = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? req.body?.organizationId);
  const record = await oneTimeService.recordFinanceDecision(organizationId, String(req.params.id), {
    decision: "reject",
    note: req.body?.note ?? null,
  });
  sendSuccess(res, "One-time payment rejected", record);
});

// ── Hiring requisitions that need accounts ───────────────────────────────────

const requisitionService = new JobRequisitionService();
const text = (v: unknown) => (typeof v === "string" ? v : "");

/** Requisitions HR approved that need accounts (HIRING_FINANCE_STEP=on), waiting on finance. */
export const listHiringRequisitions = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId);
  sendSuccess(res, "Hiring requisitions retrieved", await requisitionService.listForFinance(organizationId));
});

/** Finance agreed the budget: recruiting may start. */
export const approveHiringRequisition = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? req.body?.organizationId);
  const record = await requisitionService.recordFinanceDecision(organizationId, String(req.params.id), {
    decision: "approve",
    note: text(req.body?.note),
    by: text(req.body?.by),
  });
  sendSuccess(res, "Hiring requisition approved", record);
});

/** Finance refused it — with a note, which the raiser is shown. */
export const rejectHiringRequisition = asyncRoute(async (req, res) => {
  const organizationId = String(req.query.organizationId ?? req.body?.organizationId);
  const record = await requisitionService.recordFinanceDecision(organizationId, String(req.params.id), {
    decision: "reject",
    note: text(req.body?.note),
    by: text(req.body?.by),
  });
  sendSuccess(res, "Hiring requisition rejected", record);
});

const wallets = new WalletService();
const firstDays = new FirstDaysService();

/**
 * GET /integrations/wallet?email=&month=[&organizationId=] — somebody's wallet for another portal's My Wallet page and
 * dashboard card (2026-11-04: "the wallet on every portal"), found by the email they sign in there with. The same
 * figures HRMS's own wallet page shows. Read-only; month defaults to this one in Dubai.
 */
export const getWalletByEmail = asyncRoute(async (req, res) => {
  const email = String(req.query.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email)) { sendError(res, "email is required", 400); return; }
  const month = String(req.query.month ?? "") || new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" }).format(new Date()).slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) { sendError(res, "month must be YYYY-MM", 400); return; }
  const organizationId = String(req.query.organizationId ?? "").trim() || undefined;
  if (organizationId && !/^[a-f0-9]{24}$/i.test(organizationId)) { sendError(res, "organizationId is not a valid id", 400); return; }
  sendSuccess(res, "Wallet", await wallets.forEmail(email, month, organizationId));
});

/**
 * Whether somebody is in their first fifteen days, by the email they sign in
 * with — so another portal can turn red for them too (2026-11-06). `theme` is
 * "red" while it lasts and null otherwise; a portal needs nothing else.
 */
export const getFirstDaysByEmail = asyncRoute(async (req, res) => {
  const email = String(req.query.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email)) { sendError(res, "email is required", 400); return; }
  const organizationId = String(req.query.organizationId ?? "").trim() || undefined;
  if (organizationId && !/^[a-f0-9]{24}$/i.test(organizationId)) { sendError(res, "organizationId is not a valid id", 400); return; }
  sendSuccess(res, "First days", await firstDays.forEmail(email, organizationId));
});
