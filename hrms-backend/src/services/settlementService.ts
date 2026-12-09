import { Resignation } from "../models/Resignation.js";
import { handoverBlockers } from "./crmHandoverService.js";
import { Employee } from "../models/Employee.js";
import { Loan } from "../models/Loan.js";
import { Reimbursement } from "../models/Reimbursement.js";
import { OneTimeAdjustment } from "../models/OneTimeAdjustment.js";
import { resolveSalaryBreakup } from "./salaryStructureService.js";
import { effectiveSalaryFor } from "./salaryIncrementService.js";
import type { SettlementInput } from "../validations/resignationValidation.js";
import type { IFinalSettlement, ISettlementLine } from "../types/index.js";
import { scoped } from "../utils/orgContext.js";
import { Payslip } from "../models/Payslip.js";
import { leaveOptionsFor } from "./leaveService.js";
import { OneTimeAdjustmentService } from "./oneTimeAdjustmentService.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * What HRMS fills in by itself (2026-12-09: "auto calculation is not happening, I have to verify"):
 *   - leave encashment: the annual leave left on the last working day, as the person's leave card counts it;
 *   - notice shortfall: the contract notice minus the notice actually given — resignations only, never when waived;
 *   - the last month's salary: days worked up to the last working day, unless that month already has a payslip.
 *     A paid final settlement keeps the person off that month's payroll, so otherwise those days go unpaid.
 * HR can change every number.
 */
async function suggestions(
  resig: { resignationType?: string; noticeRequired?: boolean; resignationDate?: Date; lastWorkingDay?: Date },
  emp: { _id: unknown; user?: unknown; noticePeriodDays?: number },
  lastDay: Date,
  month: string,
) {
  let leaveEncashmentDays = 0;
  if (emp.user) {
    try {
      const { options } = await leaveOptionsFor(String(emp.user), month);
      leaveEncashmentDays = Math.max(0, options.find((o) => o.type === "annual")?.remaining ?? 0);
    } catch { /* no login or no policy: nothing to encash */ }
  }

  let noticeShortfallDays = 0;
  if ((resig.resignationType ?? "resignation") === "resignation" && resig.noticeRequired !== false && resig.resignationDate) {
    const given = Math.max(0, Math.round((lastDay.getTime() - new Date(resig.resignationDate).getTime()) / DAY_MS));
    noticeShortfallDays = Math.max(0, (emp.noticePeriodDays ?? 0) - given);
  }

  const finalMonthPaidByPayslip = !!(await Payslip.exists(scoped({ employee: emp._id, month })));
  const finalMonthDays = finalMonthPaidByPayslip ? 0 : Math.min(30, lastDay.getUTCDate());
  return { leaveEncashmentDays, noticeShortfallDays, finalMonthDays, finalMonthPaidByPayslip };
}

/** Where the payment sent to accounts stands, read live from the one-time payment. */
async function accountsStatus(paymentId: unknown, sentAt: Date | null | undefined) {
  if (!paymentId) return null;
  const p = await OneTimeAdjustment.findOne(scoped({ _id: paymentId }))
    .select("financeStatus paidOn paymentRef financeNote").lean<{ financeStatus?: string; paidOn?: Date; paymentRef?: string; financeNote?: string } | null>();
  if (!p) return null;
  return {
    status: (p.financeStatus ?? "with_finance") as "with_finance" | "paid" | "rejected",
    sentAt: sentAt ?? null, paidOn: p.paidOn ?? null, paymentRef: p.paymentRef ?? "", financeNote: p.financeNote ?? "",
  };
}

const round = (n: number) => Math.round(n * 100) / 100;
const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

/**
 * UAE-style end-of-service gratuity: nothing under a year of service, then
 * 21 days' basic wage per year for the first five years and 30 days' per year
 * beyond, capped at two years' total pay. Exposed as an editable line so it can
 * be overridden for a different jurisdiction or policy.
 */
export function computeGratuity(tenureYears: number, dayRate: number, basic: number): number {
  if (tenureYears < 1) return 0;
  const firstFive = Math.min(tenureYears, 5) * 21;
  const beyond = Math.max(0, tenureYears - 5) * 30;
  const gratuity = (firstFive + beyond) * dayRate;
  const cap = basic * 24; // two years' total pay
  return round(Math.min(gratuity, cap));
}

interface SettlementSources {
  reimbursementIds: string[];
  oneTimeIds: string[];
  loanIds: string[];
}

