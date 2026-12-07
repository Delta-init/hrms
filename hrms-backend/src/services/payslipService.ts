import { Payslip } from "../models/Payslip.js";
import { Employee } from "../models/Employee.js";
import { Attendance } from "../models/Attendance.js";
import { Holiday } from "../models/Holiday.js";
import { LeaveRequest } from "../models/LeaveRequest.js";
import type { CreatePayslipInput, UpdatePayslipInput, LopOverrideInput } from "../validations/payslipValidation.js";
import { PayrollLopOverride } from "../models/PayrollLopOverride.js";
import { PayrollMute } from "../models/PayrollMute.js";
import { Reimbursement } from "../models/Reimbursement.js";
import { Overtime } from "../models/Overtime.js";
import type { PaginationQuery, IEmployee, IPayslipImport } from "../types/index.js";
import { Loan } from "../models/Loan.js";
import { buildPagination } from "../utils/response.js";
import { scoped, orgFilter, getOrgId } from "../utils/orgContext.js";
import { assertMonthEditable } from "./payrollBatchService.js";
import {
  computeLoanDeductions, recordLoanRepayments, reverseLoanRepayments, LOAN_DEDUCTION_PREFIX,
  SALARY_ADVANCE_LABEL, isRecoveryLine,
} from "./loanService.js";
import { computeOneTimeAdjustments, markOneTimeApplied, recordAdjustmentRecoveries, reverseAdjustmentRecoveries, releaseOneTimePayments } from "./oneTimeAdjustmentService.js";
import { OneTimeAdjustment } from "../models/OneTimeAdjustment.js";
import { computeReimbursements, markReimbursementsPaid, releaseReimbursements, REIMBURSE_PREFIX } from "./reimbursementService.js";
import { computeOvertime, markOvertimeApplied, releaseOvertime } from "./overtimeService.js";
import { resolveSalaryBreakup } from "./salaryStructureService.js";
import { getAttendancePenaltyPolicy, computeLatePenaltyDays, chargesUnrecorded } from "./attendancePenaltyService.js";
import { zonedTimeToUtc, DEFAULT_WORK_DAYS } from "../utils/schedule.js";
import { onePerDay } from "../utils/attendanceDay.js";
import { STANDARD_MONTH_DAYS, dayValue, dailyRate } from "../utils/payMonth.js";
import { policiesForUser, leaveLabel } from "./leavePolicyResolver.js";
import { holidayScope, workModeOfUser, scheduleIdOfUser } from "../utils/holidayScope.js";
import { employmentWindowFor, employmentWindows, employedOn, employedFraction, type EmploymentWindow } from "./employmentWindow.js";
import { parsePagination } from "../utils/query.js";
import { stillHere, hasLeftFilter } from "../utils/employeeStatus.js";
import { mapInOrder } from "../utils/concurrency.js";

/** How many employees the payroll screens work out at once — see mapInOrder. */
const PAYROLL_CONCURRENCY = 8;

const nextMonthOf = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
};

/** Who is muted for `month` — left out of its payroll on purpose — by employee id. */
async function mutesFor(month: string) {
  const rows = await PayrollMute.find(scoped({ month }))
    .populate({ path: "by", select: "name" })
    .lean<Array<{ employee: unknown; reason?: string; by?: { name?: string } | null; createdAt: Date }>>();
  return new Map(rows.map((r) => [String(r.employee), { reason: r.reason ?? "", by: r.by?.name ?? null, at: r.createdAt }]));
}

interface PayslipQuery extends PaginationQuery {
  employee?: string;
  month?: string;
}

const POP = [
  { path: "employee", select: "name employeeCode designation department salary currency" },
  { path: "issuedBy", select: "name email" },
];

function monthBounds(month: string) {
  const start = new Date(`${month}-01T00:00:00.000Z`);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  return { start, end };
}

/** Month bounds as local-midnight-UTC in the given timezone. */
function monthBoundsTz(month: string, tz: string) {
  const [y, m] = month.split("-").map(Number);
  const nm = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { start: zonedTimeToUtc(`${month}-01`, "00:00", tz), end: zonedTimeToUtc(`${nm}-01`, "00:00", tz) };
}


interface Line { label: string; amount: number }
/** The slice of a work schedule payroll reads. */
interface ScheduleShape {
  timeZone?: string;
  workDays?: number[];
}
interface Recovery { kind: "loan" | "adjustment"; ref: unknown; amount: number }

const r2 = (n: number) => Math.round(n * 100) / 100;

export const LOP_PREFIX = "Loss of Pay";
export const PENALTY_PREFIX = "Late Penalty";
export const EARLY_OUT_PENALTY_PREFIX = "Early-Out Penalty";

/**
 * How summary() read each day of a month, handed out for the wallet (2026-11-04) so its day-by-day view is the
 * payslip's own reading of attendance, never a second copy of these rules. Day keys are YYYY-MM-DD in `tz`.
 */
export interface SummaryTrace {
  tz: string;
  start: Date;
  end: Date;
  /** Today in `tz`. A day is not missed until it is over. */
  today: string;
  /** The schedule's working days inside the employment window. */
  working: Set<string>;
  holidays: Set<string>;
  /** Paid leave, the day → the leave's name. Half-day leave included. */
  paidLeave: Map<string, string>;
  /** Unpaid leave, the day → the leave's name. */
  unpaidLeave: Map<string, string>;
  /** Marked absent and not on unpaid leave. */
  absent: Set<string>;
  half: Set<string>;
  /** Half-day paid leave with nothing worked against the other half. */
  halfLeaveNoAttendance: Set<string>;
  /** Working days with no attendance, leave or holiday. */
  unrecorded: string[];
  /** Approved work-from-home days — paid only through a punch, so noted rather than counted. */
  wfh: Set<string>;
  policy: Awaited<ReturnType<typeof getAttendancePenaltyPolicy>>;
  /** Attendance costs them nothing (employee setting). */
  exempt: boolean;
}
// Early-out penalties are attendance lines too. Leaving them out meant the
// form's copy was kept on save and a fresh one added beside it.
const isAttendanceLine = (label: string) =>
  label.startsWith(LOP_PREFIX) || label.startsWith(PENALTY_PREFIX) || label.startsWith(EARLY_OUT_PENALTY_PREFIX);

type Sources = {
  oneTime?: { earnings: Line[]; deductions: Line[]; waived: Line[] };
  reimb?: { earnings: Line[] };
  ot?: { earnings: Line[] };
};

/**
 * Which of a payslip's lines the payslip works out for itself — loss of pay
 * and penalties, loan and advance instalments, waived items, and the one-time
 * items, reimbursements and overtime it took — as opposed to lines somebody
 * typed. By label, because the lines carry nothing else.
 *
 * The edit form used to send every line back as if typed. The server then
 * added the automatic ones again: a one-time deduction or an early-out penalty
 * appeared twice (Dhinesh, Anfas, Raghav in October 2026), and an edit to a
 * loan or loss-of-pay figure was silently replaced. Save now drops whatever
 * this says is automatic and rebuilds it, once.
 */
async function autoLines(
  record: { _id?: unknown; recoveries?: Array<{ kind: string; ref: unknown }> | null },
  fresh: Sources = {}
) {
  const adjIds = (record.recoveries ?? []).filter((r) => r.kind === "adjustment").map((r) => r.ref);
  const [taken, paid] = await Promise.all([
    adjIds.length ? OneTimeAdjustment.find({ _id: { $in: adjIds as never[] } }).select("label").lean() : Promise.resolve([]),
    record._id
      ? OneTimeAdjustment.find({ payslip: { $in: [record._id, String(record._id)] as never[] }, kind: "payment" }).select("label").lean()
      : Promise.resolve([]),
  ]);
  const deductionLabels = new Set([
    ...taken.map((a) => a.label),
    ...(fresh.oneTime?.deductions ?? []).map((l) => l.label),
    ...(fresh.oneTime?.waived ?? []).map((l) => l.label),
  ]);
  const earningLabels = new Set([...paid.map((a) => a.label), ...(fresh.oneTime?.earnings ?? []).map((l) => l.label)]);
  return {
    earning: (label: string) => label.startsWith(`${REIMBURSE_PREFIX}:`) || label.startsWith("Overtime (") || earningLabels.has(label),
    deduction: (label: string) =>
      isAttendanceLine(label) || isRecoveryLine(label) || label.includes("— waived") || deductionLabels.has(label),
  };
}

/** Local calendar day of an instant, as YYYY-MM-DD. */
function dayKey(date: Date | string, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(date));
}

/** Every local day a leave request covers, clipped to the month. */
function dayRange(from: Date, to: Date, start: Date, end: Date, tz: string): string[] {
  const a = new Date(Math.max(new Date(from).getTime(), start.getTime()));
  const b = new Date(Math.min(new Date(to).getTime(), end.getTime() - 1));
  const keys: string[] = [];
  const cur = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()));
  const last = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate()));
  while (cur <= last) { keys.push(dayKey(cur, tz)); cur.setUTCDate(cur.getUTCDate() + 1); }
  return keys;
}

/**
 * The month's working days as YYYY-MM-DD keys.
 *
 * Without a schedule this falls back to the same default leave uses, rather
 * than counting every calendar day. Treating Sundays as working days inflated
 * the month and made the two disagree about the same person.
 */
function workingDayKeys(month: string, workDays?: number[], employment?: EmploymentWindow): string[] {
  const days = workDays?.length ? workDays : DEFAULT_WORK_DAYS;
  const [y, m] = month.split("-").map(Number);
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const keys: string[] = [];
  for (let d = 1; d <= total; d++) {
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (!days.includes(dt.getUTCDay())) continue;
    const key = dt.toISOString().slice(0, 10);
    // Days either side of somebody's employment are not theirs to work. A
    // joiner mid-month owed attendance for the whole month before this.
    if (employment && !employedOn(employment, key)) continue;
    keys.push(key);
  }
  return keys;
}

/** Days in `month` that fall on the schedule's working weekdays. */
function countWorkingDays(month: string, workDays?: number[], employment?: EmploymentWindow): number {
  return workingDayKeys(month, workDays, employment).length;
}

/**
 * Loss of pay and late penalties, priced off a 30-day month.
 *
 * Thirty is a convention, not a count: it makes a day off cost the same in
 * February as in July. Pricing by the month's own length, or by its working
 * days, moved the value of one absent day around by up to a tenth with nothing
 * on the payslip to explain why.
 *
 * `salary` is contractual pay, deliberately not the gross. A day away costs a
 * day of salary; reimbursements and overtime paid in the same month are not
 * part of that, and counting them let a taxi claim raise the price of absence.
 */
