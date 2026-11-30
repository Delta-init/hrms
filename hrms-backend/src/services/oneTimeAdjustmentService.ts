import { Types } from "mongoose";
import { OneTimeAdjustment } from "../models/OneTimeAdjustment.js";
import { Employee } from "../models/Employee.js";
import { DeductionRemovalRequest } from "../models/DeductionRemovalRequest.js";
import type { CreateOneTimeInput, UpdateOneTimeInput } from "../validations/oneTimeAdjustmentValidation.js";
import type { PaginationQuery } from "../types/index.js";
import { buildPagination } from "../utils/response.js";
import { scoped, orgFilter, getOrgId } from "../utils/orgContext.js";
import { assertMonthEditable } from "./payrollBatchService.js";
import { parsePagination } from "../utils/query.js";
import { User } from "../models/User.js";
import { notify } from "./notificationService.js";
import { sendMail } from "../utils/mailer.js";
import { env } from "../config/env.js";

/** Which one-time payments finance asks for: its queue (with_finance, the default), or its full record by status. */
export const FINANCE_ONE_TIME_STATUSES = ["with_finance", "paid", "rejected", "all"] as const;
export type FinanceOneTimeStatus = (typeof FINANCE_ONE_TIME_STATUSES)[number];

interface OneTimeQuery extends PaginationQuery {
  employee?: string;
  month?: string;
  kind?: string;
  applied?: string;
}

const POP = [
  { path: "employee", select: "name employeeCode designation currency" },
  { path: "createdBy", select: "name" },
];

export class OneTimeAdjustmentService {
  async create(input: CreateOneTimeInput, createdBy: string) {
    const viaFinance = input.kind === "payment" && input.payVia === "finance";
    // An adjustment changes what a month pays out, so it is governed by the
    // same lock as the payslips. Adding a bonus after the handover would leave
    // finance holding a total that no longer matches the payroll. One finance
    // pays directly never reaches the payroll, so the lock is not its business.
    if (!viaFinance) await assertMonthEditable(input.month, "one-time adjustments");
    const employee = await Employee.findOne(scoped({ _id: input.employee }));
    if (!employee) throw Object.assign(new Error("Employee not found"), { statusCode: 404 });
    if (viaFinance && !employee.user) {
      throw Object.assign(new Error("This employee has no login, so they can't be told when it's paid — add their login first"), { statusCode: 400 });
    }
    const doc = await OneTimeAdjustment.create({
      payVia: viaFinance ? "finance" : "payslip",
      financeStatus: viaFinance ? "with_finance" : null,
      organization: getOrgId(),
      employee: input.employee,
      user: employee.user ?? null,
      kind: input.kind,
      label: input.label,
      amount: input.amount,
      month: input.month,
      notes: input.notes,
      finalSettlement: viaFinance && !!input.finalSettlement,
      applied: false,
      createdBy,
    });
    return OneTimeAdjustment.findById(doc._id).populate(POP);
  }

  async list(query: OneTimeQuery) {
    const { page, limit, skip } = parsePagination(query, 20, 200);

    const filter: Record<string, unknown> = { ...orgFilter() };
    if (query.employee) filter.employee = query.employee;
    if (query.month) filter.month = query.month;
    if (query.kind) filter.kind = query.kind;
    if (query.applied === "true" || query.applied === "false") filter.applied = query.applied === "true";

    const sortable = new Set(["month", "amount", "createdAt"]);
    const sortField = query.sortBy && sortable.has(query.sortBy) ? query.sortBy : "createdAt";
    const sortDir = query.sortOrder === "asc" ? 1 : -1;

    const [records, total] = await Promise.all([
      OneTimeAdjustment.find(filter).populate(POP).sort({ [sortField]: sortDir }).skip(skip).limit(limit),
      OneTimeAdjustment.countDocuments(filter),
    ]);
    return { records, pagination: buildPagination(total, page, limit) };
  }

  async getById(id: string) {
    const record = await OneTimeAdjustment.findOne(scoped({ _id: id })).populate(POP);
    if (!record) throw Object.assign(new Error("Adjustment not found"), { statusCode: 404 });
    return record;
  }