/** The dues records an employee's settlement draws on — collected so settling
 *  can mark them consumed (reimbursements paid, one-time applied, loans closed). */
async function collectSettlementSources(employeeId: string): Promise<SettlementSources> {
  const [reimbursements, oneTime, loans] = await Promise.all([
    Reimbursement.find(scoped({ employee: employeeId, status: "approved" })).select("_id").lean(),
    // A payment finance pays directly is finance's to settle, never the settlement's.
    OneTimeAdjustment.find(scoped({ employee: employeeId, applied: false, payVia: { $ne: "finance" } })).select("_id").lean(),
    Loan.find(scoped({ employee: employeeId, status: "active" })).select("_id").lean(),
  ]);
  return {
    reimbursementIds: reimbursements.map((r) => String(r._id)),
    oneTimeIds: oneTime.map((o) => String(o._id)),
    loanIds: loans.map((l) => String(l._id)),
  };
}

/**
 * Compute a full-&-final settlement for a resignation from current data +
 * manual inputs, WITHOUT persisting.
 */
export async function computeFinalSettlement(
  resignationId: string,
  input: SettlementInput = {}
): Promise<IFinalSettlement> {
  const resig = await Resignation.findOne(scoped({ _id: resignationId }))
    .populate<{ employee: { _id: unknown; salary?: number; currency?: string; joiningDate?: Date } }>(
      "employee", "name employeeCode salary currency joiningDate designation user noticePeriodDays"
    );
  if (!resig) throw Object.assign(new Error("Resignation not found"), { statusCode: 404 });
  const emp = resig.employee as unknown as { _id: unknown; salary?: number; currency?: string; joiningDate?: Date; user?: unknown; noticePeriodDays?: number };
  if (!emp?._id) throw Object.assign(new Error("Employee not found for this resignation"), { statusCode: 404 });
  const employeeId = String(emp._id);

  const lastDay = resig.lastWorkingDay ?? new Date();
  const month = `${lastDay.getUTCFullYear()}-${String(lastDay.getUTCMonth() + 1).padStart(2, "0")}`;

  // Basic in force (structure Basic, else effective-dated salary).
  const fallbackSalary = await effectiveSalaryFor(employeeId, emp.salary ?? 0, month);
  const breakup = await resolveSalaryBreakup(employeeId, month, fallbackSalary);
  const basic = breakup.earnings[0]?.amount ?? fallbackSalary; // Basic line
  const dayRate = round(basic / 30);
  const currency = emp.currency ?? "AED";

  // Tenure from joining to last working day.
  const tenureYears = emp.joiningDate ? Math.max(0, (lastDay.getTime() - new Date(emp.joiningDate).getTime()) / MS_PER_YEAR) : 0;

  const gratuity = input.gratuityOverride != null ? round(input.gratuityOverride) : computeGratuity(tenureYears, dayRate, basic);
  const suggested = await suggestions(resig, emp, lastDay, month);
  const leaveEncashmentDays = input.leaveEncashmentDays ?? suggested.leaveEncashmentDays;
  const noticeShortfallDays = input.noticeShortfallDays ?? suggested.noticeShortfallDays;
  const finalMonthDays = input.finalMonthDays ?? suggested.finalMonthDays;
  // The last month's salary at the payslip's own day rate: gross ÷ 30.
  const finalMonthSalary = round((breakup.gross || fallbackSalary) / 30 * finalMonthDays);
  const leaveEncashment = round(leaveEncashmentDays * dayRate);
  const noticeShortfall = round(noticeShortfallDays * dayRate);

  // Approved-but-unpaid reimbursements owed to the employee.
  const reimbursements = await Reimbursement.find(scoped({ employee: employeeId, status: "approved" }))
    .select("title amount").lean();
  // Unapplied one-time payments (earnings) and deductions.
  const oneTime = await OneTimeAdjustment.find(scoped({ employee: employeeId, applied: false, payVia: { $ne: "finance" } }))
    .select("kind label amount").lean();
  // Outstanding balance on active loans, recovered in full.
  const loans = await Loan.find(scoped({ employee: employeeId, status: "active" }))
    .select("amount amountRepaid").lean();
  const loanOutstanding = round(loans.reduce((a, l) => a + Math.max(0, (l.amount ?? 0) - (l.amountRepaid ?? 0)), 0));

  const earnings: ISettlementLine[] = [];
  if (finalMonthSalary > 0) {
    const days = Number(finalMonthDays.toFixed(2));
    earnings.push({ label: `Salary ${MONTHS[lastDay.getUTCMonth()]} ${lastDay.getUTCFullYear()} (${days} day${days === 1 ? "" : "s"})`, amount: finalMonthSalary });
  }
  if (gratuity > 0) earnings.push({ label: `Gratuity (${tenureYears.toFixed(2)} yrs)`, amount: gratuity });
  if (leaveEncashment > 0) earnings.push({ label: `Leave encashment (${leaveEncashmentDays}d)`, amount: leaveEncashment });
  for (const r of reimbursements) earnings.push({ label: `Reimbursement: ${r.title}`, amount: round(r.amount) });
  for (const o of oneTime) if (o.kind === "payment") earnings.push({ label: o.label, amount: round(o.amount) });
  for (const e of input.extraEarnings ?? []) earnings.push({ label: e.label, amount: round(e.amount) });

  const deductions: ISettlementLine[] = [];
  if (loanOutstanding > 0) deductions.push({ label: "Loan recovery", amount: loanOutstanding });
  if (noticeShortfall > 0) deductions.push({ label: `Notice shortfall (${noticeShortfallDays}d)`, amount: noticeShortfall });
  for (const o of oneTime) if (o.kind === "deduction") deductions.push({ label: o.label, amount: round(o.amount) });
  for (const d of input.extraDeductions ?? []) deductions.push({ label: d.label, amount: round(d.amount) });

  const totalEarnings = round(earnings.reduce((a, l) => a + l.amount, 0));
  const totalDeductions = round(deductions.reduce((a, l) => a + l.amount, 0));

  const settlement: IFinalSettlement = {
    computedAt: new Date(),
    basic, dayRate, tenureYears: round(tenureYears),
    gratuity, leaveEncashmentDays, noticeShortfallDays,
    earnings, deductions, totalEarnings, totalDeductions,
    netPayable: round(totalEarnings - totalDeductions),
    currency,
    settled: resig.settlement?.settled ?? false,
    settledAt: resig.settlement?.settledAt ?? null,
    notes: input.notes ?? resig.settlement?.notes ?? undefined,
    gratuityOverride: input.gratuityOverride ?? null,
    finalMonthDays,
    extraEarnings: (input.extraEarnings ?? []).map((e) => ({ label: e.label, amount: round(e.amount) })),
    extraDeductions: (input.extraDeductions ?? []).map((d) => ({ label: d.label, amount: round(d.amount) })),
    accountsPayment: resig.settlement?.accountsPayment ?? null,
    sentToAccountsAt: resig.settlement?.sentToAccountsAt ?? null,
    sentToAccountsBy: resig.settlement?.sentToAccountsBy ?? null,
    suggested,
    accounts: await accountsStatus(resig.settlement?.accountsPayment, resig.settlement?.sentToAccountsAt),
  };

  return settlement;
}