function attendanceDeductions(
  summary: { lopDays: number; latePenaltyDays: number; earlyOutPenaltyDays: number },
  salary: number,
  /**
   * The most this month can lose — the payable gross, which is smaller than
   * `salary` for a joiner or a leaver. A day is still priced against the full
   * monthly salary; you simply cannot be docked more than you were owed. Without
   * this a three-day leaver came out at minus ten fils, because the month was
   * prorated over its own 31 days while a day off costs a flat thirtieth.
   */
  cap: number = salary
): Line[] {
  if (salary <= 0) return [];
  // Unrounded, and each total rounded once. Rounding the rate first turned
  // 100/30 into 3.33, so seven days cost 23.31 where the day counts said 23.33
  // — two fils, but enough that a payslip would not reconcile against its own
  // figures, and the residue on a part month read as an arbitrary number.
  const perDay = dayValue(salary);
  const lines: Line[] = [];
  if (summary.lopDays > 0) lines.push({ label: `${LOP_PREFIX} (${summary.lopDays}d)`, amount: r2(perDay * summary.lopDays) });
  if (summary.latePenaltyDays > 0) lines.push({ label: `${PENALTY_PREFIX} (${summary.latePenaltyDays}d)`, amount: r2(perDay * summary.latePenaltyDays) });
  if (summary.earlyOutPenaltyDays > 0) lines.push({ label: `${EARLY_OUT_PENALTY_PREFIX} (${summary.earlyOutPenaltyDays}d)`, amount: r2(perDay * summary.earlyOutPenaltyDays) });

  // Rounding the daily rate can still overshoot by pennies across a whole month.
  const total = lines.reduce((a, l) => a + l.amount, 0);
  if (total > cap && total > 0) {
    const scale = cap / total;
    for (const l of lines) l.amount = r2(l.amount * scale);
  }
  return lines;
}

/**
 * Fit the recoverable deductions into what the month can actually pay.
 *
 * Take-home is never allowed below zero. Anything scheduled that the pay can't
 * cover is simply not taken this month — one-time deductions keep their unpaid
 * remainder, and loans re-derive theirs from the schedule — so it comes off the
 * next payslip that has room. Previously the full instalment was deducted
 * regardless, producing a negative net pay and recording money as collected
 * that nobody had paid.
 *
 * Order matters: hand-entered lines (loss of pay, penalties) come off first
 * because they are reductions in earnings rather than debts and can't be
 * deferred. One-time items are recovered before loans — they are usually the
 * shorter-lived of the two.
 */
function allocateRecoveries(
  earnings: Line[],
  manualDeductions: Line[],
  adjustments: Array<Line & { adjustmentId: string }>,
  loanLines: Line[],
  repayments: Array<{ loanId: string; amount: number }>
): { lines: Line[]; recoveries: Recovery[]; deferred: number; taken: Array<{ kind: "loan" | "adjustment"; id: string; amount: number }> } {
  const gross = r2(earnings.reduce((a, l) => a + (l.amount || 0), 0));
  const manual = r2(manualDeductions.reduce((a, l) => a + (l.amount || 0), 0));

  if (manual > gross) {
    throw Object.assign(
      new Error(
        `Deductions of ${r2(manual)} exceed earnings of ${gross}. Reduce them — only loans and one-time deductions can be carried to next month.`
      ),
      { statusCode: 400 }
    );
  }

  let available = r2(gross - manual);
  const lines: Line[] = [];
  const recoveries: Recovery[] = [];
  const taken: Array<{ kind: "loan" | "adjustment"; id: string; amount: number }> = [];
  let deferred = 0;

  const consume = (kind: "loan" | "adjustment", id: string, label: string, want: number) => {
    const amount = r2(Math.min(want, available));
    if (amount > 0) {
      available = r2(available - amount);
      lines.push({ label, amount });
      recoveries.push({ kind, ref: id, amount });
      taken.push({ kind, id, amount });
    }
    deferred = r2(deferred + (want - amount));
  };

  for (const a of adjustments) consume("adjustment", a.adjustmentId, a.label, a.amount);
  loanLines.forEach((line, i) => {
    const id = repayments[i]?.loanId;
    if (id) consume("loan", id, line.label, line.amount);
  });

  return { lines, recoveries, deferred, taken };
}

/**
 * The employees a payroll run for `month` should cover.
 *
 * Everybody still on the books, plus anybody who left during the month. A
 * leaver's last month was falling through entirely: the run skipped every
 * terminated employee, and the full-and-final settlement on their resignation
 * pays gratuity, leave encashment and dues but never salary — so their final
 * month had no automatic path at all and someone had to remember to raise it by
 * hand. Nothing is paid twice: finalising a settlement consumes the
 * reimbursements, one-time items and loans it settles.
 *
 * A leaver is only included for months their employment actually touched, and
 * only when a last working day is on record. Without one there is no end to
 * their window, and they would come back in every run for ever.
 */
async function payrollRosterFilter(month: string): Promise<Record<string, unknown>> {
  const settled = (await settledFor(month)).map((s) => s.employee);
  const filter = await rosterBeforeSettlements(month);
  return settled.length ? { $and: [filter, { _id: { $nin: settled } }] } : filter;
}

/**
 * The people a final settlement already paid off by `month` (2026-11-30: "final settlement done … they will not [be
 * in] the payroll"): a one-time payment ticked "final settlement", paid by finance or still with finance, for this
 * month or an earlier one. The settlement pays their last days, so a payslip would pay them twice — payroll leaves them
 * out. One finance refused doesn't count.
 */
type SettledRow = { employee: unknown; amount: number; label: string; month: string; financeStatus: string; paymentRef?: string; paidOn?: Date | null };

async function settledFor(month: string): Promise<SettledRow[]> {
  const rows = await OneTimeAdjustment.find(scoped({
    finalSettlement: true, kind: "payment", payVia: "finance",
    financeStatus: { $in: ["paid", "with_finance"] }, month: { $lte: month },
  })).select("employee amount label month financeStatus paymentRef paidOn").sort({ month: 1 }).lean<SettledRow[]>();
  const byEmployee = new Map<string, SettledRow>();
  for (const r of rows) byEmployee.set(String(r.employee), r);
  return [...byEmployee.values()];
}

async function rosterBeforeSettlements(month: string): Promise<Record<string, unknown>> {
  const left = await Employee.find(scoped({ status: hasLeftFilter() })).select("_id joiningDate").lean();
  if (!left.length) return { status: stillHere() };

  const windows = await employmentWindows(left as never);
  const stillOwed = left
    .filter((e) => {
      const w = windows.get(String(e._id));
      return !!w?.to && employedFraction(w, month) > 0;
    })
    .map((e) => e._id);

  if (!stillOwed.length) return { status: stillHere() };
  return { $or: [{ status: stillHere() }, { _id: { $in: stillOwed } }] };
}

/** Credit the loans and one-time items with what the payslip actually took. */
async function applyRecoveries(
  alloc: { taken: Array<{ kind: "loan" | "adjustment"; id: string; amount: number }> },
  payslipId: string
) {
  const loans = alloc.taken.filter((t) => t.kind === "loan").map((t) => ({ loanId: t.id, amount: t.amount }));
  const adjustments = alloc.taken.filter((t) => t.kind === "adjustment").map((t) => ({ adjustmentId: t.id, amount: t.amount }));
  if (loans.length) await recordLoanRepayments(loans);
  if (adjustments.length) await recordAdjustmentRecoveries(adjustments, payslipId);
}

/** Hand back everything a payslip collected, before editing or deleting it. */
async function undoRecoveries(record: { _id?: unknown; recoveries?: Array<{ kind: string; ref: unknown; amount: number }> }) {
  const rows = record.recoveries ?? [];
  const loans = rows.filter((r) => r.kind === "loan").map((r) => ({ loanId: String(r.ref), amount: r.amount }));
  const adjustments = rows.filter((r) => r.kind === "adjustment").map((r) => ({ adjustmentId: String(r.ref), amount: r.amount }));
  if (loans.length) await reverseLoanRepayments(loans);
  if (adjustments.length) await reverseAdjustmentRecoveries(adjustments);

  // Reimbursements and overtime record which payslip paid them, so that link is
  // what gets undone. Left alone, a claim stayed paid against a payslip that no
  // longer existed and could never be claimed again.
  if (record._id) {
    await releaseReimbursements(String(record._id));
    await releaseOvertime(String(record._id));
    // A one-time payment is paid, never recovered, so it is not in recoveries
    // and needs releasing by payslip like the other two.
    await releaseOneTimePayments(String(record._id));
  }
}

/**
 * An advance the sheet deducts with nothing recorded in HRMS to set it
 * against. Named for where it came from, so nobody goes looking for it under
 * Advances or one-time payments — and still prefixed "Salary advance", so the
 * payroll totals and the salary-sheet export count it as one.
 */
export const SHEET_ADVANCE_LABEL = `${SALARY_ADVANCE_LABEL} (from salary sheet)`;
export const SHEET_OTHER_LABEL = "Other deduction";
const SHEET_LOAN_UNRECORDED = `${LOAN_DEDUCTION_PREFIX} (not on record)`;

/**
 * A payslip's lines from an imported salary-sheet row, rather than from
 * attendance and the loan schedule.
 *
 * The sheet's figures are final — loss of pay, loan, advance and other
 * deductions are taken exactly as written. What stays live is the money the
 * sheet has no column for: reimbursements, overtime and one-time payments are
 * listed on top of the sheet's basic, so one added later (by finance, say)
 * still reaches the payslip instead of disappearing into a fixed GROSS.
 *
 * Loan and advance amounts are credited to what the person actually owes,
 * oldest first, so balances move with what was deducted. Anything beyond what
 * is on record is still deducted — the sheet said so — as a plain line with
 * nothing to credit, and reported. A one-time deduction raised after the
 * import is taken on top of the sheet's advance, for the same reason as the
 * payments above.
 *
 * Reads only. The caller saves the payslip and then consumes `alloc` and the
 * ids, in the same order create() does.
 */