  async update(id: string, input: UpdateOneTimeInput) {
    const record = await OneTimeAdjustment.findOne(scoped({ _id: id }));
    if (!record) throw Object.assign(new Error("Adjustment not found"), { statusCode: 404 });
    // Ticking or unticking "final settlement" alone moves no money — only whether payroll covers the person — so it is
    // allowed whatever finance has done with it and whatever month is locked.
    const { finalSettlement, ...moneyInput } = input;
    if (finalSettlement !== undefined) {
      if (finalSettlement && (record.kind !== "payment" || record.payVia !== "finance")) {
        throw Object.assign(new Error("A final settlement is a payment finance pays"), { statusCode: 400 });
      }
      if (Object.values(moneyInput).every((v) => v === undefined)) {
        record.finalSettlement = finalSettlement;
        await record.save();
        return OneTimeAdjustment.findById(id).populate(POP);
      }
      record.finalSettlement = finalSettlement;
    }
    input = moneyInput;
    if (record.payVia === "finance") {
      if (record.financeStatus !== "with_finance") throw Object.assign(new Error(`Finance has already ${record.financeStatus === "paid" ? "paid" : "rejected"} this`), { statusCode: 400 });
      // Kind is fixed: a deduction cannot be paid by finance.
      const { kind: _k, ...rest } = input;
      Object.assign(record, rest);
      await record.save();
      return OneTimeAdjustment.findById(id).populate(POP);
    }
    if (record.applied) throw Object.assign(new Error("This adjustment has already been applied to a payslip"), { statusCode: 400 });
    await assertMonthEditable(record.month, "one-time adjustments");
    if (input.month !== undefined && input.month !== record.month) {
      await assertMonthEditable(input.month, "one-time adjustments");
    }
    Object.assign(record, input);
    await record.save();
    return OneTimeAdjustment.findById(id).populate(POP);
  }

  async remove(id: string) {
    const record = await OneTimeAdjustment.findOne(scoped({ _id: id }));
    if (!record) throw Object.assign(new Error("Adjustment not found"), { statusCode: 404 });
    if (record.payVia === "finance") {
      if (record.financeStatus === "paid") throw Object.assign(new Error("Finance has already paid this"), { statusCode: 400 });
      await OneTimeAdjustment.deleteOne({ _id: record._id });
      return;
    }
    if (record.applied) throw Object.assign(new Error("This adjustment has already been applied to a payslip"), { statusCode: 400 });
    await assertMonthEditable(record.month, "one-time adjustments");
    await OneTimeAdjustment.deleteOne({ _id: record._id });
  }

  /** The caller's own payments that finance paid directly — "paid separately" under My Payslips. */
  async paidSeparatelyFor(userId: string) {
    return OneTimeAdjustment.find(scoped({ user: userId, payVia: "finance", financeStatus: { $in: ["with_finance", "paid", "rejected"] } }))
      .select("label amount month notes financeStatus paidOn paymentMethod paymentRef financeNote createdAt")
      .populate({ path: "employee", select: "currency" })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
  }

  // ── Finance integration ────────────────────────────────────────────────────
  // Called from signed machine requests, with the organization named outright.

  /**
   * Payments for finance. By default what HR has sent to finance to pay, not
   * yet paid or refused — the queue finance acts on. With a status, finance's
   * full record (2026-10-21): "paid", "rejected" by finance, or "all" sent to
   * finance — newest first, the latest 500.
   */
  async listForFinance(organization: string, status: FinanceOneTimeStatus = "with_finance") {
    const populate = [
      { path: "employee", select: "name employeeCode designation currency department", populate: { path: "department", select: "name" } },
      { path: "createdBy", select: "name" },
    ];
    if (status === "with_finance") {
      return OneTimeAdjustment.find({ organization, payVia: "finance", financeStatus: "with_finance" }).populate(populate).sort({ createdAt: 1 }).lean();
    }
    const financeStatus = status === "all" ? { $in: ["with_finance", "paid", "rejected"] } : status;
    return OneTimeAdjustment.find({ organization, payVia: "finance", financeStatus }).populate(populate).sort({ createdAt: -1 }).limit(500).lean();
  }