export class SettlementService {
  /** Non-persisting preview from current data + inputs. */
  async preview(resignationId: string, input: SettlementInput) {
    // A finalised settlement is what was agreed: shown as stored, with where accounts stand.
    const resig = await Resignation.findOne(scoped({ _id: resignationId })).select("settlement").lean<{ settlement?: IFinalSettlement | null } | null>();
    if (resig?.settlement?.settled) {
      return { ...resig.settlement, accounts: await accountsStatus(resig.settlement.accountsPayment, resig.settlement.sentToAccountsAt) };
    }
    return computeFinalSettlement(resignationId, input);
  }

  /** Persist the computed settlement snapshot (not yet settled). */
  async save(resignationId: string, input: SettlementInput) {
    const settlement = await computeFinalSettlement(resignationId, input);
    const resig = await Resignation.findOne(scoped({ _id: resignationId }));
    if (!resig) throw Object.assign(new Error("Resignation not found"), { statusCode: 404 });
    if (resig.settlement?.settled)
      throw Object.assign(new Error("This settlement has already been finalised"), { statusCode: 400 });
    const { suggested, accounts, ...stored } = settlement;
    resig.settlement = stored as never;
    await resig.save();
    return { ...resig.toObject().settlement, suggested, accounts };
  }

  /**
   * Send a finalised settlement to accounts (2026-12-09: "forward it directly to the account team, visible to them").
   * It goes as a one-time payment finance pays — finance's One-time payments page, Pay or Reject — ticked
   * "Final settlement", which also keeps the person off payroll from that month. Once finance rejects it, it can
   * be sent again.
   */
  async sendToAccounts(resignationId: string, actorId: string) {
    const resig = await Resignation.findOne(scoped({ _id: resignationId }));
    if (!resig) throw Object.assign(new Error("Resignation not found"), { statusCode: 404 });
    const s = resig.settlement;
    if (!s?.settled) throw Object.assign(new Error("Finalise the settlement before sending it to accounts"), { statusCode: 400 });
    if (!(s.netPayable > 0)) {
      throw Object.assign(new Error("Nothing is payable to them (they owe the company), so there is nothing for accounts to pay"), { statusCode: 400 });
    }
    const now = await accountsStatus(s.accountsPayment, s.sentToAccountsAt);
    if (now && now.status !== "rejected") {
      throw Object.assign(new Error(now.status === "paid" ? "Accounts have already paid this settlement" : "This settlement is already with accounts"), { statusCode: 409 });
    }
    const lastDay = resig.lastWorkingDay ?? new Date();
    const month = `${lastDay.getUTCFullYear()}-${String(lastDay.getUTCMonth() + 1).padStart(2, "0")}`;
    const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const lines = [...s.earnings.map((l) => `+${l.label} ${money(l.amount)}`), ...s.deductions.map((l) => `−${l.label} ${money(l.amount)}`)];
    let notes = `Full & final settlement, last day ${lastDay.toISOString().slice(0, 10)}. ${lines.join("; ")}`;
    if (notes.length > 300) notes = `${notes.slice(0, 297)}…`;

    const payment = await new OneTimeAdjustmentService().create({
      employee: String(resig.employee), kind: "payment", label: "Final settlement", amount: s.netPayable, month,
      notes, payVia: "finance", finalSettlement: true,
    }, actorId) as unknown as { _id: unknown } | null;

    s.accountsPayment = payment?._id ?? null;
    s.sentToAccountsAt = new Date();
    s.sentToAccountsBy = actorId;
    resig.markModified("settlement");
    await resig.save();
    return { ...resig.toObject().settlement, accounts: await accountsStatus(s.accountsPayment, s.sentToAccountsAt) };
  }