export async function buildImportedPayslip(employeeId: string, month: string, snap: IPayslipImport) {
  const warnings: string[] = [];
  const [oneTime, reimb, ot] = await Promise.all([
    computeOneTimeAdjustments(employeeId, month),
    computeReimbursements(employeeId, month),
    computeOvertime(employeeId, month),
  ]);

  const earnings: Line[] = [];
  if (snap.basic > 0) earnings.push({ label: "Basic", amount: r2(snap.basic) });
  earnings.push(...oneTime.earnings, ...reimb.earnings, ...ot.earnings);

  const fixed: Line[] = [];
  if (snap.lop > 0) fixed.push({ label: `${LOP_PREFIX} (${snap.lopDays}d)`, amount: r2(snap.lop) });

  // LOAN pays down loans; SALARY ADVANCE pays down advances first (they are
  // loans too, of kind "advance") and then one-time deductions.
  const loans = await Loan.find(scoped({ employee: employeeId, status: "active" })).sort({ disbursedDate: 1, createdAt: 1 });
  const loanLines: Line[] = [];
  const repayments: Array<{ loanId: string; amount: number }> = [];
  const creditLoans = (kind: "loan" | "advance", want: number) => {
    let left = r2(want);
    for (const loan of loans.filter((l) => (l.kind ?? "loan") === kind)) {
      if (left <= 0) break;
      const take = r2(Math.min(r2(loan.amount - loan.amountRepaid), left));
      if (take <= 0) continue;
      loanLines.push({
        label: kind === "advance" ? SALARY_ADVANCE_LABEL : `${LOAN_DEDUCTION_PREFIX}${loan.purpose ? ` (${loan.purpose})` : ""}`,
        amount: take,
      });
      repayments.push({ loanId: String(loan._id), amount: take });
      left = r2(left - take);
    }
    return left;
  };
  const loanLeft = creditLoans("loan", snap.loan);
  if (loanLeft > 0) {
    fixed.push({ label: SHEET_LOAN_UNRECORDED, amount: loanLeft });
    warnings.push(`Loan ${loanLeft} more than is owed on record — deducted as a plain line`);
  }

  const raisedSince = new Set(
    (await OneTimeAdjustment.find({ _id: { $in: oneTime.deductions.map((d) => d.adjustmentId) }, createdAt: { $gt: snap.at } })
      .select("_id").lean()).map((a) => String(a._id))
  );
  let advanceLeft = creditLoans("advance", r2(snap.advance + oneTime.deductions.filter((d) => raisedSince.has(d.adjustmentId)).reduce((a, d) => a + d.amount, 0)));
  const adjustments: Array<Line & { adjustmentId: string }> = [];
  for (const d of oneTime.deductions) {
    if (advanceLeft <= 0) break;
    const take = r2(Math.min(d.amount, advanceLeft));
    adjustments.push({ ...d, amount: take });
    advanceLeft = r2(advanceLeft - take);
  }
  if (advanceLeft > 0) {
    fixed.push({ label: SHEET_ADVANCE_LABEL, amount: advanceLeft });
    if (snap.advance > 0 && (oneTime.deductions.length || loans.some((l) => l.kind === "advance"))) {
      warnings.push(`Advance ${advanceLeft} more than is owed on record — deducted as "${SHEET_ADVANCE_LABEL}"`);
    } else if (snap.advance > 0) {
      warnings.push(`No advance recorded in HRMS — ${advanceLeft} deducted as "${SHEET_ADVANCE_LABEL}"`);
    }
  }
  if (snap.other > 0) fixed.push({ label: SHEET_OTHER_LABEL, amount: r2(snap.other) });

  const alloc = allocateRecoveries(earnings, fixed, adjustments, loanLines, repayments);
  if (alloc.deferred > 0) warnings.push(`${alloc.deferred} of loan/advance did not fit in this month's pay and was carried forward`);

  return {
    earnings,
    deductions: [...fixed, ...alloc.lines, ...oneTime.waived],
    alloc,
    ids: { oneTime: oneTime.ids, reimb: reimb.ids, ot: ot.ids },
    warnings,
  };
}

/** Save-side of buildImportedPayslip: credit loans/advances and mark paid what the slip paid. */
export async function consumeImported(built: Awaited<ReturnType<typeof buildImportedPayslip>>, payslipId: string) {
  await applyRecoveries(built.alloc, payslipId);
  if (built.ids.oneTime.length) await markOneTimeApplied(built.ids.oneTime, payslipId);
  if (built.ids.reimb.length) await markReimbursementsPaid(built.ids.reimb, payslipId);
  if (built.ids.ot.length) await markOvertimeApplied(built.ids.ot, payslipId);
}

export { undoRecoveries };

export class PayslipService {
  async create(input: CreatePayslipInput, issuerId: string) {
    // Refused once the month is with accounts: a new payslip appearing after
    // the handover is money finance never saw.
    await assertMonthEditable(input.month, "payslips");
    const emp = await Employee.findOne(scoped({ _id: input.employee }));
    if (!emp) throw Object.assign(new Error("Employee not found"), { statusCode: 404 });

    const existing = await Payslip.findOne(scoped({ employee: input.employee, month: input.month }));
    if (existing) throw Object.assign(new Error("A payslip already exists for this employee and month"), { statusCode: 409 });
    if (await PayrollMute.exists(scoped({ employee: input.employee, month: input.month }))) {
      throw Object.assign(new Error(`${emp.name} is muted for ${input.month} — no salary and no deductions. Unmute them first.`), { statusCode: 409 });
    }
    const settlement = (await settledFor(input.month)).find((s) => String(s.employee) === String(input.employee));
    if (settlement) {
      throw Object.assign(new Error(
        `${emp.name} was paid a final settlement (${settlement.label}${settlement.paymentRef ? `, ${settlement.paymentRef}` : ""}) — a payslip would pay them twice. ` +
        "Untick \"Final settlement\" on that payment under One-time if they should be paid here."
      ), { statusCode: 409 });
    }

    // Auto-derived lines are recomputed here rather than trusted from the form,
    // so a stale prefill can never double-count.
    const { lines: loanLines, repayments, waived: loanWaived } = await computeLoanDeductions(input.employee, input.month);
    // One-time payments (earnings) and deductions still owed for this month.
    const oneTime = await computeOneTimeAdjustments(input.employee, input.month);
    // Approved expense reimbursements paid out this month (earnings).
    const reimb = await computeReimbursements(input.employee, input.month);
    // Overtime worked, paid out this month (earnings).
    const ot = await computeOvertime(input.employee, input.month);
    const auto = await autoLines({}, { oneTime, reimb, ot });
    const userDeductions = (input.deductions ?? []).filter((d) => !auto.deduction(d.label));
    const earnings = [...(input.earnings ?? []).filter((e) => !auto.earning(e.label)), ...oneTime.earnings, ...reimb.earnings, ...ot.earnings];

    // Attendance applies itself, like loans and reimbursements do. Any lines the
    // form sent are dropped first so a stale prefill can't double them.
    // Loss of pay is a proportion of contractual salary — the resolved breakup,
    // not whatever sits in the earnings boxes. A bonus typed in for the month
    // was raising the price of a day off, and basing it on the breakup is also
    // what the payroll run and the salary register do, so all four paths now
    // put the same number on the screen.
    const att = await this.summary(input.employee, input.month);
    const attLines = attendanceDeductions(att, att.salary, att.proratedGross);
    const manual = [...userDeductions.filter((d) => !isAttendanceLine(d.label)), ...attLines];

    const alloc = allocateRecoveries(earnings, manual, oneTime.deductions, loanLines, repayments);
    // Zero-amount, informational — nothing collected against these; an
    // approved removal request forgave a one-time item outright, or a loan's
    // instalment is skipped for the month it names. Kept off `allocateRecoveries`
    // entirely so they never displace a real, still-owed line.
    const deductions = [...manual, ...alloc.lines, ...loanWaived, ...oneTime.waived];

    const { start } = monthBounds(input.month);
    const doc = new Payslip({
      ...input,
      earnings,
      deductions,
      // The attendance basis, stored rather than left inside a line label so
      // the figures can be checked and recomputed later.
      workingDays: input.workingDays ?? att.workingDays,
      paidDays: input.paidDays ?? att.paidDays,
      lopDays: input.lopDays ?? att.lopDays,
      recoveries: alloc.recoveries,
      deferred: alloc.deferred,
      organization: getOrgId(),
      monthDate: start,
      user: emp.user ?? null,
      currency: input.currency || emp.currency || "AED",
    });
    const status = input.status ?? "draft";
    doc.status = status;
    if (status === "issued" || status === "paid") { doc.issuedBy = issuerId as never; doc.issuedAt = new Date(); }
    if (status === "paid") doc.paidAt = new Date();
    await doc.save();

    // Credit only what the payslip could actually collect, now the slip exists.
    await applyRecoveries(alloc, String(doc._id));
    if (oneTime.ids.length) await markOneTimeApplied(oneTime.ids, String(doc._id));
    if (reimb.ids.length) await markReimbursementsPaid(reimb.ids, String(doc._id));
    if (ot.ids.length) await markOvertimeApplied(ot.ids, String(doc._id));
    return Payslip.findById(doc._id).populate(POP);
  }

  async list(query: PayslipQuery) {
    const { page, limit, skip } = parsePagination(query, 20, 200);

    const filter: Record<string, unknown> = { ...orgFilter() };
    if (query.employee) filter.employee = query.employee;
    if (query.month) filter.month = query.month;
    if (query.status) filter.status = query.status;

    const sortable = new Set(["month", "netPay", "grossPay", "status", "createdAt"]);
    const sortField = query.sortBy && sortable.has(query.sortBy) ? query.sortBy : "month";
    const sortDir = query.sortOrder === "asc" ? 1 : -1;

    const [records, total] = await Promise.all([
      Payslip.find(filter).populate(POP).sort({ [sortField]: sortDir }).skip(skip).limit(limit).lean(),
      Payslip.countDocuments(filter),
    ]);
    return { records, pagination: buildPagination(total, page, limit) };
  }

  async listMine(userId: string, query: PayslipQuery) {
    const { page, limit, skip } = parsePagination(query, 20, 200);
    const filter: Record<string, unknown> = { user: userId, status: { $in: ["issued", "paid"] } };
    if (query.month) filter.month = query.month;
    const [records, total] = await Promise.all([
      Payslip.find(filter).populate(POP).sort({ month: -1 }).skip(skip).limit(limit).lean(),
      Payslip.countDocuments(filter),
    ]);
    return { records, pagination: buildPagination(total, page, limit) };
  }

  async getById(id: string) {
    const record = await Payslip.findOne(scoped({ _id: id })).populate(POP);
    if (!record) throw Object.assign(new Error("Payslip not found"), { statusCode: 404 });
    return record;
  }

  /**
   * One payslip with each line marked automatic or typed, for the edit form —
   * which offers the typed ones as editable and shows the rest as they are.
   * An imported payslip's lines are all the sheet's.
   */
  async detail(id: string) {
    const record = await this.getById(id);
    const auto = await autoLines(record as never);
    const lines = record.toObject() as unknown as { earnings: Line[]; deductions: Line[] };
    return {
      ...lines,
      auto: {
        earnings: lines.earnings.map((l) => !!record.imported || auto.earning(l.label)),
        deductions: lines.deductions.map((l) => !!record.imported || auto.deduction(l.label)),
      },
    };
  }