  /**
   * Finance paid it, or will not. A retried "paid" for one already paid answers
   * with the record rather than refusing, so finance can resend safely.
   */
  async recordFinanceDecision(
    organization: string,
    id: string,
    input: { decision: "paid" | "reject"; paidOn?: string | null; method?: string | null; reference?: string | null; note?: string | null }
  ) {
    const record = await OneTimeAdjustment.findOne({ _id: id, organization, payVia: "finance" });
    if (!record) throw Object.assign(new Error("One-time payment not found"), { statusCode: 404 });
    if (input.decision === "paid" && record.financeStatus === "paid") return OneTimeAdjustment.findById(record._id).lean();
    if (record.financeStatus !== "with_finance") throw Object.assign(new Error("Only a payment waiting on finance can be decided"), { statusCode: 409 });

    if (input.decision === "paid") {
      const paidOn = input.paidOn && /^\d{4}-\d{2}-\d{2}$/.test(input.paidOn) ? input.paidOn : new Date().toISOString().slice(0, 10);
      record.financeStatus = "paid";
      record.paidOn = new Date(`${paidOn}T00:00:00.000Z`);
      record.paymentMethod = (input.method ?? "").slice(0, 40);
      record.paymentRef = (input.reference ?? "").slice(0, 120);
      // Settled — so nothing that sweeps up outstanding items ever sees it again.
      record.applied = true;
      record.appliedAmount = record.amount;
    } else {
      record.financeStatus = "rejected";
    }
    record.financeNote = (input.note ?? "").slice(0, 500);
    record.financeDecidedAt = new Date();
    await record.save();

    this.announceFinanceDecision(record, organization).catch((err) =>
      console.error(`one-time: could not announce finance's decision on ${record._id}:`, err instanceof Error ? err.message : err)
    );
    return OneTimeAdjustment.findById(record._id).lean();
  }

  private async announceFinanceDecision(
    record: { user?: unknown; label: string; amount: number; financeStatus?: string | null; paidOn?: Date | null; paymentMethod?: string; financeNote?: string },
    organization: string
  ) {
    if (!record.user) return;
    const paid = record.financeStatus === "paid";
    const title = paid ? `Paid: ${record.label}` : `Not paid: ${record.label}`;
    const body = paid
      ? `${record.amount} was paid on ${record.paidOn?.toISOString().slice(0, 10)}${record.paymentMethod ? ` by ${record.paymentMethod.replace(/_/g, " ")}` : ""}.`
      : `Finance did not pay ${record.amount}.${record.financeNote ? ` ${record.financeNote}` : ""}`;
    try {
      await notify({ users: [String(record.user)], kind: "payroll", tone: paid ? "positive" : "negative", title, body, href: "/payroll", organization });
    } catch { /* mail below */ }
    const who = await User.findById(record.user).select("email").lean<{ email?: string } | null>();
    if (who?.email) {
      try {
        await sendMail({
          to: who.email,
          organization: String(organization),
          subject: title,
          text: `${title}\n\n${body}\n\n${env.CLIENT_URL}/payroll\n`,
          html:
            `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:520px;margin:auto">` +
            `<h2 style="color:#4f46e5;margin-bottom:4px">${title}</h2><p style="color:#555">${body}</p>` +
            `<p><a href="${env.CLIENT_URL}/payroll" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:600">Open payroll</a></p></div>`,
        });
      } catch { /* the decision stands either way */ }
    }
  }
}

interface Line { label: string; amount: number }

/**
 * Unapplied one-time payments (earnings) and deductions for an employee-month.
 * Returns the lines to add to the payslip and the ids to mark applied.
 */
export interface AdjustmentRecovery {
  adjustmentId: string;
  amount: number;
}

/**
 * One-time items still owed for a month.
 *
 * Payments are taken whole. Deductions report only what is left to recover, so
 * a fine larger than one month's pay is collected over several payslips instead
 * of driving a single one negative — the caller decides how much of that the
 * month can afford.
 *
 * Anything from an earlier month that is still outstanding is swept up too:
 * unrecovered money should not be forgotten because the calendar moved on.
 */
