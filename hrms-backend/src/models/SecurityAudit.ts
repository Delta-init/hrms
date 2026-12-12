import mongoose, { Schema } from "mongoose";

/*
 * Monthly security audits (2026-12-12: "every month every system need audit … 30 mins one system").
 * A round is one month's plan; an audit is one machine's slot in it. Machines come from assets ticked
 * securityAudit. What a machine was (tag, name, office, holder) is copied in when planned, so the plan
 * still reads right after the asset moves on.
 */

/** The checklist, in order. The frontend keeps a copy for the labels. */
export const AUDIT_CHECKS = [
  { key: "updates", label: "Windows is up to date" },
  { key: "antivirus", label: "Antivirus on and up to date" },
  { key: "firewall", label: "Firewall on" },
  { key: "screen_lock", label: "Password and screen lock set" },
  { key: "admin_accounts", label: "No unknown admin accounts" },
  { key: "software", label: "No unapproved software" },
  { key: "encryption", label: "Disk encryption (BitLocker) on" },
  { key: "usb", label: "USB storage policy followed" },
  { key: "tag_serial", label: "Asset tag and serial match HRMS" },
  { key: "physical", label: "Physical condition fine" },
] as const;
export const CHECK_KEYS = AUDIT_CHECKS.map((c) => c.key) as unknown as [string, ...string[]];

const roundSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, ref: "Organization", index: true, default: null },
    /** "2027-01" */
    month: { type: String, required: true },
    startDate: { type: String, required: true },
    minutesPerMachine: { type: Number, default: 30 },
    perDay: { type: Number, default: 8 },
    slots: { type: [String], default: [] },
    holidays: { type: [String], default: [] },
    /** Who carries the audits out — they get the morning list. */
    auditors: [{ type: Schema.Types.ObjectId, ref: "User" }],
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    createdByName: { type: String, default: "" },
    /** The last day the morning list went out, so it goes once. */
    morningListFor: { type: String, default: "" },
  },
  { timestamps: true, versionKey: false }
);
roundSchema.index({ organization: 1, month: 1 }, { unique: true });

const checkSchema = new Schema(
  {
    key: { type: String, required: true },
    result: { type: String, enum: ["pass", "fail", "na"], required: true },
    note: { type: String, default: "", maxlength: 300 },
    /** A failed check stays an open issue until somebody says it's fixed. */
    fixedAt: { type: Date, default: null },
    fixedByName: { type: String, default: "" },
    fixedNote: { type: String, default: "", maxlength: 300 },
  },
  { _id: false }
);

const auditSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, ref: "Organization", index: true, default: null },
    round: { type: Schema.Types.ObjectId, ref: "SecurityAuditRound", required: true, index: true },
    asset: { type: Schema.Types.ObjectId, ref: "Asset", required: true, index: true },
    assetTag: { type: String, default: "" },
    assetName: { type: String, default: "" },
    kind: { type: String, enum: ["pc", "laptop"], default: "pc" },
    office: { type: String, default: "" },
    location: { type: String, default: "" },
    department: { type: String, default: "" },
    holderName: { type: String, default: "" },
    holderUser: { type: Schema.Types.ObjectId, ref: "User", default: null },
    /** In repair when planned — audited when it's back, so it goes last. */
    inRepair: { type: Boolean, default: false },
    order: { type: Number, default: 0 },
    date: { type: String, required: true },
    time: { type: String, required: true },
    startsAt: { type: Date, required: true, index: true },
    status: { type: String, enum: ["scheduled", "done"], default: "scheduled", index: true },
    result: { type: String, enum: ["", "pass", "issues"], default: "" },
    checks: { type: [checkSchema], default: [] },
    notes: { type: String, default: "", maxlength: 1000 },
    auditor: { type: Schema.Types.ObjectId, ref: "User", default: null },
    auditorName: { type: String, default: "" },
    doneAt: { type: Date, default: null },
    /** Moved or missed and rebooked: where it was, where it went, why. */
    moves: [{ _id: false, from: String, to: String, why: String, byName: String, at: Date }],
    remindedAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false }
);
auditSchema.index({ round: 1, asset: 1 }, { unique: true });
auditSchema.index({ organization: 1, date: 1, time: 1 });

export const SecurityAuditRound = mongoose.model("SecurityAuditRound", roundSchema);
export const SecurityAudit = mongoose.model("SecurityAudit", auditSchema);