  async update(id: string, input: UpdatePayslipInput, actorId: string) {
    const record = await Payslip.findOne(scoped({ _id: id }));
    if (!record) throw Object.assign(new Error("Payslip not found"), { statusCode: 404 });

    // Both months are checked: editing a locked slip is refused, and so is
    // moving an editable one into a month that has already gone to accounts.
    await assertMonthEditable(record.month, "a payslip");
    if (input.month !== undefined && input.month !== record.month) {
      await assertMonthEditable(input.month, "a payslip");
    }
    // Editing amounts re-derives loss of pay from attendance and loans from
    // their schedule, which would quietly replace the sheet's figures with
    // different ones. Status and notes can still change.
    if (record.imported && (input.earnings !== undefined || input.deductions !== undefined || input.month !== undefined)) {
      throw Object.assign(
        new Error("This payslip was imported from a salary sheet — correct the sheet and import it again, or move it back to not generated to have it calculated"),
        { statusCode: 400 }
      );
    }

    if (input.month !== undefined) { record.month = input.month; record.monthDate = monthBounds(input.month).start; }
    if (input.currency !== undefined) record.currency = input.currency;
    // Earnings or deductions changing means the recoverable amount changes too.
    // Hand back everything this slip collected and re-run the allocation, or the
    // loan balance drifts from what was actually paid — an edit used to leave the
    // original repayment credited on top of the new one.
    if (input.earnings !== undefined || input.deductions !== undefined) {
      // What was automatic on the slip as it stood, read before anything it
      // took is handed back — the payments it took are found by their link.
      const before = await autoLines(record as never);
      await undoRecoveries(record);

      const month = input.month ?? record.month;
      const employeeId = String(record.employee);

      // Everything automatic is worked out afresh, exactly as generating does,
      // and only the lines somebody typed are kept from the form.
      const [att, oneTime, reimb, ot, loans] = await Promise.all([
        this.summary(employeeId, month),
        computeOneTimeAdjustments(employeeId, month),
        computeReimbursements(employeeId, month),
        computeOvertime(employeeId, month),
        computeLoanDeductions(employeeId, month),
      ]);
      const now = await autoLines({}, { oneTime, reimb, ot });
      const isAutoEarning = (l: string) => before.earning(l) || now.earning(l);
      const isAutoDeduction = (l: string) => before.deduction(l) || now.deduction(l);

      const typedEarnings = ((input.earnings ?? record.earnings) as unknown as Line[]).filter((e) => !isAutoEarning(e.label));
      const earnings = [...typedEarnings, ...oneTime.earnings, ...reimb.earnings, ...ot.earnings];
      const typed = ((input.deductions ?? record.deductions) as unknown as Line[]).filter((d) => !isAutoDeduction(d.label));
      const manual = [...typed, ...attendanceDeductions(att, att.salary, att.proratedGross)];

      const { lines: loanLines, repayments, waived: loanWaived } = loans;
      const alloc = allocateRecoveries(earnings, manual, oneTime.deductions, loanLines, repayments);

      record.earnings = earnings as never;
      record.deductions = [...manual, ...alloc.lines, ...loanWaived, ...oneTime.waived] as never;
      record.workingDays = att.workingDays;
      record.paidDays = att.paidDays;
      record.lopDays = att.lopDays;
      record.recoveries = alloc.recoveries as never;
      record.deferred = alloc.deferred;
      await applyRecoveries(alloc, String(record._id));
      // Re-attached, as generating attaches them — handed back above, they
      // would otherwise have been paid again by next month's payslip.
      if (oneTime.ids.length) await markOneTimeApplied(oneTime.ids, String(record._id));
      if (reimb.ids.length) await markReimbursementsPaid(reimb.ids, String(record._id));
      if (ot.ids.length) await markOvertimeApplied(ot.ids, String(record._id));
    }
    if (input.workingDays !== undefined) record.workingDays = input.workingDays;
    if (input.paidDays !== undefined) record.paidDays = input.paidDays;
    if (input.lopDays !== undefined) record.lopDays = input.lopDays;
    if (input.notes !== undefined) record.notes = input.notes ?? undefined;

    if (input.status !== undefined && input.status !== record.status) {
      record.status = input.status;
      if ((input.status === "issued" || input.status === "paid") && !record.issuedAt) {
        record.issuedBy = actorId as never;
        record.issuedAt = new Date();
      }
      if (input.status === "paid") record.paidAt = new Date();
    }

    await record.save();
    return Payslip.findById(id).populate(POP);
  }

  /**
   * Rebuild one payslip from its sources, after something it depends on changed.
   *
   * Needed because a payslip is not a document somebody typed — it is the
   * output of salary structure, attendance, loans, reimbursements, overtime and
   * one-time adjustments, and adding an adjustment to a month that already has
   * payslips means every one of those has to be reconsidered together.
   *
   * In particular, adding money can change deductions. `allocateRecoveries`
   * only takes what a month can afford and parks the rest in `deferred`, so a
   * bonus can make a loan instalment collectable that last time was carried
   * forward. Anyone expecting "net pay rises by the amount added" will be wrong
   * some of the time, which is exactly why the caller is handed back what
   * actually happened rather than being left to assume.
   *
   * Everything derivable is derived again. An earnings line that matches none
   * of the sources is assumed to be one somebody typed by hand and is kept —
   * the failure mode is a line preserved that could have been dropped, never
   * money silently disappearing from a payslip.
   */
  async recompute(payslipId: string) {
    const record = await Payslip.findOne(scoped({ _id: payslipId }));
    if (!record) throw Object.assign(new Error("Payslip not found"), { statusCode: 404 });

    const employeeId = String(record.employee);
    const month = record.month;
    const before = { gross: record.grossPay, deductions: record.totalDeductions, net: record.netPay };

    // Hand back everything this slip had collected or consumed, so the sources
    // below report what is genuinely outstanding rather than what is left over.
    await undoRecoveries(record);

    // An imported payslip is rebuilt from its sheet row, not from attendance:
    // the sheet's figures stay, and whatever changed around them (a finance
    // adjustment, most often) is added on top.
    if (record.imported) {
      const built = await buildImportedPayslip(employeeId, month, record.imported as IPayslipImport);
      record.earnings = built.earnings as never;
      record.deductions = built.deductions as never;
      record.recoveries = built.alloc.recoveries as never;
      record.deferred = built.alloc.deferred;
      await record.save();
      await consumeImported(built, String(record._id));
      return {
        payslipId: String(record._id),
        employeeId,
        before,
        after: { gross: record.grossPay, deductions: record.totalDeductions, net: record.netPay },
        deferred: record.deferred ?? 0,
      };
    }

    const att = await this.summary(employeeId, month);
    const oneTime = await computeOneTimeAdjustments(employeeId, month);
    const reimb = await computeReimbursements(employeeId, month);
    const ot = await computeOvertime(employeeId, month);
    const { lines: loanLines, repayments, waived: loanWaived } = await computeLoanDeductions(employeeId, month);

    const structureEarnings = att.earnings ?? [{ label: "Basic", amount: att.salary || 0 }];
    const derived = [...structureEarnings, ...oneTime.earnings, ...reimb.earnings, ...ot.earnings];
    const derivedLabels = new Set(derived.map((l) => l.label));
    const handTyped = (record.earnings as unknown as Line[]).filter((l) => !derivedLabels.has(l.label));
    const earnings = [...derived, ...handTyped];

    const structureDeductions = (att.structureDeductions ?? []) as Line[];
    const manual = [...structureDeductions, ...attendanceDeductions(att, att.salary, att.proratedGross)];

    const alloc = allocateRecoveries(earnings, manual, oneTime.deductions, loanLines, repayments);

    record.earnings = earnings as never;
    record.deductions = [...manual, ...alloc.lines, ...loanWaived, ...oneTime.waived] as never;
    record.workingDays = att.workingDays;
    record.paidDays = att.paidDays;
    record.lopDays = att.lopDays;
    record.recoveries = alloc.recoveries as never;
    record.deferred = alloc.deferred;
    await record.save();

    // Re-consume every source, in the same order create() does. Missing any one
    // of these leaves an item marked outstanding while its money sits in a
    // payslip, and it would be paid a second time next month.
    await applyRecoveries(alloc, String(record._id));
    if (oneTime.ids.length) await markOneTimeApplied(oneTime.ids, String(record._id));
    if (reimb.ids.length) await markReimbursementsPaid(reimb.ids, String(record._id));
    if (ot.ids.length) await markOvertimeApplied(ot.ids, String(record._id));

    return {
      payslipId: String(record._id),
      employeeId,
      before,
      after: { gross: record.grossPay, deductions: record.totalDeductions, net: record.netPay },
      /** Scheduled recovery this month still could not afford. */
      deferred: record.deferred ?? 0,
    };
  }

