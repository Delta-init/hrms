import mongoose, { Schema } from "mongoose";

/**
 * Every email HRMS sends (2026-12-10: "email log section"). Written by utils/mailer.ts, the one door all mail
 * leaves by, whether it went, failed or couldn't go. The text is kept so HR can read what the person got — except
 * mail marked private (a password reset carries a live link). Attachments are named, never kept. A year, then gone.
 */
const emailLogSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, ref: "Organization", index: true, default: null },
    to: { type: [String], default: [] },
    subject: { type: String, default: "", maxlength: 300 },
    /** sent · failed (the mail server refused) · not_sent (no email set up) */
    status: { type: String, enum: ["sent", "failed", "not_sent"], required: true, index: true },
    reason: { type: String, default: "", maxlength: 500 },
    from: { type: String, default: "" },
    messageId: { type: String, default: "" },
    text: { type: String, default: "", maxlength: 20000 },
    private: { type: Boolean, default: false },
    attachments: { type: [String], default: [] },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);

emailLogSchema.index({ organization: 1, createdAt: -1 });
emailLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 });

export const EmailLog = mongoose.model("EmailLog", emailLogSchema);
