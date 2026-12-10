import mongoose, { Schema } from "mongoose";
import type { IProcurement } from "../types/index.js";

/**
 * Something the company needs bought.
 *
 * Kept apart from Asset deliberately, even though it sits on the same page and
 * most of it ends up as one. An asset is a thing the company owns and can
 * issue to somebody; this is a request made before the thing exists, and the
 * two answer different questions — "who has the laptop" against "did we ever
 * decide to buy one". Folding them together would mean inventing an asset with
 * no tag, no serial number and nobody holding it, which every asset screen
 * would then have to learn to ignore.
 *
 * The status runs to `received` rather than stopping at ordered, because the
 * gap between the two is exactly where a request gets forgotten.
 *
 * Two kinds share the record. An `existing` one is a note of something the
 * company already bought — it is history, and asking finance to approve a
 * purchase already made would be theatre. A `new` one is a request for a
 * decision, and only it walks the approval states. Keeping them in one
 * collection means one list, one search and one export; separating them by a
 * field rather than a table means the difference is visible in every query
 * that cares and invisible in every query that does not.
 */
const procurementSchema = new Schema<IProcurement>(
  {
    organization: { type: Schema.Types.ObjectId, ref: "Organization", index: true, default: null },
    /**
     * `existing` is already bought; `new` is a request that goes on to finance.
     * Since 2026-10-23 both are approved first — by an HR member other than the
     * one who raised it (the user: "another member needs to approve"); a bought
     * one then stands as bought, it never goes to finance.
     */
    kind: { type: String, enum: ["existing", "new"], default: "existing", index: true },
    item: { type: String, required: [true, "Item is required"], trim: true, maxlength: 160 },
    category: { type: String, trim: true, maxlength: 40, default: "other", index: true },
    /**
     * A DGO Points reward bought for one redemption (2026-11-21). Raised by HRMS
     * itself when HR approves the redemption; finance's decision on it moves the
     * redemption on. Never stock: the reward is handed straight to the employee.
     */
    dgoRedemption: { type: Schema.Types.ObjectId, ref: "DgoRedemption", default: null },
    quantity: { type: Number, min: 1, default: 1 },
    /**
     * What it is expected to cost, for the whole quantity.
     *
     * An estimate on purpose: whoever raises this is asking for a decision, not
     * quoting a price. The real figure comes from the vendor later, and writing
     * it here as though it were settled invites somebody to treat it as one.
     */
    estimatedCost: { type: Number, min: 0, default: 0 },
    currency: { type: String, default: "AED", uppercase: true, trim: true, maxlength: 6 },
    /**
     * Free text, not a reference. The vendor master lives in the finance
     * system, and half of these are raised before anyone has chosen a supplier
     * — so this is a suggestion, and finance picks the real one.
     */
    vendor: { type: String, trim: true, maxlength: 120, default: "" },
    department: { type: Schema.Types.ObjectId, ref: "Department", default: null, index: true },
    requestedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    neededBy: { type: Date, default: null },
    justification: { type: String, trim: true, maxlength: 1000 },
    /**
     * Where it has got to.
     *
     * `hr_approved` is the one finance watches for: HR has agreed it is worth
     * buying, and the money question is now somebody else's. `approved` means
     * finance has signed it off and a draft purchase order exists on their
     * side. An `existing` record waits as `requested` for HR, then becomes
     * `boughtStatus` — `ordered` or `received` — when approved.
     */
    status: {
      type: String,
      enum: ["requested", "hr_approved", "approved", "rejected", "ordered", "received", "cancelled"],
      default: "requested",
      index: true,
    },

    /** What a bought record becomes once HR approves it (2026-10-23): ordered or received. */
    boughtStatus: { type: String, enum: ["ordered", "received", null], default: null },

    /**
     * When it arrived, how many, and who took it in. A request finance has
     * approved used to stop at "approved" for good — nothing could move it on,
     * so it never reached the ledger. Marking it received does; the count is
     * what arrived, which is not always what was asked for.
     */
    receivedAt: { type: Date, default: null },
    receivedQuantity: { type: Number, min: 0, default: null },
    receivedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },

    // ── Decisions ──
    hrReviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    hrReviewedAt: { type: Date, default: null },
    hrNote: { type: String, trim: true, maxlength: 500 },
    /** Finance has no login here, so the decision is recorded, not attributed. */
    financeReviewedAt: { type: Date, default: null },
    financeNote: { type: String, trim: true, maxlength: 500 },
    /** The purchase order finance raised against it, for anyone chasing later. */
    purchaseOrderRef: { type: String, trim: true, maxlength: 60, default: "" },
    /** Which side said no, so a rejected request explains itself. */
    rejectedBy: { type: String, enum: ["hr", "finance", null], default: null },
    /**
     * How many times this has come back for another try.
     *
     * Kept because a request on its fourth attempt is a different conversation
     * from one on its first, and the decision trail is otherwise overwritten
     * each time somebody revises and resubmits.
     */
    resubmitCount: { type: Number, default: 0, min: 0 },

    /**
     * Cancelled from finance after it was approved (2026-12-10).
     *
     * Finance voided the request's expense before paying it, or cancelled the
     * purchase after paying it — either way nothing is being bought, and the
     * request used to go on saying "approved" here. Finance sends how it stands
     * (integration route `finance-state`); the status becomes `cancelled`, what
     * it was is kept so an undone cancellation puts it back, and
     * `financeRefundStatus` follows the vendor's money on its way back.
     */
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: String, enum: ["finance", null], default: null },
    cancelReason: { type: String, trim: true, maxlength: 500, default: "" },
    statusBeforeCancel: { type: String, enum: ["approved", "ordered", "received", null], default: null },
    financeRefundStatus: {
      type: String,
      enum: ["none", "refund_pending", "partially_refunded", "fully_refunded", "closed_with_deduction"],
      default: "none",
    },
    /** The finance expense it was cancelled on, for anyone chasing later. */
    financeExpenseRef: { type: String, trim: true, maxlength: 60, default: "" },

    notes: { type: String, trim: true, maxlength: 500 },

    // A quote, a spec sheet, a photo of the broken thing — whatever backs the
    // request up. Attached by the requester or their department head, same as
    // editing the request itself.
    reportKey: { type: String, trim: true, default: "" },
    reportFileName: { type: String, trim: true, maxlength: 200, default: "" },
  },
  { timestamps: true, versionKey: false }
);

procurementSchema.index({ organization: 1, status: 1 });
procurementSchema.index({ organization: 1, createdAt: -1 });
// One purchase request per DGO redemption, so a retried approval never raises two.
procurementSchema.index({ dgoRedemption: 1 }, { unique: true, partialFilterExpression: { dgoRedemption: { $type: "objectId" } } });

export const Procurement = mongoose.model<IProcurement>("Procurement", procurementSchema);