  /**
   * Accounts' own additions and deductions put on a payslip HR has handed over — and nothing else moved (the user,
   * 2026-12-07: "freeze it").
   *
   * Until now accounts' items went through recompute(), which works the whole payslip out again from attendance, the
   * salary structure and the loan book as they are that day. So adding a commission also changed the loss of pay,
   * dropped a deduction HR had typed, or collected an advance — a payslip HR had issued, and finance had sometimes
   * already paid, said something else afterwards (2026-12-04: 17 of November's 93; 2026-12-07: somebody paid 2,500
   * whose payslip then read 2,033.33).
   *
   * Here the payslip is taken as it stands. Accounts' lines come off it and go back on as their items now say:
   * every addition whole; each deduction, oldest first, as far as the pay left can cover and never below zero — the
   * rest stays owed on the item, as before. Every other line, the days, and what was carried forward stay exactly as
   * HR handed them over.
   *
   * `removed` is an item accounts just withdrew: its row is already gone, so its line is found by what it was.
   */
  async applyFinanceItems(payslipId: string, removed?: { id: string; kind: "payment" | "deduction"; label: string; amount: number }) {
    const record = await Payslip.findOne(scoped({ _id: payslipId }));
    if (!record) throw Object.assign(new Error("Payslip not found"), { statusCode: 404 });

    const employeeId = String(record.employee);
    const before = { gross: record.grossPay, deductions: record.totalDeductions, net: record.netPay };
    const items = await OneTimeAdjustment.find(scoped({ employee: employeeId, month: record.month, source: "finance", waived: { $ne: true } })).sort({ createdAt: 1 });
    const mine = new Set(items.map((i) => String(i._id)));
    if (removed) mine.add(removed.id);

    const earnings = (record.earnings as unknown as Line[]).map((l) => ({ label: l.label, amount: l.amount }));
    const deductions = (record.deductions as unknown as Line[]).map((l) => ({ label: l.label, amount: l.amount }));
    /** One line off: the one with this label and amount, else the one with this label. */
    const takeOff = (lines: Line[], label: string, amount: number) => {
      let at = lines.findIndex((l) => l.label === label && Math.abs(l.amount - amount) < 0.005);
      if (at === -1) at = lines.findIndex((l) => l.label === label);
      if (at !== -1) lines.splice(at, 1);
    };

    // Accounts' lines come off. An addition has a line once this payslip has taken it; a deduction, for what this
    // payslip recovered of it.
    const isThis = (p: unknown) => String(p ?? "") === String(record._id);
    for (const it of items) if (it.kind === "payment" && it.applied && isThis(it.payslip)) takeOff(earnings, it.label, it.amount);
    if (removed?.kind === "payment") takeOff(earnings, removed.label, removed.amount);
    const labelOf = new Map(items.map((i) => [String(i._id), i.label]));
    if (removed) labelOf.set(removed.id, removed.label);
    const kept: Recovery[] = [];
    const handedBack: Array<{ adjustmentId: string; amount: number }> = [];
    for (const r of (record.recoveries ?? []) as unknown as Recovery[]) {
      if (r.kind === "adjustment" && mine.has(String(r.ref))) {
        takeOff(deductions, labelOf.get(String(r.ref)) ?? "", r.amount);
        handedBack.push({ adjustmentId: String(r.ref), amount: r.amount });
      } else kept.push({ kind: r.kind, ref: r.ref, amount: r.amount });
    }

    // …and go back on as the items say now.
    const payments = items.filter((i) => i.kind === "payment" && i.payVia !== "finance");
    for (const it of payments) earnings.push({ label: it.label, amount: it.amount });
    const gross = r2(earnings.reduce((a, l) => a + (l.amount || 0), 0));
    let available = r2(gross - deductions.reduce((a, l) => a + (l.amount || 0), 0));
    if (available < -0.005) {
      throw Object.assign(
        new Error("Without this the payslip's deductions would be more than its pay. Take a deduction off first, or ask HR to change the payslip."),
        { statusCode: 409 }
      );
    }
    const taken: Array<{ adjustmentId: string; amount: number }> = [];
    const back = new Map<string, number>();
    for (const h of handedBack) back.set(h.adjustmentId, r2((back.get(h.adjustmentId) ?? 0) + h.amount));
    for (const it of items.filter((i) => i.kind === "deduction")) {
      const id = String(it._id);
      // What it still wants once this payslip's own share is handed back: other months' recoveries stay theirs.
      const want = r2(it.amount - Math.max(0, (it.appliedAmount ?? 0) - (back.get(id) ?? 0)));
      const amount = r2(Math.min(Math.max(0, want), Math.max(0, available)));
      if (amount <= 0) continue;
      available = r2(available - amount);
      deductions.push({ label: it.label, amount });
      kept.push({ kind: "adjustment", ref: id, amount });
      taken.push({ adjustmentId: id, amount });
    }

    record.earnings = earnings as never;
    record.deductions = deductions as never;
    record.recoveries = kept as never;
    await record.save();

    // The items' own books: this payslip's old share handed back (a withdrawn item's row is gone, and is skipped),
    // then what it takes now.
    if (handedBack.length) await reverseAdjustmentRecoveries(handedBack);
    if (taken.length) await recordAdjustmentRecoveries(taken, String(record._id));
    if (payments.length) await markOneTimeApplied(payments.map((p) => String(p._id)), String(record._id));

    return {
      payslipId: String(record._id),
      employeeId,
      before,
      after: { gross: record.grossPay, deductions: record.totalDeductions, net: record.netPay },
      deferred: record.deferred ?? 0,
    };
  }

  /**
   * Move a selection of payslips to one status. Only the status moves — the
   * amounts and everything recovered against them are left alone, so this is
   * safe to run over a whole month at once.
   *
   * "paid" is deliberately not on offer. Marking somebody paid is a statement
   * that money left a bank account, and that happens in the accounts system —
   * it arrives here over the integration, at the end of the handover. Letting
   * HR set it directly would make the whole three-step flow optional, and the
   * first sign of trouble would be a payslip saying paid with nothing sent.
   */
  async bulkSetStatus(ids: string[], status: "draft" | "issued") {
    const records = await Payslip.find(scoped({ _id: { $in: ids } })).select("month").lean();
    for (const month of new Set(records.map((r) => r.month))) {
      await assertMonthEditable(month, "payslip statuses");
    }
    const result = await Payslip.updateMany(scoped({ _id: { $in: ids } }), { $set: { status } });
    return { message: `${result.modifiedCount} payslip(s) marked ${status}`, matched: result.matchedCount, modified: result.modifiedCount };
  }

  /**
   * Delete a selection, returning each to "not generated".
   *
   * One at a time rather than deleteMany: every slip has to hand back what it
   * collected against loans and adjustments first, and that is per-record work.
   */
  async bulkRemove(ids: string[]) {
    const records = await Payslip.find(scoped({ _id: { $in: ids } }));
    for (const month of new Set(records.map((r) => r.month))) {
      await assertMonthEditable(month, "payslips");
    }
    for (const record of records) {
      await undoRecoveries(record);
      await Payslip.deleteOne({ _id: record._id });
    }
    return { message: `${records.length} payslip(s) reverted to not generated`, deleted: records.length };
  }

  async remove(id: string) {
    const record = await Payslip.findOne(scoped({ _id: id }));
    if (!record) throw Object.assign(new Error("Payslip not found"), { statusCode: 404 });
    await assertMonthEditable(record.month, "a payslip");
    // Deleting a payslip un-collects its recoveries; leaving them credited made
    // loans look repaid by a slip that no longer exists.
    await undoRecoveries(record);
    await Payslip.deleteOne({ _id: record._id });
    return { message: "Payslip deleted successfully" };
  }