  /**
   * Finalise the saved settlement: mark it settled using the stored snapshot
   * (so any manually-added lines are preserved), mirror the net onto the
   * resignation's finalSettlement, and consume the sources (reimbursements →
   * paid, one-time → applied, loans → closed) so the same dues are never paid
   * again through payroll.
   */
  async settle(resignationId: string) {
    const resig = await Resignation.findOne(scoped({ _id: resignationId }));
    if (!resig) throw Object.assign(new Error("Resignation not found"), { statusCode: 404 });
    if (!resig.settlement)
      throw Object.assign(new Error("Compute and save the settlement before finalising it"), { statusCode: 400 });
    if (resig.settlement.settled)
      throw Object.assign(new Error("This settlement has already been finalised"), { statusCode: 400 });
    // Their CRM work first (2026-11-19): open leads handed over and login off in every CRM, or noted as handled
    // outside HRMS. Checked live, so a lead given to them since is caught here.
    const blockers = await handoverBlockers(resignationId);
    if (blockers.length) {
      throw Object.assign(new Error(`Hand over their CRM work first. ${blockers.join(" · ")}`), { statusCode: 409, blockers });
    }

    const employeeId = String(resig.employee);
    const sources = await collectSettlementSources(employeeId);

    resig.settlement.settled = true;
    resig.settlement.settledAt = new Date();
    resig.finalSettlement = resig.settlement.netPayable;
    resig.markModified("settlement");
    await resig.save();

    // Consume the dues so payroll never pays them twice.
    if (sources.reimbursementIds.length)
      await Reimbursement.updateMany(scoped({ _id: { $in: sources.reimbursementIds } }), { $set: { status: "paid" } });
    if (sources.oneTimeIds.length)
      await OneTimeAdjustment.updateMany(scoped({ _id: { $in: sources.oneTimeIds } }), { $set: { applied: true } });
    for (const loanId of sources.loanIds) {
      const loan = await Loan.findOne(scoped({ _id: loanId }));
      if (loan) { loan.amountRepaid = loan.amount; loan.status = "closed"; await loan.save(); }
    }

    return resig.settlement;
  }
}