export async function computeOneTimeAdjustments(
  employeeId: string,
  month: string
): Promise<{ earnings: Line[]; deductions: Array<Line & { adjustmentId: string }>; ids: string[]; waived: Line[] }> {
  // A payment belongs to the month it was entered for. A bonus for August is
  // an August bonus; if August's payslip never ran, it stays waiting for
  // August rather than quietly appearing in September's pay.
  //
  // A deduction is money owed, so it does carry: what one month's pay could
  // not absorb is collected by the next. That is why the two are matched
  // differently rather than by one rule. `waived` is excluded outright — an
  // approved removal forgives it, not merely defers it.
  const items = await OneTimeAdjustment.find(
    scoped({
      employee: employeeId,
      applied: false,
      waived: { $ne: true },
      // Paid directly by finance — never the payslip's.
      payVia: { $ne: "finance" },
      $or: [
        { kind: "payment", month },
        { kind: "deduction", month: { $lte: month } },
      ],
    })
  ).sort({ month: 1, createdAt: 1 });

  const earnings: Line[] = [];
  const deductions: Array<Line & { adjustmentId: string }> = [];
  const ids: string[] = [];
  for (const a of items) {
    const remaining = Math.round((a.amount - (a.appliedAmount ?? 0)) * 100) / 100;
    if (remaining <= 0) continue;
    if (a.kind === "payment") {
      earnings.push({ label: a.label, amount: remaining });
      ids.push(String(a._id));
    } else {
      deductions.push({ label: a.label, amount: remaining, adjustmentId: String(a._id) });
    }
  }

  // Requests approved *for this month* — the item itself is already excluded
  // from `items` above by its own `waived` flag, so the zero-amount line the
  // payslip shows is built from the request's own snapshot rather than
  // re-reading a record that, by design, this query can no longer see.
  const removals = await DeductionRemovalRequest.find(
    scoped({ employee: employeeId, month, sourceType: "adjustment", status: "approved" })
  ).select("sourceLabel").lean();
  const waived: Line[] = removals.map((r) => ({ label: `${r.sourceLabel} — waived (approved request)`, amount: 0 }));

  return { earnings, deductions, ids, waived };
}

/** Mark one-time payments as fully applied to a payslip so they aren't reused. */
export async function markOneTimeApplied(ids: string[], payslipId: string): Promise<void> {
  if (!ids.length) return;
  // An aggregation-pipeline update skips Mongoose casting, so the id has to be
  // converted here. Left as a string it was written as one, and every later
  // lookup by payslip quietly matched nothing.
  await OneTimeAdjustment.updateMany(
    { _id: { $in: ids } },
    [{ $set: { applied: true, appliedAmount: "$amount", payslip: new Types.ObjectId(payslipId) } }]
  );
}

/**
 * Hand back one-time payments a payslip had consumed, so they are pending again.
 *
 * Deductions come back through reverseAdjustmentRecoveries, which works off the
 * payslip's recoveries. Payments are never recovered — they are simply paid —
 * so nothing released them, and deleting a payslip left a bonus marked as paid
 * by a payslip that no longer existed. It could never be paid again.
 */
export async function releaseOneTimePayments(payslipId: string): Promise<void> {
  await OneTimeAdjustment.updateMany(
    // Both forms: rows written before the cast above hold a string.
    { kind: "payment", payslip: { $in: [new Types.ObjectId(payslipId), payslipId as never] } },
    { $set: { applied: false, appliedAmount: 0, payslip: null } }
  );
}

/** Credit what a payslip actually recovered; only close the item once it's whole. */
export async function recordAdjustmentRecoveries(
  recoveries: AdjustmentRecovery[],
  payslipId: string
): Promise<void> {
  for (const r of recoveries) {
    const item = await OneTimeAdjustment.findById(r.adjustmentId);
    if (!item) continue;
    item.appliedAmount = Math.min(item.amount, Math.round(((item.appliedAmount ?? 0) + r.amount) * 100) / 100);
    if (item.appliedAmount >= item.amount) { item.applied = true; item.payslip = payslipId as never; }
    await item.save();
  }
}

/** Undo what a payslip recovered, for when it is edited or deleted. */
export async function reverseAdjustmentRecoveries(recoveries: AdjustmentRecovery[]): Promise<void> {
  for (const r of recoveries) {
    const item = await OneTimeAdjustment.findById(r.adjustmentId);
    if (!item) continue;
    item.appliedAmount = Math.max(0, Math.round(((item.appliedAmount ?? 0) - r.amount) * 100) / 100);
    if (item.appliedAmount < item.amount) { item.applied = false; item.payslip = null; }
    await item.save();
  }
}