  /** Attendance/leave summary for a month — used to prefill LOP + a Basic line. */
  /**
   * `sources`, when passed, is handed the one-time, reimbursement and overtime
   * figures this already reads — the run preview and the register need them
   * too, and asking again tripled those queries for every employee.
   */
  async summary(
    employeeId: string,
    month: string,
    sources?: {
      oneTime?: Awaited<ReturnType<typeof computeOneTimeAdjustments>>;
      reimb?: Awaited<ReturnType<typeof computeReimbursements>>;
      ot?: Awaited<ReturnType<typeof computeOvertime>>;
    },
    /** Handed how each day was read, for the wallet — see SummaryTrace. Changes no figure. */
    trace?: Partial<SummaryTrace>
  ) {
    const emp = await Employee.findOne(scoped({ _id: employeeId }))
      .populate({ path: "user", select: "workSchedule", populate: { path: "workSchedule", select: "timeZone workDays" } })
      .populate({ path: "workSchedule", select: "timeZone workDays" })
      .lean<IEmployee & {
        user?: { _id?: unknown; workSchedule?: ScheduleShape } | null;
        workSchedule?: ScheduleShape | null;
      }>();
    if (!emp) throw Object.assign(new Error("Employee not found"), { statusCode: 404 });
    // Named `employment`: `window` is a DOM global here and would type-check
    // against that instead of failing.
    const employment = await employmentWindowFor(emp as never);

    // Bound the month in the employee's timezone so local days at the month
    // edges bucket correctly (attendance is stored as local-midnight-UTC).
    // A schedule can hang off either record. It is set on the employee from the
    // employee form and on the user from the user form, and reading only the
    // latter meant a schedule assigned the obvious way was ignored — every
    // calendar day counted as a working day, weekends included.
    const schedule = emp.user?.workSchedule ?? emp.workSchedule ?? null;
    const tz = schedule?.timeZone || "Asia/Dubai";
    const workDays = schedule?.workDays;
    const { start, end } = monthBoundsTz(month, tz);

    // Active-loan instalments that will be deducted from this payslip, plus
    // any zero-amount "waived" line for one an approved request skips —
    // merged in here so every reader downstream (this preview, the payroll
    // list, the salary register) shows it without asking each one to know.
    const { lines: loanLinesRaw, waived: loanWaivedRaw } = await computeLoanDeductions(employeeId, month);
    const loanDeductions = [...loanLinesRaw, ...loanWaivedRaw];
    // Salary breakup in force: a structure assignment if one exists, else a
    // single Basic = the salary from any effective-dated increment (resolved
    // internally by resolveSalaryBreakup, which also lets a later increment
    // override an assignment's frozen Basic). `salary` (the gross of all
    // earnings) is the LOP base.
    const breakup = await resolveSalaryBreakup(employeeId, month, emp.salary ?? 0);

    // A monthly salary buys a whole month. Somebody who joined on the 20th, or
    // left on the 8th, has not had one, and paying the full amount and then
    // docking the days they were absent could never reach the right figure —
    // loss of pay can only charge days inside their window, so a leaver kept
    // most of a month's pay for a week on the books. The contractual figures
    // are cut to the part of the month that was theirs.
    //
    // `salary` deliberately stays the full monthly gross: it is what a day is
    // priced against, and a missed day costs a full day whether or not the
    // month was a whole one.
    const employedShare = employedFraction(employment, month);
    const cut = (lines: Line[]) => lines.map((l) => ({ ...l, amount: r2(l.amount * employedShare) }));
    const earnings = employedShare < 1 ? cut(breakup.earnings) : breakup.earnings;
    const structureDeductions = employedShare < 1 ? cut(breakup.deductions) : breakup.deductions;

    // Lines the payslip will pick up on its own — reimbursements, overtime and
    // one-time items. Reported so the form can preview the figure it is going
    // to produce: without them it showed a net pay lower than the payslip it
    // then created, because the server adds these after the form is submitted.
    const [reimb, ot, oneTime] = await Promise.all([
      computeReimbursements(employeeId, month),
      computeOvertime(employeeId, month),
      computeOneTimeAdjustments(employeeId, month),
    ]);
    if (sources) Object.assign(sources, { reimb, ot, oneTime });

    const base = {
      present: 0, late: 0, half: 0, absent: 0, earlyOut: 0, unpaidLeaveDays: 0, lopDays: 0,
      latePenaltyDays: 0, earlyOutPenaltyDays: 0,
      /** What attendance alone came to — kept beside lopDays when HR has set its own figure. */
      attendanceLopDays: 0,
      lopOverride: null as null | { days: number; reason: string; by: string | null; at: Date },
      /** Approved leave falling on working days — paid, and holidays likewise. */
      paidLeaveDays: 0, holidayDays: 0,
      /** A half-day leave's other half, where nothing was worked against it either. */
      halfLeaveNoAttendanceDays: 0,
      salary: breakup.gross,
      earnings,
      structureDeductions,
      structureName: breakup.structureName,
      /** Contractual gross cut to the part of the month they were employed. */
      proratedGross: r2(earnings.reduce((t, l) => t + l.amount, 0)),
      /** 1 unless they joined or left mid-month. Reported so the form can say so. */
      employedShare,
      employment,
      // The month's own currency: an increment can move someone from INR to
      // AED, and a payslip before that month must stay in the old one.
      currency: breakup.currency || emp.currency || "AED", loanDeductions,
      // Read-only: the payslip re-derives all of these, so sending them back
      // with the form would count them twice.
      autoEarnings: [...oneTime.earnings, ...reimb.earnings, ...ot.earnings],
      autoDeductions: [...loanDeductions, ...oneTime.deductions.map((d) => ({ label: d.label, amount: d.amount })), ...oneTime.waived],
      workingDays: 0,
      paidDays: 0,
      /** Days of salary this month is worth for them — 30, or their share of it. */
      salaryDays: 0,
      recordedDays: 0,
      unrecordedDays: 0,
      unrecordedFutureDays: 0,
      // Whether those days cost pay. The form warns very differently either way.
      unrecordedDaysUnpaid: false,
      /** How many of them were charged: past days, from the date the rule counts from. */
      unrecordedChargedDays: 0,
    };
    const userId = emp.user?._id ?? null;
    if (!userId) return base;

    const [att, approvedLeave, anyApproved, holidays] = await Promise.all([
      // One record per day — the one changed last. Two records for one day
      // (a punch and the correction filed under another zone) were both
      // counted, and the corrected half day still cost half a day's pay.
      Attendance.find({ user: userId, date: { $gte: start, $lt: end } })
        .select("status date timeZone localDay createdAt updatedAt").lean().then(onePerDay),
      LeaveRequest.find({ user: userId, status: "approved", startDate: { $lt: end }, endDate: { $gte: start } }).select("type days startDate endDate halfDay").lean(),
      // Any approved leave counts as accounted for, paid or not — the day is
      // explained, which is what the coverage check is asking about.
      LeaveRequest.find({ user: userId, status: "approved", startDate: { $lt: end }, endDate: { $gte: start } }).select("type startDate endDate").lean(),
      // This person's calendar, not the organisation's — a Kerala holiday must
      // not pay a Dubai employee for a day they worked.
      Holiday.find({
        ...orgFilter(),
        date: { $gte: start, $lt: end },
        ...(await holidayScope(await workModeOfUser(userId), await scheduleIdOfUser(userId))),
      }).select("date").lean(),
    ]);

    /**
     * Work from home is not leave from work, so it pays nothing by itself.
     *
     * An approved work-from-home day only lets an office employee clock in
     * from their own device that day; the day is paid by that punch, under the
     * same late, early and half-day rules as any other. With no punch it is a
     * day with nothing recorded, and charged as one where the organisation
     * charges those (2026-11-12). The day still comes out of their allowance.
     */
    const wfhDays = new Set(approvedLeave.filter((l) => l.type === "wfh").flatMap((l) => dayRange(l.startDate, l.endDate, start, end, tz)));
    const unpaid = approvedLeave.filter((l) => l.type !== "wfh");
    const anyLeave = anyApproved.filter((l) => l.type !== "wfh");

    // Build day-level sets so a day that is both absent and on unpaid leave
    // counts once (LOP is not double-counted).
    const lopFull = new Set<string>();
    const halfSet = new Set<string>();
    // Real presence, in any form — a half-day leave's other half is only
    // theirs to lose against days that are not in here.
    const attendedKeys = new Set<string>();
    for (const a of att) {
      // Local calendar day of the record, aligned with leave's YYYY-MM-DD.
      const key = new Intl.DateTimeFormat("en-CA", { timeZone: a.timeZone || tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(a.date));
      if (a.status === "present") { base.present++; attendedKeys.add(key); }
      else if (a.status === "late") { base.late++; attendedKeys.add(key); }
      else if (a.status === "early_out") { base.earlyOut++; attendedKeys.add(key); }
      else if (a.status === "half_day") { base.half++; halfSet.add(key); attendedKeys.add(key); }
      else if (a.status === "absent") { base.absent++; lopFull.add(key); }
    }
    // Which leave types cost pay is the policy's decision, not the type name:
    // an organization may run casual leave paid or unpaid. Falls back to the
    // literal "unpaid" type where nothing is configured yet.
    const policies = await policiesForUser(userId);
    const paidByType = new Map(policies.map((p) => [p.type, p.paid]));
    const isUnpaidLeave = (type: string) =>
      paidByType.size ? paidByType.get(type) === false : type === "unpaid";

    // A half-day *unpaid* leave with nothing worked against its other half
    // already lands on the right total the existing way: the whole day in
    // lopFull prices at a full day, which is exactly what 0.5 (the leave
    // itself, already unpaid) plus 0.5 (the uncovered other half) comes to —
    // so that side is left untouched below. It is a half-day *paid* leave
    // with no attendance that under-charges today: the whole day currently
    // reads as covered, when only half of it is. That half is tracked apart
    // from a full day's leave, which already is — see the paid loop below.
    const halfLeaveNoAttendance = new Set<string>();
    const otherHalfUncovered = (k: string, halfDay?: boolean) => !!halfDay && !attendedKeys.has(k) && !lopFull.has(k);

    const unpaidLeave = unpaid.filter((l) => isUnpaidLeave(l.type));
    // Which leave each day was, for the trace. Read nowhere else.
    const leaveName = new Map(policies.map((p) => [p.type, p.label]));
    const unpaidLeaveOn = new Map<string, string>();
    const paidLeaveOn = new Map<string, string>();
    for (const l of unpaidLeave) {
      for (const k of dayRange(l.startDate, l.endDate, start, end, tz)) {
        lopFull.add(k);
        unpaidLeaveOn.set(k, leaveLabel(l.type, leaveName.get(l.type)));
      }
    }
    base.unpaidLeaveDays = unpaidLeave.reduce((s, l) => s + (l.days || 0), 0);

    // Paid leave and non-working days never cost pay, so they are removed before
    // counting: only a working day the employee was neither present for nor
    // excused from reduces the salary.
    const paidLeaveDays = new Set<string>();
    for (const l of unpaid) {
      if (isUnpaidLeave(l.type)) continue;
      for (const k of dayRange(l.startDate, l.endDate, start, end, tz)) {
        if (otherHalfUncovered(k, l.halfDay)) halfLeaveNoAttendance.add(k);
        else paidLeaveDays.add(k);
        paidLeaveOn.set(k, leaveLabel(l.type, leaveName.get(l.type)));
      }
    }
    const holidayDays = new Set(holidays.map((h) => dayKey(h.date, tz)));
    const workingSet = new Set(workingDayKeys(month, workDays, employment));
    const chargeable = (k: string) => workingSet.has(k) && !paidLeaveDays.has(k) && !holidayDays.has(k);
    // Only the working days of it — leave spanning a weekend is not two days
    // off work — so the figure sits beside "present" and "half day" and adds up.
    base.paidLeaveDays = [...paidLeaveDays].filter((k) => workingSet.has(k)).length;
    base.holidayDays = [...holidayDays].filter((k) => workingSet.has(k)).length;

    let halfCount = 0;
    for (const k of halfSet) if (!lopFull.has(k) && chargeable(k)) halfCount++;
    // Same working-day/holiday filter as everywhere else here — a half-day
    // leave landing on a weekend was never going to cost anything either.
    const halfLeaveNoAttendanceChargeable = [...halfLeaveNoAttendance].filter((k) => workingSet.has(k) && !holidayDays.has(k));
    base.halfLeaveNoAttendanceDays = halfLeaveNoAttendanceChargeable.length;
    base.lopDays = Math.round(
      ([...lopFull].filter(chargeable).length + halfCount * 0.5 + halfLeaveNoAttendanceChargeable.length * 0.5) * 100
    ) / 100;

    // Repeated lateness beyond the org's configured grace converts into a
    // separate half-day-equivalent deduction (kept apart from absence-driven LOP).
    const penaltyPolicy = await getAttendancePenaltyPolicy();
    base.latePenaltyDays = computeLatePenaltyDays(base.late, penaltyPolicy);
    // Same policy, same shape, counted apart from lateness — leaving early
    // repeatedly is its own habit, not a second way of being late.
    base.earlyOutPenaltyDays = computeLatePenaltyDays(base.earlyOut, penaltyPolicy);

    // Working days come from the schedule's week pattern; without one every day
    // of the month counts, which is the honest answer when nobody has said
    // which days this person is expected to work.
    base.workingDays = countWorkingDays(month, workDays, employment);

    // Working days nothing accounts for — no attendance, no approved leave, no
    // holiday. A payslip is only as good as its attendance coverage, and one
    // record in a 31-day month should not read the same as a full one.
    const accounted = new Set<string>();
    for (const a of att) accounted.add(dayKey(a.date, a.timeZone || tz));
    for (const h of holidays) accounted.add(dayKey(h.date, tz));
    for (const l of anyLeave) for (const k of dayRange(l.startDate, l.endDate, start, end, tz)) accounted.add(k);

    const workingKeys = workingDayKeys(month, workDays, employment);
    const unrecordedKeys = workingKeys.filter((k) => !accounted.has(k));
    base.unrecordedDays = unrecordedKeys.length;
    base.recordedDays = workingKeys.length - base.unrecordedDays;

    // Days still to come are counted and shown — the payslip covers the whole
    // month, and the form has to be able to say how much of it has not happened
    // — but they are never charged for. Today included: a day is not missed
    // until it is over, and somebody who clocks in this afternoon would
    // otherwise have been docked for it this morning.
    const today = dayKey(new Date(), tz);
    base.unrecordedFutureDays = unrecordedKeys.filter((k) => k >= today).length;

    // Only docked when the organization has said attendance is mandatory, and
    // then only for days that have actually passed. Charging the whole month on
    // its first day took a month's pay off everyone for not yet having worked
    // it — which is what a payslip generated mid-month used to do.
    // From the date it counts from, when one is set — so switching it on does
    // not reach back over a month's gaps. See chargesUnrecorded().
    base.unrecordedDaysUnpaid = penaltyPolicy.unrecordedDaysUnpaid;
    const chargeableUnrecorded = unrecordedKeys.filter((k) => k < today && chargesUnrecorded(penaltyPolicy, k)).length;
    base.unrecordedChargedDays = chargeableUnrecorded;
    if (chargeableUnrecorded > 0) {
      base.lopDays = Math.round((base.lopDays + chargeableUnrecorded) * 100) / 100;
    }

    // Full salary regardless of what the figures above came to — the
    // attendance history itself is left untouched (present/late/absent
    // counts above are real), only its cost is switched off. Applied last,
    // after every other deduction path above, so nothing computed earlier
    // can slip past it.
    if (emp.attendanceExempt) {
      base.lopDays = 0;
      base.latePenaltyDays = 0;
      base.earlyOutPenaltyDays = 0;
    }

    if (trace) {
      Object.assign(trace, {
        tz, start, end, today,
        working: workingSet,
        holidays: holidayDays,
        paidLeave: paidLeaveOn,
        unpaidLeave: unpaidLeaveOn,
        absent: new Set([...lopFull].filter((k) => !unpaidLeaveOn.has(k))),
        half: halfSet,
        halfLeaveNoAttendance,
        unrecorded: unrecordedKeys,
        wfh: wfhDays,
        policy: penaltyPolicy,
        exempt: !!emp.attendanceExempt,
      } satisfies SummaryTrace);
    }

    // HR's own figure for the month, where one was set — after everything
    // above, exemption included, because it is a decision about this month in
    // particular. Every payroll path reads attendance through here, so the run
    // row, the generate dialog, a draft edit and a recalculation all follow it.
    base.attendanceLopDays = base.lopDays;
    const override = await PayrollLopOverride.findOne(scoped({ employee: employeeId, month }))
      .populate({ path: "by", select: "name" })
      .lean<{ days: number; reason: string; by?: { name?: string } | null; updatedAt: Date } | null>();
    if (override) {
      base.lopDays = override.days;
      base.lopOverride = { days: override.days, reason: override.reason, by: override.by?.name ?? null, at: override.updatedAt };
    }

    // Counted against the thirty days the salary buys, not against the working
    // days alone. Rest days and holidays are paid — nothing ever docks them —
    // so leaving them out of the count made it disagree with the money beside
    // it: somebody on 100 taking home 25 read as "paid days 3.5 of 26", which
    // works out at 13.46. Against thirty it reads 7.5, which is the 25.
    base.salaryDays = r2(employedShare * STANDARD_MONTH_DAYS);
    base.paidDays = Math.max(0, r2(base.salaryDays - base.lopDays));

    // Everything the payslip will deduct on its own, now the attendance figures
    // are final. The form has no rows for these — they are derived on create —
    // so without them the preview quietly under-reported the deductions and
    // promised a net pay the payslip was never going to produce.
    base.autoDeductions = [
      ...attendanceDeductions(base, base.salary, base.proratedGross),
      ...loanDeductions,
      ...oneTime.deductions.map((d) => ({ label: d.label, amount: d.amount })),
      ...oneTime.waived,
    ];
    return base;
  }

  /**
   * Monthly payroll preview: for every active employee, auto-compute base pay,
   * attendance-driven Loss of Pay, loan instalments and net — plus whether a
   * payslip already exists for the month. Uses the same math as a single
   * payslip (base = salary, LOP per-day = salary/30, loans from active loans).
   */
  async runPreview(month: string) {
    const employees = await Employee.find(scoped(await payrollRosterFilter(month)))
      .select("name employeeCode salary currency user joiningDate")
      .sort({ name: 1 });
    // The whole payslip, not just its status: once one exists it is the record
    // of what was paid, and the row has to show that rather than a fresh guess.
    const existing = await Payslip.find(scoped({ month }));
    const existMap = new Map(existing.map((p) => [String(p.employee), p]));
    const muted = await mutesFor(month);

    // What each existing payslip actually paid as a one-time payment. Read back
    // from the adjustments it consumed, because by now they are marked applied
    // and recomputing returns nothing — which is what folded a bonus silently
    // into "base salary" and emptied the add-ons column.
    const paidOneTime = new Map<string, number>();
    if (existing.length) {
      const ids = existing.map((p) => p._id);
      const consumed = await OneTimeAdjustment.find({
        // Rows written before the id was cast properly hold a string.
        payslip: { $in: [...ids, ...ids.map(String)] as never[] },
        kind: "payment",
      }).select("payslip appliedAmount amount").lean();
      for (const a of consumed) {
        const key = String(a.payslip);
        paidOneTime.set(key, r2((paidOneTime.get(key) ?? 0) + (a.appliedAmount ?? a.amount ?? 0)));
      }
    }

    const round = (n: number) => Math.round(n * 100) / 100;
    const rows = await mapInOrder(employees, PAYROLL_CONCURRENCY, async (emp) => {
      // Muted: nothing paid, nothing taken, nothing to work out.
      const mute = muted.get(String(emp._id));
      if (mute && !existMap.has(String(emp._id))) {
        return {
          employee: { _id: emp._id, name: emp.name, employeeCode: emp.employeeCode, joiningDate: emp.joiningDate ?? null },
          currency: emp.currency ?? "AED",
          monthlySalary: emp.salary ?? 0,
          structureName: null, structureDeductions: [], lopDays: 0, attendanceLopDays: 0, lopOverride: null,
          unmarkedDays: 0, unmarkedCharged: false, workingDays: 0, latePenaltyDays: 0, lopPerDay: 0,
          oneTimePayments: 0, oneTimeDeductions: 0, salary: 0, earnings: [], lopAmount: 0, latePenaltyAmount: 0,
          loanTotal: 0, advanceTotal: 0, reimbursements: 0, overtime: 0, totalDeductions: 0, netPay: 0,
          payslipId: null, status: null, importedAt: null, muted: mute,
        };
      }
      const src: Parameters<PayslipService["summary"]>[2] = {};
      const s = await this.summary(String(emp._id), month, src);
      // Two different numbers, and the row needs both. `base` is the
      // contractual monthly gross, which prices a day off. `payable` is what
      // this month actually owes — the same figure cut to a joiner's or
      // leaver's part of the month, so the row and the payslip agree.
      const base = s.salary || 0;
      const payable = s.proratedGross ?? base;
      // Same helper the payslip uses, so the preview row and the generated
      // payslip cannot disagree about what a day is worth.
      const attLines = attendanceDeductions(s, base, payable);
      const lopAmount = round(attLines.find((l) => l.label.startsWith(LOP_PREFIX))?.amount ?? 0);
      // Sent rather than re-derived on the client: the row should quote the
      // rate the deduction was actually priced at, not one worked backwards
      // from a rounded total.
      const lopPerDay = dailyRate(base);
      const latePenaltyAmount = round(attLines.find((l) => l.label.startsWith(PENALTY_PREFIX))?.amount ?? 0);
      // A salary advance is recovered as a loan but reported as its own column.
      const isAdvance = (l: { label: string }) => l.label.startsWith(SALARY_ADVANCE_LABEL);
      const loanTotal = round((s.loanDeductions ?? []).filter((l) => !isAdvance(l)).reduce((a, l) => a + l.amount, 0));
      const advanceTotal = round((s.loanDeductions ?? []).filter(isAdvance).reduce((a, l) => a + l.amount, 0));
      const structureDeductions = round((s.structureDeductions ?? []).reduce((a, l) => a + l.amount, 0));
      const oneTime = src.oneTime!;
      const oneTimePayments = round(oneTime.earnings.reduce((a, l) => a + l.amount, 0));
      const oneTimeDeductions = round(oneTime.deductions.reduce((a, l) => a + l.amount, 0));
      const reimbursements = round(src.reimb!.earnings.reduce((a, l) => a + l.amount, 0));
      const overtime = round(src.ot!.earnings.reduce((a, l) => a + l.amount, 0));
      const totalDeductions = round(lopAmount + latePenaltyAmount + loanTotal + advanceTotal + structureDeductions + oneTimeDeductions);
      const slip = existMap.get(String(emp._id));

      // A generated payslip is the truth. Recomputing the row from today's data
      // meant the list and the payslip disagreed the moment anything moved —
      // a loan instalment read 99.94 in the table and 100.06 on the payslip,
      // because the table was re-running an allocation the payslip had already
      // settled. Where a payslip exists, its own figures are reported.
      const sum = (lines: Array<{ label: string; amount: number }>, match: (l: string) => boolean) =>
        round(lines.filter((l) => match(l.label)).reduce((a, l) => a + l.amount, 0));

      // For a generated payslip these come from the slip, not from a fresh
      // computation: the adjustments it consumed are closed, so recomputing
      // reports zero for work the payslip plainly did.
      const slipOneTimePayments = slip ? (paidOneTime.get(String(slip._id)) ?? 0) : oneTimePayments;
      const slipOneTimeDeductions = slip
        ? round((slip.recoveries ?? []).filter((r) => r.kind === "adjustment").reduce((a, r) => a + r.amount, 0))
        : oneTimeDeductions;

      const row = slip
        ? {
            // Everything that is not a reimbursement, overtime or a one-time
            // payment — those have columns of their own.
            salary: round(
              sum(slip.earnings, (l) => !l.startsWith("Reimbursement") && !l.startsWith("Overtime")) - slipOneTimePayments
            ),
            earnings: slip.earnings,
            lopAmount: sum(slip.deductions, (l) => l.startsWith(LOP_PREFIX)),
            latePenaltyAmount: sum(slip.deductions, (l) => l.startsWith(PENALTY_PREFIX)),
            loanTotal: sum(slip.deductions, (l) => l.startsWith(LOAN_DEDUCTION_PREFIX)),
            // Advance recoveries, and an imported sheet's advance beyond
            // anything on record — both are printed "Salary advance".
            advanceTotal: sum(slip.deductions, (l) => l.startsWith(SALARY_ADVANCE_LABEL)),
            reimbursements: sum(slip.earnings, (l) => l.startsWith("Reimbursement")),
            overtime: sum(slip.earnings, (l) => l.startsWith("Overtime")),
            totalDeductions: round(slip.totalDeductions),
            netPay: round(slip.netPay),
          }
        : {
            salary: payable,
            earnings: s.earnings ?? [{ label: "Basic", amount: payable }],
            lopAmount,
            latePenaltyAmount,
            loanTotal,
            advanceTotal,
            reimbursements,
            overtime,
            totalDeductions,
            netPay: round(payable + oneTimePayments + reimbursements + overtime - totalDeductions),
          };

      return {
        employee: { _id: emp._id, name: emp.name, employeeCode: emp.employeeCode, joiningDate: emp.joiningDate ?? null },
        currency: s.currency,
        // The full monthly figure, before any cut for a part month — the
        // salary sheet's BASIC column. `salary` below is what this month owes.
        monthlySalary: s.salary || 0,
        structureName: s.structureName ?? null,
        structureDeductions: s.structureDeductions ?? [],
        lopDays: slip ? (slip.lopDays ?? s.lopDays) : s.lopDays,
        attendanceLopDays: s.attendanceLopDays,
        lopOverride: s.lopOverride,
        // Past working days with no punch, leave or holiday — flagged on the
        // row whatever the payslip says, imported ones included, so a month
        // nobody recorded is seen before it is issued rather than after.
        unmarkedDays: Math.max(0, (s.unrecordedDays ?? 0) - (s.unrecordedFutureDays ?? 0)),
        unmarkedCharged: !!s.unrecordedDaysUnpaid,
        // Reported so the row can say what the lost days are out of. A bare
        // count gave no clue whether it was calendar days or working ones.
        workingDays: slip ? (slip.workingDays || s.workingDays) : s.workingDays,
        latePenaltyDays: s.latePenaltyDays,
        lopPerDay,
        oneTimePayments: slipOneTimePayments,
        oneTimeDeductions: slipOneTimeDeductions,
        ...row,
        payslipId: slip ? String(slip._id) : null,
        status: slip?.status ?? null, // null → not generated yet
        importedAt: slip?.imported?.at ?? null,
        muted: null,
      };
    });

    // Who a final settlement left out, said on the run rather than gone without a word — and any payslip they still
    // have for the month, which a settlement would pay twice.
    const settled = await settledFor(month);
    let leftOut: Array<Record<string, unknown>> = [];
    if (settled.length) {
      const found = await Employee.find(scoped({ _id: { $in: settled.map((s) => s.employee) } })).select("name employeeCode")
        .lean<Array<{ _id: unknown; name?: string; employeeCode?: string }>>();
      const people = new Map(found.map((e) => [String(e._id), e]));
      leftOut = settled.map((s) => {
        const e = people.get(String(s.employee));
        const slip = existMap.get(String(s.employee));
        return {
          employee: { _id: s.employee, name: e?.name ?? "", employeeCode: e?.employeeCode ?? "" },
          label: s.label, amount: s.amount, month: s.month, financeStatus: s.financeStatus,
          paymentRef: s.paymentRef || null, paidOn: s.paidOn ?? null,
          payslip: slip ? { _id: String(slip._id), status: slip.status } : null,
        };
      });
    }
    return { month, rows, leftOut };
  }

  /**
   * Salary register for a month: every active employee's fully itemised pay
   * (earnings + deductions + gross/net) plus bank details, and org-level totals.
   * The basis for the register report + a generic bank-transfer CSV. Not a
   * substitute for the UAE Central Bank / MoHRE Salary Information File (SIF)
   * format WPS actually requires — see SalaryRegister.tsx.
   */
  async salaryRegister(month: string) {
    const employees = await Employee.find(scoped(await payrollRosterFilter(month)))
      .select("name employeeCode designation salary currency user bank")
      .sort({ name: 1 })
      .lean();
    const round = (n: number) => Math.round(n * 100) / 100;

    let tGross = 0, tDed = 0, tNet = 0;
    const muted = await mutesFor(month);
    const paid = employees.filter((e) => !muted.has(String(e._id)));
    const rows = await mapInOrder(paid, PAYROLL_CONCURRENCY, async (emp) => {
      const src: Parameters<PayslipService["summary"]>[2] = {};
      const s = await this.summary(String(emp._id), month, src);
      const oneTime = src.oneTime!;
      const reimb = src.reimb!;
      const ot = src.ot!;

      const earnings = [...(s.earnings ?? [{ label: "Basic", amount: s.salary || 0 }]), ...oneTime.earnings, ...reimb.earnings, ...ot.earnings];
      const deductions: { label: string; amount: number }[] = [...(s.structureDeductions ?? [])];
      deductions.push(...attendanceDeductions(s, s.salary || 0, s.proratedGross));
      for (const l of s.loanDeductions ?? []) deductions.push(l);
      deductions.push(...oneTime.deductions, ...oneTime.waived);

      const gross = round(earnings.reduce((a, e) => a + e.amount, 0));
      const totalDeductions = round(deductions.reduce((a, d) => a + d.amount, 0));
      const net = round(gross - totalDeductions);
      tGross += gross; tDed += totalDeductions; tNet += net;

      const bank = (emp as { bank?: { ibanIfsc?: string; bankName?: string; nameInBank?: string; bankAccountNumber?: string } }).bank;
      return {
        employee: { _id: emp._id, name: emp.name, employeeCode: emp.employeeCode, designation: emp.designation },
        currency: s.currency,
        bank: {
          iban: bank?.ibanIfsc ?? "",
          accountNumber: bank?.bankAccountNumber ?? "",
          bankName: bank?.bankName ?? "",
          nameInBank: bank?.nameInBank ?? "",
        },
        earnings,
        deductions,
        structureName: s.structureName ?? null,
        gross,
        totalDeductions,
        net,
      };
    });
    return {
      month,
      currency: rows[0]?.currency ?? "AED",
      rows,
      totals: { gross: round(tGross), deductions: round(tDed), net: round(tNet), count: rows.length },
    };
  }

  /**
   * Set — or, with null days, clear — HR's loss-of-pay figure for one person's
   * month. Only while the payslip is not generated or still a draft: an issued
   * one has been seen by the employee, and an imported one carries the sheet's
   * figures. A draft is recalculated on the spot, keeping its hand-typed lines.
   */
  async setLopOverride(input: LopOverrideInput, actorId: string) {
    await assertMonthEditable(input.month, "loss of pay");
    const emp = await Employee.exists(scoped({ _id: input.employee }));
    if (!emp) throw Object.assign(new Error("Employee not found"), { statusCode: 404 });

    const slip = await Payslip.findOne(scoped({ employee: input.employee, month: input.month }));
    if (slip?.imported) {
      throw Object.assign(new Error("This payslip was imported from a salary sheet — its loss of pay is the sheet's. Correct the sheet, or move it back to not generated first"), { statusCode: 400 });
    }
    if (slip && slip.status !== "draft") {
      throw Object.assign(new Error(`This payslip is already ${slip.status} — move it back to draft before changing loss of pay`), { statusCode: 409 });
    }

    if (input.days === null) {
      await PayrollLopOverride.deleteOne(scoped({ employee: input.employee, month: input.month }));
    } else {
      await PayrollLopOverride.findOneAndUpdate(
        scoped({ employee: input.employee, month: input.month }),
        { $set: { days: input.days, reason: (input.reason ?? "").trim(), by: actorId }, $setOnInsert: { organization: getOrgId() } },
        { upsert: true, runValidators: true }
      );
    }

    // Through update() rather than recompute(): the same derivation, but the
    // draft's own typed deductions are kept rather than rebuilt from the structure.
    if (slip) {
      const deductions = (slip.deductions as unknown as Line[]).map((l) => ({ label: l.label, amount: l.amount }));
      await this.update(String(slip._id), { deductions } as never, actorId);
    }
    return this.summary(input.employee, input.month);
  }

  /**
   * Leave somebody out of a month's payroll: no salary and nothing deducted.
   *
   * A draft for the month is removed first, as "back to not generated" does,
   * so whatever it had collected is handed back. An issued or paid one is
   * refused — somebody has seen it. Payments due that month (one-time
   * payments, approved claims, overtime) move to the next month rather than
   * wait on a payslip that is not coming; one-time deductions and loans need
   * nothing, since deductions carry and loans now run a month longer.
   */
  async mute(input: { employee: string; month: string; reason?: string | null }, actorId: string) {
    await assertMonthEditable(input.month, "payroll");
    const emp = await Employee.findOne(scoped({ _id: input.employee })).select("name").lean<{ name?: string } | null>();
    if (!emp) throw Object.assign(new Error("Employee not found"), { statusCode: 404 });
    if (await PayrollMute.exists(scoped({ employee: input.employee, month: input.month }))) {
      throw Object.assign(new Error(`${emp.name} is already muted for ${input.month}`), { statusCode: 409 });
    }
    const slip = await Payslip.findOne(scoped({ employee: input.employee, month: input.month }));
    if (slip && slip.status !== "draft") {
      throw Object.assign(new Error(`${emp.name}'s payslip for ${input.month} is already ${slip.status} — move it back to draft first`), { statusCode: 409 });
    }
    if (slip) await this.remove(String(slip._id));

    const next = nextMonthOf(input.month);
    const [oneTime, claims, ot] = await Promise.all([
      OneTimeAdjustment.find(scoped({ employee: input.employee, kind: "payment", month: input.month, applied: false, payVia: { $ne: "finance" } })).select("_id").lean(),
      Reimbursement.find(scoped({ employee: input.employee, month: input.month, status: "approved" })).select("_id").lean(),
      Overtime.find(scoped({ employee: input.employee, month: input.month, applied: false })).select("_id").lean(),
    ]);
    const ids = (rows: Array<{ _id: unknown }>) => rows.map((r) => r._id);
    await Promise.all([
      oneTime.length ? OneTimeAdjustment.updateMany({ _id: { $in: ids(oneTime) } }, { $set: { month: next } }) : null,
      claims.length ? Reimbursement.updateMany({ _id: { $in: ids(claims) } }, { $set: { month: next } }) : null,
      ot.length ? Overtime.updateMany({ _id: { $in: ids(ot) } }, { $set: { month: next } }) : null,
    ]);
    await PayrollMute.create({
      organization: getOrgId(),
      employee: input.employee,
      month: input.month,
      reason: (input.reason ?? "").trim(),
      by: actorId,
      moved: { oneTime: ids(oneTime), reimbursements: ids(claims), overtime: ids(ot) },
    });
    return { muted: true, removedDraft: !!slip, moved: { oneTime: oneTime.length, reimbursements: claims.length, overtime: ot.length }, to: next };
  }

  /** Put them back: the payments muting moved come back too, where nothing has paid them since. */
  async unmute(input: { employee: string; month: string }) {
    await assertMonthEditable(input.month, "payroll");
    const mute = await PayrollMute.findOne(scoped({ employee: input.employee, month: input.month }));
    if (!mute) throw Object.assign(new Error("Not muted for this month"), { statusCode: 404 });
    const next = nextMonthOf(input.month);
    await Promise.all([
      mute.moved.oneTime.length
        ? OneTimeAdjustment.updateMany({ _id: { $in: mute.moved.oneTime }, month: next, applied: false }, { $set: { month: input.month } }) : null,
      mute.moved.reimbursements.length
        ? Reimbursement.updateMany({ _id: { $in: mute.moved.reimbursements }, month: next, status: "approved" }, { $set: { month: input.month } }) : null,
      mute.moved.overtime.length
        ? Overtime.updateMany({ _id: { $in: mute.moved.overtime }, month: next, applied: false }, { $set: { month: input.month } }) : null,
    ]);
    await PayrollMute.deleteOne({ _id: mute._id });
    return { muted: false };
  }

  /** Bulk-create draft payslips for every active employee lacking one this month. */
  async runGenerate(month: string, issuerId: string) {
    await assertMonthEditable(month, "payslips");
    const employees = await Employee.find(scoped(await payrollRosterFilter(month))).select("_id salary");
    const existing = await Payslip.find(scoped({ month })).select("employee");
    const existSet = new Set(existing.map((p) => String(p.employee)));

    let created = 0;
    const muted = await mutesFor(month);
    const todo = employees.filter((e) => !existSet.has(String(e._id)) && !muted.has(String(e._id)));
    const skipped = employees.length - todo.length;
    // A few at a time, like the preview. Each payslip touches only its own
    // employee's loans, adjustments and claims, so they do not contend.
    await mapInOrder(todo, 4, async (emp) => {
      const s = await this.summary(String(emp._id), month);
      // Earnings from the salary structure (Basic + allowances), else a single Basic.
      const earnings = s.earnings ?? [{ label: "Basic", amount: s.salary || 0 }];
      // Recurring structure deductions only. Attendance, loans and one-time
      // items are all derived by create(), which strips anything sent here to
      // avoid counting them twice — so there is nothing to gain by seeding them.
      const deductions: { label: string; amount: number }[] = [...(s.structureDeductions ?? [])];
      await this.create({ employee: String(emp._id), month, currency: s.currency, earnings, deductions, status: "draft" } as never, issuerId);
      created++;
    });
    return { month, created, skipped, total: employees.length };
  }
}
