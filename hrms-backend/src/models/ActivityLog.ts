import mongoose, { Schema } from "mongoose";

/**
 * Every change made in HRMS (2026-12-10: "logs section"): who, in which organisation, what kind of record, which
 * one, whether it worked, when and from where — plus sign-ins and password events. What was typed is never kept,
 * so passwords and pay never land here. Written by middleware/activityLog.ts. A year, then gone.
 */
const activityLogSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, ref: "Organization", index: true, default: null },
    user: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    email: { type: String, default: "", lowercase: true, trim: true },
    method: { type: String, default: "" },
    path: { type: String, default: "", maxlength: 300 },
    /** The part of HRMS: leaves, payroll, tasks, auth… */
    area: { type: String, default: "", index: true },
    /** What was done, in a word or two: created, updated, deleted, review, signed_in, sign_in_failed… */
    action: { type: String, default: "" },
    recordId: { type: String, default: "" },
    status: { type: Number, default: 0 },
    ok: { type: Boolean, default: true },
    ip: { type: String, default: "" },
    device: { type: String, default: "", maxlength: 200 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);

activityLogSchema.index({ organization: 1, createdAt: -1 });
activityLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 });

export const ActivityLog = mongoose.model("ActivityLog", activityLogSchema);
