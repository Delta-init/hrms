import mongoose, { Schema } from "mongoose";
import type { IOneTimeAdjustment } from "../types/index.js";

/** A one-off payment (bonus/arrears) or deduction (fine/recovery) applied to a
 *  single month's payslip. Consumed by the payroll run, then marked applied. */
const oneTimeAdjustmentSchema = new Schema<IOneTimeAdjustment>(
  {
    organization: { type: Schema.Types.ObjectId, ref: "Organization", index: true, default: null },
    employee: { type: Schema.Types.ObjectId, ref: "Employee", required: [true, "Employee is required"] },
    user: { type: Schema.Types.ObjectId, ref: "User", default: null },
    kind: { type: String, enum: ["payment", "deduction"], required: true },
    label: { type: String, required: [true, "Label is required"], trim: true, maxlength: 80 },
    amount: { type: Number, required: [true, "Amount is required"], min: 0 },
    /** Payout month it applies to (YYYY-MM). */
    month: { type: String, required: [true, "Month is required"], match: /^\d{4}-\d{2}$/ },
    notes: { type: String, trim: true, maxlength: 300 },
    /**
     * How much has actually been recovered so far. A deduction bigger than the
     * month's take-home is collected across several payslips rather than
     * pushing net pay negative, so "applied" is a threshold, not a flag flipped
     * on first sight.
     */
    appliedAmount: { type: Number, default: 0, min: 0 },
    applied: { type: Boolean, default: false },
    payslip: { type: Schema.Types.ObjectId, ref: "Payslip", default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },

    /**
     * Who raised this — HR here, or the accounts department during their pass
     * over a submitted month.
     *
     * Kept because the two are not interchangeable to a person reading a
     * payslip: "Sales commission" added by finance is answerable to them, and
     * HR cannot edit or delete it while the month is with accounts.
     */
    source: { type: String, enum: ["hr", "finance"], default: "hr" },
    /**
     * The accounts-side id for this item, so the same addition arriving twice
     * updates one record rather than paying somebody twice. A retry after a
     * timeout is indistinguishable from a first attempt, so this is the only
     * thing making that safe.
     */
    externalId: { type: String, trim: true, default: null },
    /**
     * Forgiven through an approved removal request, rather than collected.
     * Distinct from `applied`, which tracks money actually taken — a waived
     * deduction is excluded from every future payroll run without ever
     * pretending it was paid.
     */
    waived: { type: Boolean, default: false },
    waivedAt: { type: Date, default: null },
    waivedRequest: { type: Schema.Types.ObjectId, ref: "DeductionRemovalRequest", default: null },

    /**
     * How a payment is paid. "payslip" — with that month's salary, as every
     * one-time item always was. "finance" — finance pays it directly, from the
     * finance system, and it never touches a payslip (that would pay it twice).
     * Deductions are always "payslip".
     */
    payVia: { type: String, enum: ["payslip", "finance"], default: "payslip" },
    /** For payVia "finance": where finance has it. Null for everything else. */
    financeStatus: { type: String, enum: ["with_finance", "paid", "rejected", null], default: null },
    paidOn: { type: Date, default: null },
    paymentMethod: { type: String, trim: true, maxlength: 40, default: "" },
    /** Finance's reference for the payout — its expense number. */
    paymentRef: { type: String, trim: true, maxlength: 120, default: "" },
    financeNote: { type: String, trim: true, maxlength: 500, default: "" },
    financeDecidedAt: { type: Date, default: null },
    /**
     * This payment settles everything with the person (2026-11-30: "final settlement done … they will not [be in] the
     * payroll"). Finance-paid only. Once it is paid or with finance, payroll leaves them out from its month on — the
     * settlement already pays their last days, so a payslip would pay them twice.
     */
    finalSettlement: { type: Boolean, default: false },
  },
  { timestamps: true, versionKey: false }
);

oneTimeAdjustmentSchema.index({ organization: 1, employee: 1, month: 1 });
oneTimeAdjustmentSchema.index({ organization: 1, financeStatus: 1 });
// Sparse-unique: only finance-sourced rows carry one, and it must be theirs alone.
oneTimeAdjustmentSchema.index(
  { externalId: 1 },
  { unique: true, partialFilterExpression: { externalId: { $type: "string" } } }
);

export const OneTimeAdjustment = mongoose.model<IOneTimeAdjustment>("OneTimeAdjustment", oneTimeAdjustmentSchema);
