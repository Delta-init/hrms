// ─── Permissions ──────────────────────────────────────────────────────────────
/**
 * Order is load-bearing: it fixes the bit position of each action when the
 * permission map is packed into the session JWT (see lib/auth/authOptions.ts).
 * Appending is safe; reordering or removing would silently reinterpret the
 * permissions of every already-issued session.
 */
export const PERMISSION_ACTIONS = ["view", "create", "edit", "delete", "approve", "export"] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export interface ModulePermissions {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  approve: boolean;
  export: boolean;
}

export const HRMS_MODULES = [
  "dashboard",
  "employees",
  "departments",
  "attendance",
  // The check-in tablet by the door — its own module so a device account can be
  // granted the kiosk and nothing else.
  "kiosk",
  "leave",
  "regularization",
  "payroll",
  "workSchedules",
  "cards",
  "resignations",
  "loans",
  "salaryIncrements",
  "reimbursements",
  "assets",
  "procurement",
  "meetings",
  "officeKeeping",
  "deductionRemovals",
  "advances",
  "onboardingTasks",
  "hiring",
  "adSpend",
  "confirmations",
  "letters",
  "announcements",
  "reminders",
  "surveys",
  // Staff programmes with a limited number of places. Mirrors the backend list;
  // the two are separate copies and a module missing from either is a page
  // nobody can reach.
  "programs",
  "approvalWorkflows",
  "helpdesk",
  "reports",
  "performance",
  "organizations",
  // Switching organisation with this role's own permissions (2026-12-09).
  "orgSwitch",
  // The email log and the activity log (2026-12-10).
  "logs",
  // Monthly security audits of computers (2026-12-12).
  "securityAudits",
  "users",
  "roles",
  // DGO Points. Employees need none of these for their own points; these are
  // the HR, finance, configuration and audit sides of the module.
  "dgoApprovals",
  "dgoBudgets",
  "dgoSettings",
  "dgoAudit",
  "dgoRewards",
  "tasks",
  "settings",
] as const;

export type HrmsModule = (typeof HRMS_MODULES)[number];

export const MODULE_LABELS: Record<HrmsModule, string> = {
  dashboard: "Dashboard",
  employees: "Employees",
  departments: "Departments",
  attendance: "Attendance",
  kiosk: "Check-in Kiosk",
  leave: "Leave",
  payroll: "Payroll",
  regularization: "Regularization",
  workSchedules: "Work Schedules",
  cards: "Cards",
  resignations: "Resignations",
  loans: "Loans",
  salaryIncrements: "Salary Increments",
  reimbursements: "Reimbursements",
  assets: "Assets",
  procurement: "Procurement",
  meetings: "Meetings",
  officeKeeping: "Office Keeping",
  deductionRemovals: "Deduction Removals",
  advances: "Salary Advances",
  onboardingTasks: "Onboarding Tasks",
  hiring: "Hiring",
  adSpend: "Recruitment Ad Spend",
  confirmations: "Confirmations",
  letters: "Letters",
  announcements: "Announcements",
  reminders: "Reminders",
  surveys: "Surveys",
  programs: "Programs",
  approvalWorkflows: "Approval Workflows",
  helpdesk: "Helpdesk",
  reports: "Reports",
  performance: "Performance",
  organizations: "Organizations",
  orgSwitch: "Switch organisation (tick View)",
  logs: "Logs (emails & activity)",
  securityAudits: "Security audits (view · audit = Edit · plan month = Create)",
  users: "Users",
  roles: "Roles & Permissions",
  dgoApprovals: "DGO Points · Approvals",
  dgoBudgets: "DGO Points · Budgets & Finance",
  dgoSettings: "DGO Points · Rules & Settings",
  dgoAudit: "DGO Points · Audit",
  dgoRewards: "DGO Points · Rewards",
  tasks: "Tasks",
  settings: "Settings",
};

// ─── Organization (multi-tenancy) ─────────────────────────────────────────────
export interface OrganizationSettings {
  currency?: string;
  timeZone?: string;
  smtpHost?: string;
  smtpPort?: string;
  smtpUser?: string;
  smtpPass?: string;
  smtpSecure?: boolean;
  mailFrom?: string;
  /** Hold office staff to punching at a kiosk rather than their dashboard. */
  enforceWorkMode?: boolean;
  /** Onboarding also requires a face on file. Ignored if the service is down. */
  requireFaceEnrollment?: boolean;
  /** How closely remote staff are held to their registered browser. */
  remoteDevice?: RemoteDevicePolicy;
  /** Hold new joiners at the induction and agreements. */
  requireAgreements?: boolean;
  /** Refuse a work-from-home punch that carries no location fix. */
  requireRemoteLocation?: boolean;
}
export interface Organization {
  _id: string;
  name: string;
  code: string;
  logo?: string;
  status: "active" | "inactive";
  settings: OrganizationSettings;
  createdAt: string;
  updatedAt: string;
}
/** `settings` is partial here: sign-in populates only currency and timeZone. */
export type OrganizationSimple = Pick<Organization, "_id" | "name" | "code" | "logo"> & {
  settings?: Partial<OrganizationSettings>;
};

export type PermissionsMap = Partial<Record<HrmsModule, ModulePermissions>>;

// ─── Role ─────────────────────────────────────────────────────────────────────
export interface Role {
  _id: string;
  roleName: string;
  description?: string;
  permissions: PermissionsMap;
  isSystemRole: boolean;
  /** null / missing = shared by every organisation (2026-12-14: badge, copy, Super Admin-only edit). */
  organization?: string | { _id: string; name?: string } | null;
  createdAt: string;
  updatedAt: string;
}
export const isSharedRole = (r: Pick<Role, "organization">) => !r.organization;

export type RoleSimple = Pick<Role, "_id" | "roleName" | "description" | "isSystemRole">;

// ─── User ─────────────────────────────────────────────────────────────────────
export interface User {
  _id: string;
  name: string;
  email: string;
  role: Role | string;
  designation?: string;
  workSchedule?: WorkScheduleSimple | string | null;
  status: "active" | "inactive" | "invited";
  mustResetPassword?: boolean;
  /** Heads at least one department — earns the "My Team" attendance tab regardless of role permissions. */
  isDepartmentHead?: boolean;
  createdAt: string;
  updatedAt: string;
}

// ─── Work Schedule (shift + region + leave calendar) ─────────────────────────
export interface WorkSchedule {
  _id: string;
  name: string;
  description?: string;
  timeZone: string;
  loginTime: string;
  logoutTime: string;
  workDays: number[];
  halfDays: number[];
  graceMinutes: number;
  /** How long before the shift starts clock-in opens (minutes). */
  earlyClockInMinutes?: number;
  /** Fixed: judged by arrival time. Duration: loginTime/logoutTime become a punch window, judged by total hours worked. */
  mode: "fixed" | "duration";
  /** Duration mode only — hours required within the window for a full day. */
  requiredHours: number;
  status: "active" | "inactive";
  createdAt: string;
  updatedAt: string;
}

export type WorkScheduleSimple = Pick<
  WorkSchedule,
  "_id" | "name" | "timeZone" | "loginTime" | "logoutTime" | "workDays" | "halfDays" | "graceMinutes"
>;

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** A dated assignment of a work schedule (shift) to an employee — the
 *  building block for shift rotation; attendance resolves the assignment
 *  in force for a given date instead of one static schedule per employee. */
export interface RosterAssignment {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; designation?: string } | string | null;
  workSchedule?: WorkScheduleSimple | string | null;
  effectiveFrom: string;
  /** Null/absent = open-ended (still in force). */
  effectiveTo?: string | null;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

/** Per-org rule converting repeated lateness into a payroll deduction: the
 *  first `graceLates` late arrivals in a month are free, then every further
 *  `lateBlockSize` late arrivals count as one half-day Loss-of-Pay. */
export interface AttendancePenaltyPolicy {
  enabled: boolean;
  graceLates: number;
  lateBlockSize: number;
  unrecordedDaysUnpaid: boolean;
  /** The first day ("YYYY-MM-DD") an unrecorded day is unpaid; null for every past day. */
  unrecordedFrom?: string | null;
  /** What a new regularization proposes before anyone changes it. */
  defaultRegularizationStatus: RegularizationOutcome;
}

// ─── Department ──────────────────────────────────────────────────────────────
export type PersonKind = "Employee" | "User";

export interface PersonRef {
  _id: string;
  name: string;
  email?: string;
  employeeCode?: string;
}

export interface DepartmentMember {
  kind: PersonKind;
  ref: PersonRef | string;
}

export interface Department {
  _id: string;
  name: string;
  code?: string;
  description?: string;
  leader?: PersonRef | string | null;
  leaderKind?: PersonKind;
  /** Further leaders of the same team, equal to `leader` in authority. */
  coLeaders?: DepartmentMember[];
  members: DepartmentMember[];
  /** Refuses a mobile sign-in for this department's remote (wfh) members. */
  webOnlyForRemote?: boolean;
  /** Its new joiners get the sales steps of their first days. */
  isSales?: boolean;
  /** Its new joiners listen in on training calls on day 2 and write up what they observed. */
  callListening?: boolean;
  status: "active" | "inactive";
  employeeCount?: number;
  createdAt: string;
  updatedAt: string;
}

export type DepartmentSimple = Pick<Department, "_id" | "name" | "code">;

// ─── Employee ────────────────────────────────────────────────────────────────
export type EmploymentType = "full_time" | "part_time" | "contract" | "intern";
export type EmployeeStatus = "active" | "probation" | "on_leave" | "notice_period" | "terminated" | "resigned";

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  full_time: "Full-time",
  part_time: "Part-time",
  contract: "Contract",
  intern: "Intern",
};

/** How somebody left. Mirrors `resignationType` on the resignation record. */
export type ExitType = "resignation" | "termination" | "retirement" | "end_of_contract" | "absconding";
export const EXIT_TYPE_LABELS: Record<ExitType, string> = {
  resignation: "Resigned",
  termination: "Terminated",
  retirement: "Retired",
  end_of_contract: "Contract ended",
  absconding: "Absconded",
};

export const EMPLOYEE_STATUS_LABELS: Record<EmployeeStatus, string> = {
  active: "Active",
  probation: "Probation",
  on_leave: "On Leave",
  notice_period: "Notice Period",
  terminated: "Terminated",
  resigned: "Resigned",
};

/** The statuses that mean somebody has left, however they left. */
export const LEFT_STATUSES: EmployeeStatus[] = ["terminated", "resigned"];
export const hasLeft = (status?: EmployeeStatus | null) => !!status && LEFT_STATUSES.includes(status);

export type Title = "mr" | "mrs" | "ms" | "dr";
export type Gender = "male" | "female" | "other";
export type MaritalStatus = "married" | "unmarried";
export type EmployeeLocation = "india" | "dubai";
export const LOCATION_LABELS: Record<EmployeeLocation, string> = { india: "India", dubai: "Dubai" };

/** Where somebody works, which decides where they are allowed to punch. */
export type WorkMode = "office" | "wfh";
export const WORK_MODE_LABELS: Record<WorkMode, string> = { office: "Office", wfh: "Work from home" };

/** How closely remote staff are held to their registered browser. */
export type RemoteDevicePolicy = "off" | "flag" | "enforce";
export const REMOTE_DEVICE_LABELS: Record<RemoteDevicePolicy, string> = {
  off: "Not tracked",
  flag: "Flag anomalies",
  enforce: "Block other devices",
};

/** Why a punch was marked as coming from somewhere other than the registered device. */
export type DeviceAnomaly = "unknown_device" | "no_device" | "changed_device";
export const DEVICE_ANOMALY_LABELS: Record<DeviceAnomaly, string> = {
  unknown_device: "Punched from a device that isn't their registered one",
  no_device: "Punched from a browser that couldn't identify itself",
  changed_device: "Same device key, but the machine looked different",
};

// ─── Employee documents (location-driven onboarding) ─────────────────────────
export type DocumentType =
  | "passport"
  | "visa_copy"
  | "emirates_id"
  | "labour_card"
  | "aadhaar"
  | "photo"
  | "education_certificate"
  | "experience_certificate"
  | "signed_offer";

export interface DocRequirement {
  key: string;
  label: string;
  required: boolean;
  isPhoto?: boolean;
  accepts: DocumentType[];
}
export interface EmployeeDocument {
  type: DocumentType;
  fileName?: string;
  mimeType?: string;
  size?: number;
  uploadedAt?: string;
  /** Who put this on file — only "self" is the employee's own to replace or remove. */
  uploadedBy?: "self" | "hr";
  url: string;
}
/** A document or credential outside the fixed passport/visa/labour-card set. */
export interface EmployeeOtherDocument {
  _id: string;
  label: string;
  number?: string;
  issueDate?: string | null;
  expiryDate?: string | null;
  notes?: string;
  fileName?: string;
  fileUrl?: string;
  mimeType?: string;
  size?: number;
  uploadedAt?: string | null;
  /** Who added this entry — only "self" is the employee's own to edit or remove. */
  uploadedBy?: "self" | "hr";
}

/** What a person may request, and how much of it is left this month. */
export interface LeaveOptions {
  scheduleName: string | null;
  /** True when no schedule policy applies — every type stays available. */
  /** Retained for compatibility; always false — nothing is offered without a policy. */
  unrestricted: boolean;
  options: Array<{ type: string; label: string; days: number; period: LeavePeriod; paid: boolean; used: number; remaining: number; eligible: boolean; eligibleOn: string | null; eligibleAfterMonths: number; unlimited?: boolean }>;
}

export interface DocumentsResponse {
  location: EmployeeLocation | null;
  requirements: DocRequirement[];
  documents: EmployeeDocument[];
  photo: string;
}

export const TITLE_LABELS: Record<Title, string> = { mr: "Mr", mrs: "Mrs", ms: "Ms", dr: "Dr" };
export const GENDER_LABELS: Record<Gender, string> = { male: "Male", female: "Female", other: "Other" };
export const MARITAL_LABELS: Record<MaritalStatus, string> = { married: "Married", unmarried: "Unmarried" };
export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;

export interface Education {
  qualification?: string;
  from?: string;
  to?: string;
  institute?: string;
}
export interface Address {
  address?: string;
  city?: string;
  state?: string;
  country?: string;
}
export interface EmergencyContact {
  name?: string;
  relation?: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  phoneNumber?: string;
  email?: string;
}
export interface BankDetails {
  bankAccountNumber?: string;
  ibanIfsc?: string;
  bankName?: string;
  nameInBank?: string;
}
export interface FamilyMember {
  name?: string;
  relation?: string;
  dob?: string | null;
  phone?: string;
}
export interface Passport {
  passportNumber?: string;
  country?: string;
  issueDate?: string | null;
  expiryDate?: string | null;
}
export interface Visa {
  country?: string;
  type?: string;
  issueDate?: string | null;
  expiryDate?: string | null;
}
export interface LabourCard {
  cardNumber?: string;
  issueDate?: string | null;
  expiryDate?: string | null;
}
export interface EmiratesId {
  idNumber?: string;
  issueDate?: string | null;
  expiryDate?: string | null;
}
export const VISA_TYPES = [
  "Employment", "Residence", "Visit", "Tourist", "Business", "Student", "Dependent", "Transit", "Golden", "Other",
] as const;
export type EmployeeRef = { _id: string; name: string; employeeCode?: string; designation?: string };

export interface Employee {
  _id: string;
  employeeCode: string;
  name: string;
  email?: string;
  phone?: string;
  department?: DepartmentSimple | string | null;
  designation?: string;
  workSchedule?: WorkScheduleSimple | string | null;
  user?: { _id: string; name: string; email: string } | string | null;
  employmentType: EmploymentType;
  joiningDate?: string | null;
  status: EmployeeStatus;
  /** Present only on leavers — how and when they went. */
  exitType?: ExitType | null;
  lastWorkingDay?: string | null;
  location?: EmployeeLocation;
  /** Absent on records written before the field existed; those are office. */
  workMode?: WorkMode;
  /** Forces kiosk-only punching for this person, regardless of workMode. */
  kioskOnly?: boolean;
  /** Exempts this person from their department's mobile-login block. */
  mobileLoginAllowed?: boolean;
  /** Exempts this person from attendance entirely — no nagging, no payroll impact. */
  attendanceExempt?: boolean;
  /** The one browser this person may punch from, when binding is on. */
  trustedDevice?: {
    label?: string;
    boundAt?: string;
    boundIp?: string;
    lastSeenAt?: string | null;
  } | null;
  salary?: number;
  currency?: string;
  photo?: string;
  /** Servable URL for `photo`; empty when none is set. */
  photoUrl?: string;
  otherDocuments?: EmployeeOtherDocument[];
  documents?: EmployeeDocument[];

  // Personal
  title?: Title;
  gender?: Gender;
  personalEmail?: string;
  mobileNumber?: string;
  dob?: string | null;
  bloodGroup?: string;
  nationality?: string;
  maritalStatus?: MaritalStatus;

  // Employment
  oldCompanyExperience?: string;
  confirmationDate?: string | null;
  probationPeriodDays?: number;
  /** Why somebody left, against whichever exit status was set. */
  exitReason?: string;
  noticePeriodDays?: number;
  reportingTo?: EmployeeRef | { _id: string; name: string; email?: string } | string | null;
  reportingToKind?: "Employee" | "User";

  // Bank / education / addresses / emergency
  bank?: BankDetails;
  education?: Education[];
  currentAddress?: Address;
  permanentAddress?: Address;
  emergencyContacts?: EmergencyContact[];
  familyMembers?: FamilyMember[];
  passport?: Passport;
  visa?: Visa;
  /** HR says no UAE visa applies — the visa popup never shows. */
  visaNotRequired?: boolean;
  labourCard?: LabourCard;
  emiratesId?: EmiratesId;

  createdAt: string;
  updatedAt: string;
}

// ─── Auth ─────────────────────────────────────────────────────────────────────
export interface AuthUser {
  _id: string;
  name: string;
  email: string;
  role: Role;
  organization?: OrganizationSimple | string | null;
  designation?: string;
  status: "active" | "inactive" | "invited";
  profileCompleted?: boolean;
  /** Heads at least one department — earns the "My Team" attendance tab regardless of role permissions. */
  isDepartmentHead?: boolean;
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

// ─── API ──────────────────────────────────────────────────────────────────────
export interface ApiResponse<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  errors?: unknown;
  pagination?: PaginationMeta;
}

export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface PaginatedResult<T> {
  data: T[];
  pagination: PaginationMeta;
}

// ─── Attendance ─────────────────────────────────────────────────────────────
export type AttendanceStatus =
  | "present" | "absent" | "late" | "half_day" | "early_out" | "on_leave" | "holiday" | "weekend" | "wfh";

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: "Present",
  absent: "Absent",
  late: "Late",
  half_day: "Half Day",
  early_out: "Early Out",
  on_leave: "On Leave",
  holiday: "Holiday",
  weekend: "Weekend",
  wfh: "Work From Home",
};

/** Department, its head, and the person's usual shift — shown beside attendance. */
export interface StaffInfo { department: string; head: string; shift: string }

export interface Attendance {
  _id: string;
  user: Pick<User, "_id" | "name" | "email" | "designation"> | string;
  staff?: StaffInfo | null;
  date: string;
  timeZone: string;
  checkIn?: string | null;
  checkOut?: string | null;
  status: AttendanceStatus;
  workedMinutes: number;
  lateMinutes: number;
  note?: string;
  /**
   * Set when a punch that day came from somewhere other than the registered
   * device. Flattened from the punch sources by the server, the same way the
   * day view gets it, so both tabs flag the same day.
   */
  deviceAnomaly?: DeviceAnomaly | null;
  /** The machine that punch came from — named only when it was flagged. */
  deviceLabel?: string | null;
  /** Where and from what the day was started, taken from the check-in punch. */
  punchDevice?: string | null;
  punchIp?: string | null;
  /** "Dubai, DU, AE" — as much of it as the IP lookup could give. */
  punchPlace?: string | null;
  /** The GPS fix as a street address: road, area, city, district, state, country. */
  punchAddress?: string | null;
  /** The same address as the geocoder phrases it, for the tooltip. */
  punchAddressFull?: string | null;
  /** The way out, so the two ends of a day can be read against each other. */
  punchOutDevice?: string | null;
  punchOutIp?: string | null;
  punchOutAddress?: string | null;
  punchOutAddressFull?: string | null;
  punchOutCoords?: { latitude: number; longitude: number } | null;
  /** "device" | "ip" | "location" — empty when clocking in and out agree. */
  punchDiffers?: string[];
  /** Distance between the two fixes, where both ends had one. */
  punchMovedMetres?: number | null;
  punchCoords?: { latitude: number; longitude: number } | null;
  /** Why there is no fix, when there is none: denied, unavailable, unsupported. */
  punchLocationSource?: "gps" | "denied" | "unavailable" | "unsupported" | null;
  punchMethod?: "web" | "face" | "manual" | null;
  createdAt: string;
  updatedAt: string;
}

// ─── Leave ──────────────────────────────────────────────────────────────────
/** Built-in leave slugs. A work schedule may define others of its own. */
export type BuiltinLeaveType =
  | "annual" | "sick" | "casual" | "unpaid" | "maternity" | "paternity" | "wfh" | "comp_off" | "certified_sick";
/** Any leave slug — built-in, or one a schedule defines. */
export type LeaveType = BuiltinLeaveType | (string & {});
export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled";

export const LEAVE_TYPE_LABELS: Record<BuiltinLeaveType, string> = {
  annual: "Annual",
  sick: "Sick",
  casual: "Casual",
  unpaid: "Unpaid",
  maternity: "Maternity",
  paternity: "Paternity",
  wfh: "Work From Home",
  comp_off: "Comp-Off",
  certified_sick: "Certified Sick",
};

/** Sick leave held to a medical certificate — see the leave dialog. */
export const CERTIFIED_SICK = "certified_sick";

/** Every built-in slug, for pickers that offer the standard set. */
export const BUILTIN_LEAVE_TYPES = Object.keys(LEAVE_TYPE_LABELS) as BuiltinLeaveType[];

/** Display name for a slug — the schedule's own label wins over the built-in. */
export function leaveTypeLabel(type: LeaveType, label?: string): string {
  return label?.trim() || LEAVE_TYPE_LABELS[type as BuiltinLeaveType] || type;
}

// ─── Approval workflow (configurable multi-step approval chains) ────────────
export type ApprovableModule = "leave" | "regularization" | "reimbursements" | "confirmations";

export interface ApprovalWorkflowStep {
  order: number;
  role: { _id: string; roleName: string } | string;
  label?: string;
}
export interface ApprovalWorkflow {
  _id: string;
  module: ApprovableModule;
  enabled: boolean;
  steps: ApprovalWorkflowStep[];
  createdAt: string;
  updatedAt: string;
}
/** Snapshotted onto a record at creation — later workflow edits don't retroactively change it. */
export interface ApprovalStepSnapshot {
  order: number;
  role: string;
  roleName: string;
  label?: string;
}
export interface ApprovalTrailEntry {
  step: number;
  roleName?: string;
  by: { _id: string; name: string } | string;
  action: "approved" | "rejected";
  note?: string;
  at: string;
}
/** Shared workflow-state fields mixed into every approvable record. */
export interface WorkflowState {
  workflowStep?: number | null;
  workflowTotalSteps?: number | null;
  approvalSteps?: ApprovalStepSnapshot[];
  approvalTrail?: ApprovalTrailEntry[];
}

export interface LeaveRequest extends WorkflowState {
  _id: string;
  user: Pick<User, "_id" | "name" | "email" | "designation"> | string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  halfDay: boolean;
  days: number;
  timeZone: string;
  reason?: string;
  status: LeaveStatus;
  reviewedBy?: Pick<User, "_id" | "name" | "email"> | string | null;
  reviewedAt?: string | null;
  reviewNote?: string;
  /** Certified Sick Leave: the medical certificate, its link, and when it is due. */
  certificate?: { fileName?: string; uploadedAt?: string } | null;
  certificateUrl?: string | null;
  certificateDueAt?: string | null;
  /** Set when a certified sick request became unpaid leave, and why. */
  convertedFrom?: string | null;
  conversionReason?: "no_certificate" | "rejected" | null;
  /** HR's hand changes of status, oldest first. */
  statusHistory?: Array<{ from: string; to: string; by?: { _id: string; name: string } | string | null; note?: string; at: string }>;
  /** Comp-off leave: the worked days it is taken against (2026-11-28); empty on older requests. */
  compOffCredits?: Array<{ _id: string; date: string; amount: number } | string>;
  createdAt: string;
  updatedAt: string;
}

/** A worked day still free to take as comp-off leave — GET /comp-off/mine/days. */
export interface CompOffDay { id: string; date: string; amount: number; remaining: number; reason: string }

/** A worked day as the HRMS stores it: local midnight, read back as its own day wherever this runs. */
export const fmtWorkedDay = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })
    .format(new Date(Math.round(new Date(iso).getTime() / 86_400_000) * 86_400_000));

/** "Fri 14 Nov 2026, Sat 15 Nov 2026" — a comp-off request's worked days, or "" when it names none. */
export const workedDaysLabel = (l: Pick<LeaveRequest, "compOffCredits">) =>
  (l.compOffCredits ?? []).filter((c): c is { _id: string; date: string; amount: number } => typeof c === "object" && !!c?.date)
    .map((c) => fmtWorkedDay(c.date)).join(", ");

// ─── Holiday (leave calendar) ────────────────────────────────────────────────
export type HolidayType = "public" | "company" | "optional";

export interface Holiday {
  _id: string;
  name: string;
  date: string;
  timeZone: string;
  type: HolidayType;
  recurring: boolean;
  workSchedule?: WorkScheduleSimple | string | null;
  /** Whose calendar this belongs to; null is everybody's. */
  workMode?: "office" | "wfh" | null;
  /** True where the date may move — a holiday set by moon sighting. */
  provisional?: boolean;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

// ─── Leave policy (balances & accrual) ─────────────────────────────────────────
// comp_off is earned per off-day-worked event, not an annual accrual — it never
// gets a LeavePolicy row, so policy/balance types exclude it deliberately.
/**
 * Types the org-level annual policy covers.
 *
 * Deliberately the built-in set: an annual entitlement is a company-wide
 * arrangement, whereas custom types are defined by, and belong to, a single
 * work schedule.
 */
export type PolicyLeaveType = Exclude<BuiltinLeaveType, "comp_off">;

export type LeavePeriod = "month" | "year";
export const LEAVE_PERIOD_LABELS: Record<LeavePeriod, string> = { month: "Every month", year: "Every year" };

export interface LeavePolicy {
  _id: string;
  /** Open slug — organizations can name leave the built-in set doesn't cover. */
  type: string;
  /** Display name for a type the built-in list doesn't cover. */
  label?: string;
  /** The work schedule this covers; null applies to everyone in the org. */
  workSchedule?: { _id: string; name: string } | string | null;
  /** Office or remote staff; null covers both. Beats `workSchedule`. */
  workMode?: "office" | "wfh" | null;
  /** How many days `period` grants. */
  days: number;
  period: LeavePeriod;
  /** Unpaid leave becomes Loss of Pay on the payslip. */
  paid: boolean;
  /** Months of service before this leave can be taken. 0 = from day one. */
  eligibleAfterMonths: number;
  carryForwardLimit: number;
  /** How far ahead a request longer than `noticeThresholdDays` must be raised. 0 = no such rule. */
  minNoticeDays: number;
  /** The length that triggers `minNoticeDays`. Meaningless while that is 0. */
  noticeThresholdDays: number;
  /** When it started governing; null means it always has. */
  effectiveFrom?: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface LeaveBalance {
  type: string;
  label: string;
  year: number;
  period: LeavePeriod;
  paid: boolean;
  /** Days the policy grants per its own period. */
  days: number;
  /** What this period grants them — the full days once eligible, else 0. */
  accrued: number;
  carriedForward: number;
  /** Manual corrections and imported opening balances. */
  adjustment?: number;
  used: number;
  balance: number;
  eligibleAfterMonths: number;
  eligible: boolean;
  /** The date they qualify, or null if already or unknown. */
  eligibleOn: string | null;
  /** True when there is no joining date to measure service from. */
  joiningDateMissing: boolean;
}

// Common IANA time zones for the pickers.
export const TIME_ZONES = [
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Riyadh",
  "Asia/Singapore",
  "Europe/London",
  "America/New_York",
  "UTC",
] as const;

// ─── Attendance Regularization ───────────────────────────────────────────────
/** Attendance statuses a regularization can set on approval. */
export type RegularizationOutcome = "present" | "half_day" | "wfh" | "early_out";
export const REGULARIZATION_OUTCOMES: RegularizationOutcome[] = ["present", "half_day", "wfh", "early_out"];

export type RegularizationType = "missing_checkin" | "missing_checkout" | "wrong_time" | "absent_correction" | "early_checkout";
export type RegularizationStatus = "pending" | "approved" | "rejected" | "cancelled";

export const REGULARIZATION_TYPE_LABELS: Record<RegularizationType, string> = {
  missing_checkin: "Missing Check-in",
  missing_checkout: "Missing Check-out",
  wrong_time: "Wrong Time",
  absent_correction: "Absent Correction",
  early_checkout: "Early Checkout",
};

export interface Regularization extends WorkflowState {
  _id: string;
  user: { _id: string; name: string; email?: string; designation?: string } | string;
  date: string;
  timeZone: string;
  type: RegularizationType;
  /** Status the day takes when this is approved. */
  resultingStatus?: RegularizationOutcome;
  requestedCheckIn?: string | null;
  requestedCheckOut?: string | null;
  reason?: string;
  status: RegularizationStatus;
  /** Where this sat in the requester's month — 4 means their fourth. */
  monthlyIndex?: number;
  /** Past the month's allowance, so the reporting manager has to sign it off. */
  escalated?: boolean;
  escalatedTo?: { _id: string; name: string } | string | null;
  reviewedBy?: { _id: string; name: string } | string | null;
  reviewedAt?: string | null;
  reviewNote?: string;
  createdAt: string;
  updatedAt: string;
}

/** A day this month a regularization could fix — not yet raised for it. */
export type MissedRegularizationKind = "not_marked" | "half_day" | "late" | "early_out";

export interface MissedRegularizationDay {
  /** YYYY-MM-DD, local to the employee's own shift. */
  date: string;
  kind: MissedRegularizationKind;
  checkIn: string | null;
  checkOut: string | null;
}

export const MISSED_REGULARIZATION_LABELS: Record<MissedRegularizationKind, string> = {
  not_marked: "Not marked",
  half_day: "Half day",
  late: "Late",
  early_out: "Left early",
};

// ─── Self attendance (clock-in/out) ──────────────────────────────────────────
export interface ShiftInfo {
  shiftStart: string;
  shiftEnd: string;
  windowOpen: string;
  lateThreshold: string;
  halfDayThreshold: string;
  serverNow: string;
}

/**
 * What the browser volunteers when someone punches from the web app. The
 * server records the IP, country and device itself — those are not ours to
 * send, and would be worthless if they were.
 */
export interface PunchClientContext {
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  locationSource?: "gps" | "denied" | "unavailable" | "unsupported";
  timeZone?: string;
  /** Identifies this browser when attendance is tied to one device. */
  deviceKey?: string;
  deviceLabel?: string;
  deviceFingerprint?: string;
}

export interface AttendanceToday {
  attendance: Attendance | null;
  schedule: {
    timeZone: string; loginTime: string; logoutTime: string; graceMinutes: number;
    /** Fixed: judged by arrival time. Duration: loginTime/logoutTime become a punch window, judged by total hours worked. */
    mode?: "fixed" | "duration";
    /** Duration mode only. */
    requiredHours?: number;
  };
  shift: ShiftInfo;
  punchPolicy: {
    /** null when no employee record stands behind the login, so no policy applies. */
    workMode: WorkMode | null;
    /** False for office staff once the organization enforces kiosk check-in. */
    canSelfPunch: boolean;
    /** They may still close a session they opened here before it was enforced. */
    canFinishOpenSession: boolean;
    device: {
      /** How closely this person is held to their registered browser. */
      policy: RemoteDevicePolicy;
      /** A browser is already registered; a different one will be refused. */
      registered: boolean;
      label: string | null;
    };
    /** A work-from-home punch will be refused without a location fix. */
    locationRequired?: boolean;
  };
}

// ─── Payslip ─────────────────────────────────────────────────────────────────
export type PayslipStatus = "draft" | "issued" | "paid";

/**
 * Statuses HR may set by hand.
 *
 * "paid" is missing on purpose: it asserts that money left a bank account,
 * which happens in the accounts system and arrives here over the payroll
 * integration. The API refuses it too — this is the screen agreeing.
 */
export const HR_SETTABLE_PAYSLIP_STATUSES = ["draft", "issued"] as const;
export type HrSettablePayslipStatus = (typeof HR_SETTABLE_PAYSLIP_STATUSES)[number];

export type PayrollBatchStatus =
  | "draft" | "submitted" | "in_finance" | "approved" | "partially_paid" | "paid" | "returned";

export const PAYROLL_BATCH_LABELS: Record<PayrollBatchStatus, string> = {
  draft: "Not submitted",
  submitted: "With accounts",
  in_finance: "Accounts reviewing",
  approved: "Approved for payment",
  partially_paid: "Partly paid",
  paid: "Paid",
  returned: "Sent back by accounts",
};

/**
 * One currency's share of a payroll month.
 *
 * A month can pay some people in dirhams and others in rupees, and the two are
 * never added together — that sum was printed as AED and was out by the whole
 * rupee payroll. A total is a list of these instead.
 */
export interface PayrollCurrencyTotals {
  currency: string;
  employeeCount: number;
  grossTotal: number;
  deductionTotal: number;
  netTotal: number;
}

export interface PayrollBatch {
  month: string;
  status: PayrollBatchStatus;
  exists: boolean;
  editable: boolean;
  /** The headline currency — what `employeeCount` and the three totals are in. */
  currency: string;
  employeeCount: number;
  grossTotal: number;
  deductionTotal: number;
  netTotal: number;
  /** Every currency in the month, the headline first. Absent from an older server. */
  byCurrency?: PayrollCurrencyTotals[];
  submittedAt: string | null;
  approvedAt: string | null;
  paidAt: string | null;
  returnedAt: string | null;
  returnReason: string;
  financeRunId: string;
  history: Array<{ from: string; to: string; at: string; actor: string; note?: string }>;
}

export interface PayrollPreflight {
  month: string;
  status: PayrollBatchStatus;
  canSubmit: boolean;
  /** Refusals. Submit is blocked while any remain. */
  blockers: string[];
  /** Things worth knowing that do not stop the handover. */
  warnings: string[];
  /** The headline currency's figures, and `byCurrency` for every currency in the month. */
  totals: {
    currency?: string;
    employeeCount: number;
    grossTotal: number;
    deductionTotal: number;
    netTotal: number;
    byCurrency?: PayrollCurrencyTotals[];
  };
}
export const PAYSLIP_STATUS_LABELS: Record<PayslipStatus, string> = { draft: "Draft", issued: "Issued", paid: "Paid" };

export interface PayslipLine { label: string; amount: number }

export interface PayslipEmployeeRef {
  _id: string; name: string; employeeCode: string; designation?: string;
  department?: string; salary?: number; currency?: string;
}

export interface Payslip {
  _id: string;
  employee: PayslipEmployeeRef | string;
  user?: string | null;
  month: string;
  monthDate: string;
  currency: string;
  earnings: PayslipLine[];
  deductions: PayslipLine[];
  grossPay: number;
  totalDeductions: number;
  netPay: number;
  workingDays?: number;
  paidDays?: number;
  lopDays?: number;
  status: PayslipStatus;
  /** Set when the figures came from an imported salary sheet. */
  imported?: { at?: string } | null;
  /** From the detail endpoint: which lines the payslip works out itself, parallel to the arrays. */
  auto?: { earnings: boolean[]; deductions: boolean[] };
  issuedBy?: { _id: string; name: string } | string | null;
  issuedAt?: string | null;
  paidAt?: string | null;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PayslipSummary {
  present: number; late: number; half: number; absent: number;
  unpaidLeaveDays: number; lopDays: number; latePenaltyDays: number; salary: number; currency: string;
  /** Approved leave and holidays falling on working days — both paid. */
  paidLeaveDays?: number;
  holidayDays?: number;
  /**
   * Lines the payslip adds by itself — reimbursements, overtime, one-time
   * items. Shown so the form previews the payslip it will actually create;
   * never submitted back, since the server re-derives them.
   */
  autoEarnings?: PayComponentLine[];
  autoDeductions?: PayComponentLine[];
  /** The salary breakup in force — Basic plus any structure components. */
  earnings?: PayComponentLine[];
  structureDeductions?: PayComponentLine[];
  structureName?: string | null;
  /** Scheduled working days in the month, and those left after unpaid days. */
  workingDays?: number;
  paidDays?: number;
  /** Working days with attendance, leave or a holiday — and those with none. */
  recordedDays?: number;
  unrecordedDays?: number;
  /** How many of the unrecorded days are still to come this month. */
  unrecordedFutureDays?: number;
  /** Whether the organization charges those days as loss of pay. */
  unrecordedDaysUnpaid?: boolean;
  /** How many were charged — past days, from the date the rule counts from. */
  unrecordedChargedDays?: number;
  /** Contractual gross cut to the part of the month they were employed. */
  proratedGross?: number;
  /** 1 unless they joined or left mid-month, when it is their share of it. */
  employedShare?: number;
  /** First and last day on the payroll, when either falls inside the month. */
  employment?: { from: string | null; to: string | null };
  /** Days of salary this month is worth for them — 30, or their share of it. */
  salaryDays?: number;
  /** What attendance alone came to, and HR's own figure when one was set. */
  attendanceLopDays?: number;
  lopOverride?: LopOverride | null;
}

/** HR's loss-of-pay days for one person's month, in place of attendance's. */
export interface LopOverride {
  days: number;
  reason: string;
  by: string | null;
  at: string;
}

// ─── Monthly payroll run ─────────────────────────────────────────────────────
export interface PayComponentLine {
  label: string;
  amount: number;
}
export interface PayrollRunRow {
  employee: { _id: string; name: string; employeeCode?: string; joiningDate?: string | null };
  currency: string;
  /** Full monthly salary, before a joiner's or leaver's part-month cut. */
  monthlySalary?: number;
  /** Gross of all earnings (Basic + allowances). */
  salary: number;
  /** Earning lines from the salary structure (Basic first), else a single Basic. */
  earnings: PayComponentLine[];
  /** Name of the salary structure in force, or null when on plain salary. */
  structureName: string | null;
  /** Recurring deduction lines from the salary structure. */
  structureDeductions: PayComponentLine[];
  lopDays: number;
  /** Scheduled working days in the month — what lopDays is out of. */
  workingDays?: number;
  lopAmount: number;
  /** What one lost day costs (salary ÷ 30), as the server priced it. */
  lopPerDay?: number;
  latePenaltyDays: number;
  latePenaltyAmount: number;
  loanTotal: number;
  /** Salary-advance recoveries this month — their own column on the salary sheet. */
  advanceTotal?: number;
  oneTimePayments: number;
  oneTimeDeductions: number;
  /** Approved expense reimbursements paid out this month (earnings). */
  reimbursements: number;
  /** Overtime paid out this month (earnings). */
  overtime: number;
  totalDeductions: number;
  netPay: number;
  /** id of the existing payslip for this month, or null if not generated. */
  payslipId: string | null;
  /** null → no payslip generated for this month yet. */
  status: PayslipStatus | null;
  /** When the payslip's figures came from an imported salary sheet. */
  importedAt?: string | null;
  attendanceLopDays?: number;
  lopOverride?: LopOverride | null;
  /** Past working days with nothing recorded, and whether payroll charges them. */
  unmarkedDays?: number;
  unmarkedCharged?: boolean;
  /** Left out of this month on purpose: no salary, nothing deducted. */
  muted?: { reason: string; by: string | null; at: string } | null;
}
export interface PayrollRun {
  month: string;
  rows: PayrollRunRow[];
  /** People a final settlement already paid off, left out of this run — with any payslip they still have for it. */
  leftOut?: PayrollLeftOut[];
}
export interface PayrollLeftOut {
  employee: { _id: string; name: string; employeeCode?: string };
  label: string;
  amount: number;
  month: string;
  financeStatus: "paid" | "with_finance";
  paymentRef?: string | null;
  paidOn?: string | null;
  payslip?: { _id: string; status: string } | null;
}

/** One salary-sheet figure set: the sheet's, or the system's for comparison. */
export interface SheetFigures {
  gross: number; lopDays: number; loan: number; advance: number; lop: number; other: number; net: number;
}
export interface SalarySheetImportRow {
  line: number;
  code: string;
  name: string;
  employee: { _id: string; name: string } | null;
  action: "create" | "replace" | "skip";
  errors: string[];
  warnings: string[];
  sheet: SheetFigures & { paidDays: number; totalDeductions: number };
  system: (SheetFigures & { status: PayslipStatus | null; imported: boolean }) | null;
}
export interface SalarySheetImportResult {
  month: string;
  fileName: string;
  /** Why the month can't be imported into, when it has gone to accounts. */
  locked: string | null;
  rows: SalarySheetImportRow[];
  skipped: Array<{ line: number; name: string; reason: string }>;
  /** On this month's payroll but not in the sheet — left alone. */
  missing: Array<{ name: string; code: string }>;
  /** A SALARY ADVANCE in the sheet with no advance recorded in HRMS behind it. */
  advancesNotOnRecord?: Array<{ code: string; name: string; amount: number }>;
  counts: { create: number; replace: number; errors: number; warnings: number };
  applied: null | { created: number; replaced: number; failed: Array<{ code: string; name: string; error: string }> };
}

export interface SalaryRegisterRow {
  employee: { _id: string; name: string; employeeCode?: string; designation?: string };
  currency: string;
  bank: { iban: string; accountNumber: string; bankName: string; nameInBank: string };
  earnings: PayComponentLine[];
  deductions: PayComponentLine[];
  structureName: string | null;
  gross: number;
  totalDeductions: number;
  net: number;
}
export interface SalaryRegister {
  month: string;
  currency: string;
  rows: SalaryRegisterRow[];
  totals: { gross: number; deductions: number; net: number; count: number };
}

export interface PayrollChecklistItem {
  _id: string;
  label: string;
  link?: string;
  order: number;
  createdAt: string;
  updatedAt: string;
}

// ─── One-time payment / deduction ─────────────────────────────────────────────
export type OneTimeKind = "payment" | "deduction";
export const ONE_TIME_KIND_LABELS: Record<OneTimeKind, string> = { payment: "Payment", deduction: "Deduction" };
export interface OneTimeAdjustment {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; currency?: string } | string | null;
  kind: OneTimeKind;
  label: string;
  amount: number;
  month: string;
  notes?: string;
  applied: boolean;
  /** Forgiven through an approved removal request rather than collected. */
  waived?: boolean;
  /** "finance": paid directly by finance, never on a payslip. */
  payVia?: "payslip" | "finance";
  financeStatus?: OneTimeFinanceStatus | null;
  paidOn?: string | null;
  paymentMethod?: string;
  paymentRef?: string;
  financeNote?: string;
  /** Settles everything with the person: payroll leaves them out from its month on. */
  finalSettlement?: boolean;
  createdAt: string;
  updatedAt: string;
}
export type OneTimeFinanceStatus = "with_finance" | "paid" | "rejected";
export const ONE_TIME_FINANCE_STATUS_LABELS: Record<OneTimeFinanceStatus, string> = {
  with_finance: "With finance",
  paid: "Paid",
  rejected: "Rejected by finance",
};

// ─── Deduction removal request ───────────────────────────────────────────────
export type DeductionSourceType = "loan" | "adjustment";
export type DeductionRemovalStatus = "pending" | "approved" | "rejected";
export const DEDUCTION_REMOVAL_STATUS_LABELS: Record<DeductionRemovalStatus, string> = {
  pending: "Pending", approved: "Approved", rejected: "Rejected",
};

/** Something an employee could ask to have removed from an upcoming month's pay. */
export interface EligibleDeduction {
  sourceType: DeductionSourceType;
  sourceId: string;
  label: string;
  amount: number;
  alreadyRequested: boolean;
}

export interface DeductionRemovalRequest {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string } | string | null;
  month: string;
  sourceType: DeductionSourceType;
  sourceId: string;
  sourceLabel: string;
  amount: number;
  reason: string;
  status: DeductionRemovalStatus;
  reviewedBy?: { _id: string; name: string; email?: string } | string | null;
  reviewNote?: string;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── Reimbursement claim ──────────────────────────────────────────────────────
export type ReimbursementCategory =
  | "travel" | "food" | "accommodation" | "medical" | "communication" | "fuel" | "supplies" | "other";
/** hr_approved: HR approved it and it waits on finance, which pays it or refuses it (2026-11-16). */
export type ReimbursementStatus = "pending" | "hr_approved" | "approved" | "rejected" | "paid";
export const REIMBURSEMENT_CATEGORY_LABELS: Record<ReimbursementCategory, string> = {
  travel: "Travel", food: "Food", accommodation: "Accommodation", medical: "Medical",
  communication: "Communication", fuel: "Fuel", supplies: "Supplies", other: "Other",
};
export const REIMBURSEMENT_STATUS_LABELS: Record<ReimbursementStatus, string> = {
  pending: "Pending", hr_approved: "Waiting for finance", approved: "Approved", rejected: "Rejected", paid: "Paid",
};
export interface Reimbursement extends WorkflowState {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; currency?: string } | string | null;
  user?: string | null;
  category: ReimbursementCategory;
  title: string;
  amount: number;
  expenseDate: string;
  month: string;
  description?: string;
  receiptUrl?: string;
  status: ReimbursementStatus;
  reviewedBy?: { _id: string; name: string } | string | null;
  reviewedAt?: string;
  reviewNote?: string;
  /** Paid out in this payslip (HR's approval final). */
  payslip?: string | null;
  /** Who refused it — HR here, or finance. */
  rejectedBy?: "hr" | "finance" | null;
  /** What was claimed, when finance paid a different amount — `amount` is then what was paid. */
  requestedAmount?: number | null;
  /** Finance's half: its expense number, when and how it paid, its note. */
  financeRef?: string;
  paidOn?: string | null;
  paymentMethod?: string;
  financeNote?: string;
  financeReviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── Overtime ─────────────────────────────────────────────────────────────────
export interface Overtime {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; currency?: string } | string | null;
  date: string;
  hours: number;
  hourlyRate: number;
  multiplier: number;
  amount: number;
  month: string;
  notes?: string;
  applied: boolean;
  createdAt: string;
  updatedAt: string;
}

// ─── Asset ────────────────────────────────────────────────────────────────────
/**
 * Open, not a union of seven.
 *
 * The register holds twenty-odd kinds of thing and grows whenever the business
 * buys something new, so the labels below are what we know how to write nicely
 * rather than what is allowed. Anything else falls back to a readable version
 * of its own slug — see `assetCategoryLabel`.
 */
export type AssetCategory = string;
export type AssetCondition = "new" | "good" | "fair" | "poor" | "damaged";
export type AssetStatus = "available" | "assigned" | "maintenance" | "retired";
export const ASSET_CATEGORY_LABELS: Record<string, string> = {
  laptop: "Laptop", phone: "Phone", monitor: "Monitor", furniture: "Furniture",
  vehicle: "Vehicle", sim_card: "SIM Card", mouse: "Mouse", keyboard: "Keyboard",
  headphone: "Headphone", tablet: "Tablet", telephone: "Telephone", camera: "Camera",
  clock: "Clock", speaker: "Speaker", printer: "Printer", charger: "Charger",
  mini_pc: "Mini PC", pos_machine: "POS Machine", uniform: "Uniform",
  accounts_equipment: "Accounts Equipment", first_aid: "First Aid", other: "Other",
};
/** The label we know, or the slug made readable: "pos_machine" → "Pos Machine". */
export const assetCategoryLabel = (c?: string | null): string =>
  (c && ASSET_CATEGORY_LABELS[c]) ||
  (c ? c.replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase()) : "—");
export const ASSET_CONDITION_LABELS: Record<AssetCondition, string> = {
  new: "New", good: "Good", fair: "Fair", poor: "Poor", damaged: "Damaged",
};
export const ASSET_STATUS_LABELS: Record<AssetStatus, string> = {
  available: "Available", assigned: "Assigned", maintenance: "Maintenance", retired: "Retired",
};
export interface AssetHistoryEntry {
  action: "issued" | "returned" | "sent_to_maintenance" | "retired";
  employee?: { _id: string; name: string; employeeCode?: string } | string | null;
  /** Set instead of `employee` when it went to, or came back from, a department. */
  department?: { _id: string; name: string; code?: string } | string | null;
  date: string;
  condition?: AssetCondition;
  notes?: string;
}
export type OfficeKeepingStatus = "requested" | "arriving" | "sorted" | "cancelled";

export const OFFICE_KEEPING_STATUS_LABELS: Record<OfficeKeepingStatus, string> = {
  requested: "Requested",
  arriving: "On the way",
  sorted: "Sorted",
  cancelled: "Cancelled",
};

export interface OfficeKeepingStep {
  status: OfficeKeepingStatus;
  at: string;
  by?: Pick<User, "_id" | "name"> | string | null;
  note?: string;
}

export interface OfficeKeepingRequest {
  _id: string;
  issue: string;
  location: string;
  /** Empty when none was attached. */
  photoUrl: string;
  requestedBy?: Pick<User, "_id" | "name" | "email"> | string | null;
  status: OfficeKeepingStatus;
  handledBy?: Pick<User, "_id" | "name"> | string | null;
  history: OfficeKeepingStep[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MeetingRoom {
  _id: string;
  name: string;
  location?: string;
  capacity: number;
  active: boolean;
  notes?: string;
}

export type ReviewOutcome = "on_track" | "needs_improvement" | "performance_plan";
export const REVIEW_OUTCOME_LABELS: Record<ReviewOutcome, string> = {
  on_track: "On track",
  needs_improvement: "Needs improvement",
  performance_plan: "Performance plan",
};
export interface MeetingReview {
  rating?: number | null;
  strengths?: string;
  improvements?: string;
  actions?: Array<{ text: string; dueDate?: string | null }>;
  outcome?: ReviewOutcome | null;
  writtenBy?: string | null;
  writtenAt?: string | null;
  acknowledgedAt?: string | null;
}
export interface MeetingBooking {
  _id: string;
  room?: Pick<MeetingRoom, "_id" | "name" | "location" | "capacity"> | string | null;
  /** "review": a review meeting about one employee. */
  kind?: "meeting" | "review";
  mode?: "room" | "online" | "place";
  meetingLink?: string;
  placeAddress?: string;
  placeMapUrl?: string;
  reviewee?: { _id: string; name: string; employeeCode?: string; designation?: string } | string | null;
  revieweeUser?: Pick<User, "_id" | "name" | "email"> | string | null;
  recordingLink?: string;
  heldAt?: string | null;
  review?: MeetingReview | null;
  /** A review meeting the viewer may not read — shown only as a taken slot. */
  restricted?: boolean;
  /** The link exists but is only handed out through the join page. */
  hasLink?: boolean;
  /** Who opened it through HRMS, and where they were against their clock-in. */
  joins?: Array<{
    user: Pick<User, "_id" | "name"> | string;
    at: string;
    clockedIn: boolean;
    distanceMetres?: number | null;
    sameLocation?: boolean | null;
    /** Whole minutes after the start; absent on joins recorded before this was kept. */
    lateMinutes?: number | null;
  }>;
  /** Whether this viewer is shown who joined — the organiser, HR and the department head. */
  joinsVisible?: boolean;
  title: string;
  agenda?: string;
  /** An instant, not a wall-clock reading. */
  start: string;
  end: string;
  timeZone: string;
  organizer: Pick<User, "_id" | "name" | "email"> | string | null;
  /** Made by another system — the LMS's class pods (2026-10-18): whose it is, as that system names it. */
  source?: { system: string; ref: string; label: string } | null;
  participants: Array<Pick<User, "_id" | "name" | "email"> | string>;
  status: "booked" | "cancelled";
  createdAt: string;
  updatedAt: string;
}

/** Somebody who can be invited — an employee with a login. */
export interface InvitablePerson {
  _id: string;
  name: string;
  employeeCode?: string;
  email?: string;
}

export type ProcurementKind = "existing" | "new";

export const PROCUREMENT_KIND_LABELS: Record<ProcurementKind, string> = {
  existing: "Already bought",
  new: "New request",
};

export type ProcurementStatus =
  | "requested" | "hr_approved" | "approved" | "rejected" | "ordered" | "received" | "cancelled";

export const PROCUREMENT_STATUS_LABELS: Record<ProcurementStatus, string> = {
  requested: "Awaiting HR",
  hr_approved: "With finance",
  approved: "Approved",
  rejected: "Rejected",
  ordered: "Ordered",
  received: "Received",
  cancelled: "Cancelled",
};

/** How far the money has come back on a purchase finance cancelled after paying it. */
export type ProcurementRefundStatus = "none" | "refund_pending" | "partially_refunded" | "fully_refunded" | "closed_with_deduction";

/** "none" has no label: nothing was paid, so nothing is coming back. */
export const PROCUREMENT_REFUND_LABELS: Record<ProcurementRefundStatus, string> = {
  none: "",
  refund_pending: "Refund pending",
  partially_refunded: "Partly refunded",
  fully_refunded: "Refunded",
  closed_with_deduction: "Closed with deduction",
};

export interface Procurement {
  _id: string;
  /** `existing` is already bought; `new` is a request awaiting approval. Both are approved by another member first (2026-10-23). */
  kind: ProcurementKind;
  item: string;
  category?: string;
  quantity: number;
  /** Expected cost for the whole quantity — an estimate, not a quoted price. */
  estimatedCost: number;
  currency: string;
  /** Free text: the real vendor master lives in the finance system. */
  vendor?: string;
  department?: Pick<Department, "_id" | "name" | "code"> | string | null;
  requestedBy?: Pick<User, "_id" | "name" | "email"> | string | null;
  neededBy?: string | null;
  justification?: string;
  status: ProcurementStatus;
  hrReviewedBy?: Pick<User, "_id" | "name"> | string | null;
  hrReviewedAt?: string | null;
  hrNote?: string;
  financeReviewedAt?: string | null;
  financeNote?: string;
  purchaseOrderRef?: string;
  rejectedBy?: "hr" | "finance" | null;
  /** What a bought record becomes once approved (2026-10-23). */
  boughtStatus?: "ordered" | "received" | null;
  /** When it arrived, and how many — set by Mark received. */
  receivedAt?: string | null;
  receivedQuantity?: number | null;
  resubmitCount: number;
  /** Cancelled from finance after it was approved (2026-12-10): when, why, and how far the vendor's refund has come. */
  cancelledAt?: string | null;
  cancelledBy?: "finance" | null;
  cancelReason?: string;
  financeRefundStatus?: ProcurementRefundStatus;
  financeExpenseRef?: string;
  notes?: string;
  /** A quote, spec sheet or photo backing the request up. */
  reportFileName?: string;
  reportUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Asset {
  _id: string;
  name: string;
  category: AssetCategory;
  assetTag: string;
  serialNumber?: string;
  purchaseDate?: string | null;
  purchaseCost?: number;
  condition: AssetCondition;
  status: AssetStatus;
  assignedTo?: { _id: string; name: string; employeeCode?: string; designation?: string } | string | null;
  /** The department holding it, when it's a department's rather than one person's. Never set with `assignedTo`. */
  assignedDepartment?: { _id: string; name: string; code?: string } | string | null;
  assignedDate?: string | null;
  /** Office or site the thing lives at, as the register spells it. */
  branch?: string;
  /** Room or desk within the branch. */
  location?: string;
  /** How many items this record stands for — bulk stock is counted, not tagged. */
  quantity?: number;
  notes?: string;
  history: AssetHistoryEntry[];
  /** In the monthly security audit (2026-12-12). */
  securityAudit?: boolean;
  os?: AssetOs;
  createdAt: string;
  updatedAt: string;
}

// ─── Salary structure ────────────────────────────────────────────────────────
export type SalaryComponentType = "earning" | "deduction";
export type SalaryComponentCalc = "fixed" | "percent";
export const SALARY_COMPONENT_TYPE_LABELS: Record<SalaryComponentType, string> = { earning: "Earning", deduction: "Deduction" };
export const SALARY_COMPONENT_CALC_LABELS: Record<SalaryComponentCalc, string> = { fixed: "Fixed", percent: "% of Basic" };
export interface SalaryComponent {
  name: string;
  type: SalaryComponentType;
  calc: SalaryComponentCalc;
  value: number;
}
export interface SalaryStructure {
  _id: string;
  name: string;
  description?: string;
  components: SalaryComponent[];
  status: "active" | "inactive";
  createdAt: string;
  updatedAt: string;
}
export interface SalaryStructureAssignment {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; currency?: string } | string | null;
  structure?: { _id: string; name: string; components?: SalaryComponent[] } | string | null;
  basicAmount: number;
  effectiveMonth: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}
export interface SalaryBreakup {
  earnings: PayComponentLine[];
  deductions: PayComponentLine[];
  gross: number;
  structureName: string | null;
}

// ─── Attendance calendar ─────────────────────────────────────────────────────
export interface AttendanceCalendarDay {
  /** The attendance record behind this day, when one was recorded. */
  attendanceId?: string;
  /** "not_marked": a past working day with nothing on it, where payroll pays such days. */
  status: AttendanceStatus | "not_marked";
  workedMinutes?: number;
  checkIn?: string | null;
  checkOut?: string | null;
  lateMinutes?: number;
  note?: string;
  timeZone?: string | null;
  /** Approved leave covering this day, shown even when attendance was recorded. */
  leave?: { type: LeaveType; label: string; paid: boolean };
  /** Set when a punch that day came from somewhere other than the registered device. */
  deviceAnomaly?: DeviceAnomaly | null;
  /** The machine that punch came from — named only when it was flagged. */
  deviceLabel?: string | null;
  /** A correction raised for this day, pending or already applied. */
  regularization?: {
    _id: string;
    type: RegularizationType;
    status: RegularizationStatus;
    resultingStatus?: RegularizationOutcome;
  };
}
export interface AttendanceCalendarEmployee {
  employee: { _id: string; name: string; employeeCode?: string; designation?: string };
  days: Record<string, AttendanceCalendarDay>;
  summary: Record<string, number>;
  /** When they were on the payroll — days outside it are nobody's to account for. */
  employment: { from: string | null; to: string | null };
}
export interface AttendanceCalendarData {
  month: string;
  year: number;
  daysInMonth: number;
  employees: AttendanceCalendarEmployee[];
}

// ─── One day, everybody ──────────────────────────────────────────────────────
/**
 * A blank day means two different things, so the day view names both: nobody
 * marked it (`not_marked`), or the person was not employed yet (`not_employed`).
 */
export type DayViewStatus = AttendanceStatus | "not_marked" | "not_employed";

export interface DailyAttendanceRow extends Omit<AttendanceCalendarDay, "status"> {
  employee: { _id: string; name: string; employeeCode?: string; designation?: string } & Partial<StaffInfo>;
  status: DayViewStatus;
}
export interface DailyAttendanceData {
  date: string;
  isToday: boolean;
  isFuture: boolean;
  timeZone: string;
  /** Headcount per status, over the people the day applies to. */
  counts: Partial<Record<DayViewStatus, number>>;
  total: number;
  employees: DailyAttendanceRow[];
}

/** A department-head's own team, one row per member — same shape as the admin
 *  day view, plus which of the head's departments each row belongs to. */
export interface TeamAttendanceRow extends DailyAttendanceRow {
  department: string;
}
export interface TeamAttendanceData extends Omit<DailyAttendanceData, "employees"> {
  employees: TeamAttendanceRow[];
}

// ─── Department report ───────────────────────────────────────────────────────
/** One day on a department member's calendar — the status, and what produced it. */
export interface DepartmentCalendarDay {
  status: AttendanceStatus;
  /** Null on a day with no punch — a leave day, or one nobody clocked into. */
  checkIn: string | null;
  checkOut: string | null;
  /** The zone the punch was made in — a WFH employee's is not the org default. */
  timeZone: string;
}
export interface DepartmentReportMember {
  employee: { _id: string; name: string; employeeCode: string; designation?: string };
  hasUser: boolean;
  leaveDays: number;
  summary: { present: number; late: number; half_day: number; absent: number; on_leave: number; wfh: number };
  calendar: Record<string, DepartmentCalendarDay>;
}
export interface DepartmentReport {
  department: { _id: string; name: string; code?: string; leader?: PersonRef | string | null; coLeaders?: DepartmentMember[]; status: string; memberCount: number };
  month: string;
  year: number;
  daysInMonth: number;
  members: DepartmentReportMember[];
}

// ─── Dashboard (HR summary) ───────────────────────────────────────────────────
export interface BirthdayPerson {
  _id: string;
  name: string;
  employeeCode?: string;
  dob?: string;
  designation?: string;
  department?: string | null;
}
export interface AnniversaryPerson {
  _id: string;
  name: string;
  employeeCode?: string;
  joiningDate?: string;
  designation?: string;
  department?: string | null;
  years: number;
}
export interface DashboardWishes {
  birthdays: BirthdayPerson[];
  anniversaries: AnniversaryPerson[];
}
export interface LeaveLite {
  _id: string;
  user?: { _id: string; name: string; designation?: string } | string | null;
  type: LeaveType;
  startDate: string;
  endDate: string;
  days: number;
  status: LeaveStatus;
}
export interface RegularizationLite {
  _id: string;
  user?: { _id: string; name: string; designation?: string } | string | null;
  type: RegularizationType;
  date: string;
  status: RegularizationStatus;
}
export interface NoticeLite {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; designation?: string } | string | null;
  resignationDate: string;
  lastWorkingDay: string;
  noticePeriodDays: number;
}
export interface ExpiringDocument {
  /**
   * Whose document it is — null for anything that belongs to no one person: a
   * company licence, or an access card whose holder has no employee record.
   */
  employee: { _id: string; name: string; employeeCode?: string; designation?: string } | null;
  /** The entity a company document belongs to. Absent for a person's papers. */
  company?: string;
  /** Slug and reference, for company documents — label with `companyDocTypeLabel`. */
  documentType?: string;
  number?: string;
  /** "other" covers the free-form documents an employee can have any number of. */
  type: "passport" | "visa" | "labourCard" | "emiratesId" | "card" | "other" | "company";
  label: string;
  expiryDate: string;
  daysLeft: number;
  expired: boolean;
}
export interface OrgNode {
  _id: string;
  name: string;
  employeeCode?: string;
  designation?: string;
  department: string | null;
  photoUrl?: string;
  children: OrgNode[];
}
export interface OrgChart {
  roots: OrgNode[];
  total: number;
}
export interface DashboardSummary {
  date: string;
  birthdays: BirthdayPerson[];
  anniversaries: AnniversaryPerson[];
  onLeaveToday: LeaveLite[];
  workingFromHomeToday: LeaveLite[];
  pendingLeaves: LeaveLite[];
  pendingRegularizations: RegularizationLite[];
  servingNotice: NoticeLite[];
  expiringDocuments: ExpiringDocument[];
  upcomingBirthdays: UpcomingPerson[];
  upcomingAnniversaries: UpcomingPerson[];
  newJoiners: JoinerLite[];
  recentResignations: ResignationLite[];
  dueConfirmations: DueConfirmation[];
  counts: {
    birthdays: number; anniversaries: number; onLeaveToday: number; workingFromHomeToday: number;
    pendingLeaves: number; pendingRegularizations: number; servingNotice: number; expiringDocuments: number;
    upcomingBirthdays: number; upcomingAnniversaries: number; newJoiners: number;
    recentResignations: number; dueConfirmations: number;
  };
}

export interface UpcomingPerson {
  _id: string;
  name: string;
  employeeCode?: string;
  designation?: string;
  department?: string | null;
  date: string;
  daysUntil: number;
  /** Completed years at the upcoming anniversary. Absent for birthdays. */
  years?: number;
}

export interface JoinerLite {
  _id: string;
  name: string;
  employeeCode?: string;
  designation?: string;
  joiningDate: string;
  department?: { name: string } | string | null;
}

export interface ResignationLite {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; designation?: string } | string | null;
  resignationDate: string;
  lastWorkingDay?: string;
  status: ResignationStatus;
}

// ─── Probation confirmation ─────────────────────────────────────────────────
export type ConfirmationStatus = "pending" | "confirmed" | "rejected" | "closed";

export interface DueConfirmation {
  employee: {
    _id: string; name: string; employeeCode?: string; designation?: string;
    location?: string; joiningDate?: string; probationPeriodDays?: number;
  };
  dueDate: string;
  daysLeft: number;
  overdue: boolean;
  /** Set when a confirmation is already in flight for this employee. */
  pendingId?: string;
}

export interface Confirmation {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; designation?: string; location?: string; joiningDate?: string; probationPeriodDays?: number } | string | null;
  dueDate?: string | null;
  confirmationDate: string;
  status: ConfirmationStatus;
  notes?: string;
  initiatedBy?: { _id: string; name: string } | string | null;
  reviewedBy?: { _id: string; name: string } | string | null;
  reviewedAt?: string | null;
  reviewNote?: string;
  workflowStep?: number | null;
  workflowTotalSteps?: number | null;
  approvalSteps?: ApprovalStepSnapshot[];
  approvalTrail?: ApprovalTrailEntry[];
  createdAt: string;
  updatedAt: string;
}

// ─── Announcements ────────────────────────────────────────────────────────────
export type AnnouncementCategory = "general" | "policy" | "event" | "celebration";
export const ANNOUNCEMENT_CATEGORY_LABELS: Record<AnnouncementCategory, string> = {
  general: "General", policy: "Policy", event: "Event", celebration: "Celebration",
};
export interface Announcement {
  _id: string;
  title: string;
  body: string;
  category: AnnouncementCategory;
  pinned: boolean;
  createdBy?: { _id: string; name: string } | string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── Reminders ───────────────────────────────────────────────────────────────
export type ReminderAudience = "everyone" | "team" | "self";
export const REMINDER_AUDIENCE_LABELS: Record<ReminderAudience, string> = {
  everyone: "Everyone", team: "My team", self: "Just me",
};
export type ReminderStatus = "scheduled" | "sent" | "cancelled";
export interface Reminder {
  _id: string;
  createdBy?: { _id: string; name: string; email?: string } | string | null;
  title: string;
  message?: string;
  audience: ReminderAudience;
  department?: { _id: string; name: string } | string | null;
  date: string;
  time?: string | null;
  timeZone: string;
  status: ReminderStatus;
  createdAt: string;
  updatedAt: string;
}

// ─── Surveys ──────────────────────────────────────────────────────────────────
export type SurveyQuestionType = "text" | "single_choice" | "rating";
export const SURVEY_QUESTION_TYPE_LABELS: Record<SurveyQuestionType, string> = {
  text: "Free text", single_choice: "Single choice", rating: "Rating (1–5)",
};
export type SurveyStatus = "draft" | "active" | "closed";
export const SURVEY_STATUS_LABELS: Record<SurveyStatus, string> = {
  draft: "Draft", active: "Active", closed: "Closed",
};

export interface SurveyQuestion {
  _id: string;
  text: string;
  type: SurveyQuestionType;
  options: string[];
  required: boolean;
}

export interface Survey {
  _id: string;
  title: string;
  description?: string;
  questions: SurveyQuestion[];
  status: SurveyStatus;
  closesAt?: string | null;
  createdBy?: { _id: string; name: string } | string | null;
  createdAt: string;
  updatedAt: string;
  /** Present on the admin list — count of submitted responses. */
  responseCount?: number;
  /** Present on GET /surveys/mine — whether the caller already responded. */
  hasResponded?: boolean;
}

export interface SurveyAnswer {
  question: string;
  value: string | number;
}

export interface SurveyResponse {
  _id: string;
  survey: string;
  user: string;
  answers: SurveyAnswer[];
  submittedAt: string;
}

export interface SurveyResultQuestion {
  questionId: string;
  text: string;
  type: SurveyQuestionType;
  responseCount: number;
  average?: number;
  distribution?: Record<number, number>;
  counts?: Record<string, number>;
  textAnswers?: string[];
}

export interface SurveyResults {
  survey: Survey;
  totalResponses: number;
  questions: SurveyResultQuestion[];
}

// ─── Helpdesk ─────────────────────────────────────────────────────────────────
export type HelpdeskCategory = "it" | "hr" | "payroll" | "facilities" | "other";
export const HELPDESK_CATEGORY_LABELS: Record<HelpdeskCategory, string> = {
  it: "IT", hr: "HR", payroll: "Payroll", facilities: "Facilities", other: "Other",
};
export type HelpdeskPriority = "low" | "medium" | "high";
export const HELPDESK_PRIORITY_LABELS: Record<HelpdeskPriority, string> = {
  low: "Low", medium: "Medium", high: "High",
};
export type HelpdeskStatus = "open" | "in_progress" | "resolved" | "closed";
export const HELPDESK_STATUS_LABELS: Record<HelpdeskStatus, string> = {
  open: "Open", in_progress: "In Progress", resolved: "Resolved", closed: "Closed",
};

export interface HelpdeskComment {
  author?: { _id: string; name: string } | string | null;
  body: string;
  at: string;
}

export interface HelpdeskTicket {
  _id: string;
  subject: string;
  description: string;
  category: HelpdeskCategory;
  priority: HelpdeskPriority;
  status: HelpdeskStatus;
  createdBy?: { _id: string; name: string; email?: string } | string | null;
  assignedTo?: { _id: string; name: string; email?: string } | string | null;
  comments: HelpdeskComment[];
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── Reports / MIS builder ──────────────────────────────────────────────────
export type ReportSourceKey = "employees" | "attendance" | "leave" | "reimbursements" | "payslips";

export interface ReportColumn {
  key: string;
  label: string;
}
export interface ReportFilterOption {
  value: string;
  label: string;
}
export interface ReportFilter {
  key: string;
  label: string;
  type: "date" | "select";
  options?: ReportFilterOption[];
}
export interface ReportSource {
  key: ReportSourceKey;
  label: string;
  columns: ReportColumn[];
  filters: ReportFilter[];
}
export type ReportRow = Record<string, string | number | null>;
export interface ReportRunResult {
  rows: ReportRow[];
}
export interface ReportFilterValues {
  status?: string;
  department?: string;
  dateFrom?: string;
  dateTo?: string;
}

// ─── Performance management ─────────────────────────────────────────────────
export type PerformanceCycleStatus = "draft" | "active" | "closed";
export const PERFORMANCE_CYCLE_STATUS_LABELS: Record<PerformanceCycleStatus, string> = {
  draft: "Draft", active: "Active", closed: "Closed",
};
export type AppraisalStatus = "draft" | "submitted" | "completed";
export const APPRAISAL_STATUS_LABELS: Record<AppraisalStatus, string> = {
  draft: "Draft", submitted: "Awaiting review", completed: "Completed",
};

export interface PerformanceCycle {
  _id: string;
  title: string;
  startDate: string;
  endDate: string;
  status: PerformanceCycleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AppraisalGoal {
  _id: string;
  title: string;
  description?: string;
  weight: number;
  selfRating?: number | null;
  managerRating?: number | null;
}

export interface Appraisal {
  _id: string;
  cycle: { _id: string; title: string; startDate: string; endDate: string; status: PerformanceCycleStatus } | string;
  employee?: { _id: string; name: string; employeeCode: string; designation?: string } | string | null;
  goals: AppraisalGoal[];
  selfComment?: string;
  managerComment?: string;
  status: AppraisalStatus;
  overallRating?: number | null;
  submittedAt?: string | null;
  completedAt?: string | null;
  reviewedBy?: { _id: string; name: string } | string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── Monthly performance report ──────────────────────────────────────────────
export interface MonthlyPerformanceReport {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; designation?: string; department?: unknown } | string | null;
  month: string;
  reportText?: string;
  reportFileName?: string;
  reportUrl?: string;
  submittedBy?: { _id: string; name: string; email?: string } | string | null;
  createdAt: string;
  updatedAt: string;
}

/** Somebody the caller may file a report for — themselves, or their team. */
export interface PerformanceReportEligible {
  _id: string;
  name: string;
  employeeCode?: string;
  isSelf: boolean;
}

// ─── Card ─────────────────────────────────────────────────────────────────────
export type CardStatus = "active" | "expired";
export const CARD_STATUS_LABELS: Record<CardStatus, string> = { active: "Active", expired: "Expired" };

export interface Card {
  _id: string;
  cardNumber: string;
  name: string;
  client?: { _id: string; name: string; email?: string } | string | null;
  issueDate?: string | null;
  expiryDate?: string | null;
  notes?: string;
  status?: CardStatus;
  createdAt: string;
  updatedAt: string;
}

// ─── Resignation ──────────────────────────────────────────────────────────────
export type ResignationStatus = "pending" | "accepted" | "rejected" | "withdrawn" | "relieved";
export const RESIGNATION_STATUS_LABELS: Record<ResignationStatus, string> = {
  pending: "Pending",
  accepted: "Serving notice",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  relieved: "Relieved",
};

export type ResignationType = "resignation" | "termination" | "retirement" | "end_of_contract" | "absconding";
export const RESIGNATION_TYPE_LABELS: Record<ResignationType, string> = {
  resignation: "Resignation",
  termination: "Termination",
  retirement: "Retirement",
  end_of_contract: "End of contract",
  absconding: "Absconding",
};

export type PaymentType = "cash" | "bank_transfer" | "cheque";
export const PAYMENT_TYPE_LABELS: Record<PaymentType, string> = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
};

export interface Resignation {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; designation?: string; department?: DepartmentSimple | string | null } | string | null;
  user?: { _id: string; name: string; email?: string } | string | null;
  resignationType: ResignationType;
  resignationDate: string;
  noticeRequired: boolean;
  noticePeriodDays: number;
  lastWorkingDay: string;
  reason?: string;
  status: ResignationStatus;
  leavingDate?: string | null;
  finalSettlement?: number | null;
  left?: boolean;
  noticePeriodServed?: boolean;
  leaveSalaryPaid?: boolean;
  ticketAllowancePaid?: boolean;
  paymentType?: PaymentType | null;
  remarks?: string;
  settlement?: FinalSettlement | null;
  clearance?: ClearanceItem[];
  exitInterview?: ExitInterview | null;
  reviewedBy?: { _id: string; name: string } | string | null;
  reviewedAt?: string | null;
  reviewNote?: string;
  /** Each edit after it was recorded (2026-12-09). */
  edits?: Array<{ at: string; byName?: string; changes?: string; note?: string }>;
  createdAt: string;
  updatedAt: string;
}

export const CLEARANCE_DEPARTMENTS = ["it", "finance", "hr", "admin", "manager"] as const;
export type ClearanceDepartment = (typeof CLEARANCE_DEPARTMENTS)[number];
export const CLEARANCE_DEPT_LABELS: Record<ClearanceDepartment, string> = {
  it: "IT", finance: "Finance", hr: "HR", admin: "Admin", manager: "Manager",
};
export type ClearanceStatus = "pending" | "cleared" | "not_applicable";

export interface ClearanceItem {
  _id: string;
  department: ClearanceDepartment;
  item: string;
  status: ClearanceStatus;
  notes?: string;
  clearedBy?: { _id: string; name: string } | string | null;
  clearedAt?: string | null;
}

export const EXIT_REASONS = [
  "compensation", "career_growth", "work_life_balance", "management",
  "relocation", "higher_studies", "health", "role_mismatch", "other",
] as const;
export type ExitReason = (typeof EXIT_REASONS)[number];
export const EXIT_REASON_LABELS: Record<ExitReason, string> = {
  compensation: "Compensation",
  career_growth: "Career growth",
  work_life_balance: "Work-life balance",
  management: "Management",
  relocation: "Relocation",
  higher_studies: "Higher studies",
  health: "Health",
  role_mismatch: "Role mismatch",
  other: "Other",
};

export const EXIT_RATING_FIELDS = [
  { key: "workEnvironment", label: "Work environment" },
  { key: "management", label: "Management" },
  { key: "growth", label: "Growth opportunities" },
  { key: "compensation", label: "Compensation" },
  { key: "workLifeBalance", label: "Work-life balance" },
] as const;

export interface ExitInterview {
  conductedBy?: { _id: string; name: string } | string | null;
  conductedAt?: string | null;
  primaryReason?: ExitReason;
  ratings?: Partial<Record<(typeof EXIT_RATING_FIELDS)[number]["key"], number | null>>;
  whatWentWell?: string;
  whatCouldImprove?: string;
  wouldRecommend?: boolean | null;
  eligibleForRehire?: boolean | null;
  notes?: string;
}

export interface SettlementLine {
  label: string;
  amount: number;
}
// ─── CRM handover at final settlement ───────────────────────────────────────
export interface CrmHandoverLogEntry {
  crm: string;
  name?: string;
  action: "handed_over" | "handled_outside" | "outside_cleared";
  crmUser?: { name?: string; email?: string };
  moved?: number;
  targets?: Array<{ name: string; count: number }>;
  transferId?: string;
  openAfter?: number;
  reason?: string;
  byName?: string;
  at?: string;
}
export interface CrmHandoverCandidate { id: string; name: string; email: string; team: string | null }
export interface CrmHandoverSystem {
  key: string;
  name: string;
  outside: { reason: string; byName: string; at: string | null } | null;
  log: CrmHandoverLogEntry[];
  reachable: boolean;
  found: boolean;
  /** Clear for the settlement: no account, or no open leads and the login off, or noted as handled outside. */
  ready: boolean;
  error?: string;
  user?: { id: string; name: string; email: string; status: string };
  open?: number;
  closed?: number;
  lost?: number;
  loginOff?: boolean;
  candidates?: CrmHandoverCandidate[];
}
export interface CrmHandoverStatus {
  employee: { name: string; emails: string[] };
  configured: boolean;
  systems: CrmHandoverSystem[];
  ready: boolean;
  settled: boolean;
}

export interface FinalSettlement {
  computedAt?: string;
  basic: number;
  dayRate: number;
  tenureYears: number;
  gratuity: number;
  leaveEncashmentDays: number;
  noticeShortfallDays: number;
  earnings: SettlementLine[];
  deductions: SettlementLine[];
  totalEarnings: number;
  totalDeductions: number;
  netPayable: number;
  currency: string;
  settled: boolean;
  settledAt?: string | null;
  notes?: string;
  /** HR's own inputs, stored with the draft (2026-12-09). */
  gratuityOverride?: number | null;
  finalMonthDays?: number | null;
  extraEarnings?: SettlementLine[];
  extraDeductions?: SettlementLine[];
  sentToAccountsAt?: string | null;
  /** What HRMS worked out by itself. */
  suggested?: { leaveEncashmentDays: number; noticeShortfallDays: number; finalMonthDays: number; finalMonthPaidByPayslip: boolean };
  /** Where the payment sent to accounts stands. */
  accounts?: { status: "with_finance" | "paid" | "rejected"; sentAt: string | null; paidOn?: string | null; paymentRef?: string; financeNote?: string } | null;
}
export interface SettlementInput {
  leaveEncashmentDays?: number;
  noticeShortfallDays?: number;
  gratuityOverride?: number | null;
  extraEarnings?: SettlementLine[];
  extraDeductions?: SettlementLine[];
  notes?: string;
}

// ─── Loan ─────────────────────────────────────────────────────────────────────
export type LoanStatus = "active" | "closed" | "cancelled";
export const LOAN_STATUS_LABELS: Record<LoanStatus, string> = {
  active: "Active",
  closed: "Closed",
  cancelled: "Cancelled",
};

export interface Loan {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; designation?: string; currency?: string } | string | null;
  user?: { _id: string; name: string; email?: string } | string | null;
  amount: number;
  purpose?: string;
  disbursedDate?: string | null;
  installments: number;
  monthlyDeduction: number;
  amountRepaid: number;
  status: LoanStatus;
  notes?: string;
  /** "advance" when it recovers an approved salary advance. */
  kind?: "loan" | "advance";
  /** Months HR skipped (amount 0) or took less in. */
  monthPlans?: LoanMonthPlan[];
  /** Money repaid outside payroll. */
  directPayments?: LoanDirectPayment[];
  createdAt: string;
  updatedAt: string;
}
export interface LoanMonthPlan { month: string; amount: number; reason?: string; at?: string }
export type LoanPaymentMethod = "cash" | "bank_transfer" | "cheque" | "other";
export const LOAN_PAYMENT_METHOD_LABELS: Record<LoanPaymentMethod, string> = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
  other: "Other",
};
export interface LoanDirectPayment {
  _id: string;
  amount: number;
  date: string;
  method: LoanPaymentMethod;
  reference?: string;
  note?: string;
  at?: string;
}
export type LoanHistoryKind =
  | "opening" | "salary" | "partial" | "skipped" | "waived" | "short" | "none" | "direct" | "correction" | "upcoming";
export interface LoanHistoryRow {
  kind: LoanHistoryKind;
  month: string | null;
  /** The normal instalment for the month. */
  planned: number;
  /** Taken, paid, or — upcoming — to be taken. */
  amount: number;
  /** Left to pay after this row. */
  balance: number;
  payslipStatus?: "draft" | "issued" | "paid" | null;
  imported?: boolean;
  plan?: { amount: number; reason?: string; at?: string } | null;
  payment?: { id: string; date: string; method: LoanPaymentMethod; reference?: string; note?: string } | null;
  /** HR may still skip or change this month. */
  changeable?: boolean;
}
export interface LoanHistory {
  loan: Loan;
  summary: {
    amount: number;
    instalment: number;
    repaid: number;
    outstanding: number;
    viaPayroll: number;
    viaDirect: number;
    /** Repaid before the payslips on record. */
    before: number;
    startMonth: string | null;
    monthsLeft: number;
    endMonth: string | null;
    next: { month: string; amount: number } | null;
    skippedMonths: number;
  };
  rows: LoanHistoryRow[];
}

// ─── Salary increment ─────────────────────────────────────────────────────────
export interface SalaryIncrement {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; currency?: string; salary?: number } | string | null;
  previousSalary: number;
  newSalary: number;
  /** Each figure's currency; absent on older records, meaning the employee's. */
  previousCurrency?: string | null;
  currency?: string | null;
  effectiveMonth: string;
  reason?: string;
  createdBy?: { _id: string; name: string } | string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── Onboarding task checklists ────────────────────────────────────────────────
export type OnboardingTaskCategory = "documentation" | "it_setup" | "hr" | "facilities" | "training";
export type OnboardingAssigneeRole = "hr" | "it" | "manager" | "employee";
export type OnboardingTaskStatus = "pending" | "completed";

export const ONBOARDING_CATEGORY_LABELS: Record<OnboardingTaskCategory, string> = {
  documentation: "Documentation", it_setup: "IT Setup", hr: "HR", facilities: "Facilities", training: "Training",
};
export const ONBOARDING_ASSIGNEE_LABELS: Record<OnboardingAssigneeRole, string> = {
  hr: "HR", it: "IT", manager: "Manager", employee: "Employee",
};

export interface OnboardingTemplateTask {
  _id: string;
  title: string;
  description?: string;
  category: OnboardingTaskCategory;
  assigneeRole: OnboardingAssigneeRole;
  dueDayOffset: number;
}
export interface OnboardingTemplate {
  _id: string;
  name: string;
  description?: string;
  tasks: OnboardingTemplateTask[];
  createdAt: string;
  updatedAt: string;
}

export interface OnboardingChecklistTask {
  _id: string;
  title: string;
  description?: string;
  category: OnboardingTaskCategory;
  assigneeRole: OnboardingAssigneeRole;
  dueDate?: string | null;
  status: OnboardingTaskStatus;
  completedAt?: string | null;
  completedBy?: { _id: string; name: string } | string | null;
}
export interface OnboardingChecklist {
  _id: string;
  employee: { _id: string; name: string; employeeCode: string; designation?: string; department?: string; joiningDate?: string | null } | string;
  templateName: string;
  tasks: OnboardingChecklistTask[];
  createdAt: string;
  updatedAt: string;
}

// ─── Letters & templates engine ────────────────────────────────────────────────
export type LetterCategory = "offer" | "appointment" | "confirmation" | "experience" | "relieving" | "warning" | "other";

export const LETTER_CATEGORY_LABELS: Record<LetterCategory, string> = {
  offer: "Offer", appointment: "Appointment", confirmation: "Confirmation",
  experience: "Experience", relieving: "Relieving", warning: "Warning", other: "Other",
};

export interface LetterTemplate {
  _id: string;
  name: string;
  category: LetterCategory;
  subject?: string;
  body: string;
  status: "active" | "inactive";
  createdAt: string;
  updatedAt: string;
}

export interface GeneratedLetter {
  _id: string;
  employee: { _id: string; name: string; employeeCode?: string; designation?: string } | string;
  template?: { _id: string; name: string } | string | null;
  templateName: string;
  category: LetterCategory;
  subject: string;
  content: string;
  issuedBy?: { _id: string; name: string } | string | null;
  /** Who issued it — printed as the letterhead. */
  organization?: { _id: string; name: string } | string | null;
  issuedAt: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

// ─── Comp-off (compensatory time off) ──────────────────────────────────────────
export interface CompOffCredit {
  _id: string;
  employee: { _id: string; name: string; employeeCode?: string; designation?: string } | string;
  date: string;
  amount: number;
  reason?: string;
  /** pending until HR approves; only "available" counts toward the balance. */
  status: "pending" | "available" | "rejected" | "revoked";
  source?: "attendance" | "employee" | "hr" | null;
  createdBy?: { _id: string; name: string } | string | null;
  reviewedBy?: { _id: string; name: string } | string | null;
  reviewedAt?: string | null;
  reviewNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CompOffSuggestion {
  employee: { _id: string; name: string; employeeCode?: string };
  user: string;
  date: string;
  reason: "holiday" | "weekend";
  workedMinutes: number;
}

// ─── Face enrollment (kiosk attendance) ─────────────────────────────────────
export interface FaceSettings {
  /** False when the recognition service is not configured on the server. */
  enabled: boolean;
  /** The organisation asks for a face, and the service exists to take one. */
  required?: boolean;
  minCaptures: number;
  maxCaptures: number;
  /** Exact wording the employee must agree to before enrollment. */
  consentText: string;
  /** False when kiosks punch from a single frame — a photo will then work. */
  livenessRequired?: boolean;
}

export interface FaceStatus {
  enrolled: boolean;
  captures: number;
  modelPack?: string;
  referenceUrl?: string | null;
  enrolledAt?: string;
  updatedAt?: string;
  consentAt?: string;
}

// ─── Kiosk devices (face check-in) ──────────────────────────────────────────
export interface Kiosk {
  _id: string;
  name: string;
  location?: string;
  /** Last four characters of the device secret, to tell devices apart. */
  tokenHint: string;
  active: boolean;
  lastSeenAt?: string | null;
  lastSeenIp?: string | null;
  createdBy?: { _id: string; name: string } | string | null;
  createdAt: string;
  updatedAt: string;
}

/** Returned only at pairing or rotation — the token is never readable again. */
export interface PairedKiosk {
  id: string;
  name: string;
  token: string;
}

export type PunchStatus =
  | "punched"
  | "cooldown"
  | "not_recognised"
  | "not_live"
  | "challenge_expired"
  | "refused";

/** How the person's day stands, shown back to them at the kiosk. */
export interface KioskPunchDay {
  status: AttendanceStatus;
  checkIn: string | null;
  checkOut: string | null;
  workedMinutes: number;
  lateMinutes: number;
}

export interface KioskPunchResult {
  status: PunchStatus;
  direction?: "in" | "out";
  user?: { id: string; name: string };
  at?: string;
  score?: number;
  lateMinutes?: number;
  reason?: string;
  hint?: string;
  message?: string;
  day?: KioskPunchDay;
  /** This month's deductions, after a check-in or check-out (2026-11-04). Absent when there are none to read. */
  month?: KioskMonth | null;
}

export interface KioskMonth {
  month: string;
  currency: string;
  deductions: Array<{ date: string; reason: string; days: number; amount: number }>;
  adjustments: Array<{ reason: string; amount: number }>;
  totalDays: number;
  totalAmount: number;
  unpaidLeaveDays: number;
}

// ─── Documents overview ──────────────────────────────────────────────────────
/**
 * `missing` is a required slot with nothing filed; `not_uploaded` the same for
 * an optional one. Both are absences — the distinction is whether anyone has to
 * do something about it.
 */
export type DocumentStatus = "missing" | "expired" | "expiring" | "valid" | "not_uploaded" | "ignored";

export interface DocumentRow {
  employee: {
    _id: string;
    name: string;
    employeeCode?: string;
    designation?: string;
    department: string | null;
    location: EmployeeLocation | null;
  };
  /** Requirement key, or `other:<id>` for a free-form entry. */
  slot: string;
  label: string;
  required: boolean;
  number: string;
  issueDate: string | null;
  expiryDate: string | null;
  /** Negative once expired. Null when the document has no expiry to track. */
  daysToExpiry: number | null;
  file: { fileName: string; url: string; uploadedAt: string | null; mimeType?: string; size?: number } | null;
  status: DocumentStatus;
  /** Set when somebody has decided this one is not worth chasing. */
  ignored: { reason: string; at: string | null } | null;
  /** What the status would be if it were not ignored. */
  underlyingStatus: DocumentStatus;
}

/** One row, addressed the way the server identifies it. */
export interface DocumentRef {
  employee: string;
  slot: string;
}

/**
 * A document the business itself holds — a trade licence, a tenancy contract.
 *
 * Not an employee document with the person left blank: it has a company rather
 * than an owner, and it exists only once somebody adds it, so it is never
 * "missing" the way a required employee slot can be.
 */
export interface CompanyDocument {
  _id: string;
  companyName: string;
  /** Slug — "trade_licence". Label it with `companyDocTypeLabel`. */
  documentType: string;
  number: string;
  issueDate: string | null;
  expiryDate: string | null;
  notes: string;
  fileName: string;
  fileUrl: string;
  mimeType?: string;
  size?: number;
  uploadedAt: string | null;
  daysToExpiry: number | null;
  status: DocumentStatus;
  createdAt: string;
  updatedAt: string;
}

/** The kinds people file most often. Anything else is accepted and slugged. */
export const COMPANY_DOC_TYPE_LABELS: Record<string, string> = {
  trade_licence: "Trade licence",
  establishment_card: "Establishment card",
  immigration_card: "Immigration card",
  chamber_of_commerce: "Chamber of Commerce",
  tenancy_contract: "Tenancy contract",
  ejari: "Ejari",
  vat_certificate: "VAT certificate",
  tax_card: "Tax card",
  insurance: "Insurance policy",
  bank_guarantee: "Bank guarantee",
  municipality_permit: "Municipality permit",
  civil_defence: "Civil defence certificate",
  moe_permit: "Ministry of Education permit",
  lease_agreement: "Lease agreement",
  other: "Other",
};

/** The label we know, or the slug made readable. */
export const companyDocTypeLabel = (t?: string | null): string =>
  (t && COMPANY_DOC_TYPE_LABELS[t]) ||
  (t ? t.replace(/_/g, " ").replace(/^\w/, (m) => m.toUpperCase()) : "—");

export interface CompanyDocumentsResponse {
  rows: CompanyDocument[];
  counts: Partial<Record<DocumentStatus, number>>;
  total: number;
  within: number;
  companies: string[];
  types: string[];
}

export interface DocumentsOverview {
  rows: DocumentRow[];
  /** Bucket sizes over every slot, not just the ones currently filtered in. */
  counts: Partial<Record<DocumentStatus, number>>;
  total: number;
  within: number;
  employees: number;
}

// ─── Hiring ──────────────────────────────────────────────────────────────────
export type RequisitionType = "replacement" | "new_headcount";
/** finance_pending: HR approved one that needs accounts, and finance decides it next. */
export type RequisitionStatus = "draft" | "pending" | "finance_pending" | "approved" | "rejected" | "on_hold" | "filled" | "closed" | "cancelled";
/** How soon a role has to be filled. */
export type RequisitionPriority = "urgent" | "high" | "normal" | "low";
export const REQUISITION_PRIORITY_LABELS: Record<RequisitionPriority, string> = {
  urgent: "Urgent", high: "High", normal: "Normal", low: "Low",
};
/** An approved requisition's standing, as its dropdown sets it. */
export type RequisitionState = "active" | "closed" | "cancelled";

export const REQUISITION_TYPE_LABELS: Record<RequisitionType, string> = {
  replacement: "Replacement",
  new_headcount: "New headcount",
};
export const REQUISITION_STATUS_LABELS: Record<RequisitionStatus, string> = {
  draft: "Draft", pending: "Pending", finance_pending: "Waiting for finance", approved: "Active", rejected: "Rejected",
  on_hold: "On hold", filled: "Filled", closed: "Closed", cancelled: "Cancelled",
};

/** One question for the interview panel, as the requester wrote it. */
export interface InterviewQuestion {
  /** Absent on one not saved yet. */
  _id?: string;
  question: string;
  /** What a good answer covers — for the panel's eyes only. */
  expectedAnswer: string;
  maxMarks: number;
}

export interface JobRequisition {
  _id: string;
  /** Raised by a team head from another organisation: that head's home org (2026-12-15). */
  raisedFromOrg?: string | null;
  /** On a request this person raised for another organisation: that organisation's name. */
  forOrgName?: string;
  type: RequisitionType;
  replacing?: { _id: string; name: string; employeeCode?: string; designation?: string; salary?: number } | string | null;
  replacingSalary?: number | null;
  /** Whether Finance had to sign off — frozen when the request was raised. */
  budgetApprovalRequired: boolean;
  title: string;
  department?: { _id: string; name: string } | string | null;
  designation?: string;
  location?: EmployeeLocation;
  employmentType?: EmploymentType;
  headcount: number;
  salaryMin?: number;
  salaryMax?: number;
  currency?: string;
  justification?: string;
  targetStartDate?: string | null;
  /** Typed in directly. Independent of the attachment — a role can carry both. */
  jdText?: string;
  jdFileName?: string;
  /** Absent on requisitions from before priority existed — they read as normal. */
  priority?: RequisitionPriority;
  stateChangedAt?: string | null;
  /** On the single-requisition response; a list row carries only the count. */
  interviewQuestions?: InterviewQuestion[];
  interviewQuestionCount?: number;
  questionsUpdatedAt?: string | null;
  jdUrl?: string;
  raisedBy?: { _id: string; name: string; email?: string } | string | null;
  status: RequisitionStatus;
  workflowStep?: number | null;
  workflowTotalSteps?: number | null;
  approvalSteps?: { order: number; roleName: string; label?: string }[];
  /** Set when whoever raised it (or HR) withdrew it before it was decided; status is then "cancelled". */
  withdrawnAt?: string | null;
  withdrawReason?: string;
  approvalTrail?: { step: number; roleName?: string; by?: { _id: string; name: string } | string; action: string; note?: string; at: string }[];
  /** HR's edits after a step was approved: who, when, what changed. */
  editsAfterApproval?: { byName?: string; at?: string; changes?: string }[];
  reviewNote?: string;
  /** Finance's decision, made in the finance system. */
  financeReviewedAt?: string | null;
  financeNote?: string;
  /** Finance's person, as the finance system names them. */
  financeReviewedBy?: string;
  rejectedBy?: "hr" | "finance" | null;
  createdAt: string;
  updatedAt: string;
}

/** Whether the organization has actually configured a hiring approval chain. */
export interface HiringWorkflowState {
  configured: boolean;
  /** Finance decides the ones that need accounts (HIRING_FINANCE_STEP=on). */
  financeStep?: boolean;
  steps: { order: number; when: string; roleName: string; label?: string }[];
}

export const APPLICATION_STAGES = ["applied","screening","shortlisted","interview","offer","accepted","hired"] as const;
export type ApplicationStage = (typeof APPLICATION_STAGES)[number];
/** `waitlisted` is a parking space, not an ending — it can be pulled back. */
export type ApplicationStatus = "active" | "waitlisted" | "rejected" | "withdrawn";
export type OfferApprovalStatus = "not_requested" | "pending" | "approved" | "rejected";

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  active: "In play", waitlisted: "Waiting list", rejected: "Rejected", withdrawn: "Withdrew",
};

export const STAGE_LABELS: Record<ApplicationStage, string> = {
  applied: "Applied", screening: "Screening", shortlisted: "Shortlisted",
  interview: "Interview", offer: "Offer", accepted: "Accepted", hired: "Hired",
};

export interface Candidate {
  _id: string;
  name: string;
  email: string;
  phone?: string;
  source?: string;
  currentCompany?: string;
  currentDesignation?: string;
  totalExperienceYears?: number;
  noticePeriodDays?: number;
  expectedSalary?: number;
  currency?: string;
  location?: string;
  /** Signed and short-lived — minted per response, never stored. */
  resumeUrl?: string;
  resumeFileName?: string;
  links?: string[];
  notes?: string;
  createdBy?: { _id: string; name: string } | string | null;
  createdAt: string;
  updatedAt: string;
  /** Present on the single-candidate response. */
  applications?: Application[];
}

export interface Application {
  _id: string;
  requisition: { _id: string; title: string; status?: string } | string;
  candidate: Candidate | string;
  stage: ApplicationStage;
  status: ApplicationStatus;
  rating?: number | null;
  offeredSalary?: number | null;
  rejectionReason?: string;
  stageHistory?: { stage: string; by?: { _id: string; name: string } | string; at: string; note?: string }[];
  /** Attached by the pipeline and candidate endpoints so a card can say whether
   *  anyone has actually spoken to them. */
  interviews?: Interview[];
  movedToEmployee?: string | null;
  /** Management's sign-off on releasing the offer. */
  offerApproval?: {
    status: OfferApprovalStatus;
    requestedBy?: { _id: string; name: string } | string | null;
    requestedAt?: string | null;
    decidedBy?: { _id: string; name: string } | string | null;
    decidedAt?: string | null;
    note?: string;
  };
  /** The offer as emailed, and the signed copy once it is back. */
  offer?: ApplicationOffer | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicationOffer {
  sentAt?: string | null;
  sentBy?: string | null;
  sentCount?: number;
  signedAt?: string | null;
  signedFileName?: string | null;
  signedSource?: "email" | "upload" | null;
  /** Present on the thread endpoint: a short-lived link to the signed copy. */
  signedUrl?: string | null;
}

export interface OfferEmailTemplate {
  _id: string;
  name: string;
  subject: string;
  body: string;
  status: "active" | "inactive";
}

export interface OfferMail {
  _id: string;
  direction: "out" | "in";
  source: "email" | "upload";
  subject?: string;
  from?: string;
  to?: string[];
  text?: string;
  attachments: Array<{ key: string; fileName: string; contentType?: string; size?: number; url: string }>;
  sentBy?: { _id: string; name: string } | string | null;
  at: string;
}

export interface OfferThread {
  offer: ApplicationOffer | null;
  mails: OfferMail[];
}

export interface Pipeline {
  columns: { stage: ApplicationStage; applications: Application[] }[];
  /** Rejected and withdrawn, kept visible — a pipeline that hides them looks healthier than it is. */
  closed: Application[];
  total: number;
}

export type InterviewMode = "in_person" | "video" | "phone";
export type InterviewStatus = "scheduled" | "completed" | "no_show" | "cancelled";
export type Recommendation = "strong_yes" | "yes" | "no" | "strong_no";

export const INTERVIEW_MODE_LABELS: Record<InterviewMode, string> = {
  in_person: "In person", video: "Video call", phone: "Phone",
};
export const INTERVIEW_STATUS_LABELS: Record<InterviewStatus, string> = {
  scheduled: "Scheduled", completed: "Completed", no_show: "No show", cancelled: "Cancelled",
};
/** Kept distinct rather than averaged — a split panel is the useful signal. */
export const RECOMMENDATION_LABELS: Record<Recommendation, string> = {
  strong_yes: "Strong yes", yes: "Yes", no: "No", strong_no: "Strong no",
};

export interface Interview {
  _id: string;
  /** On the list/detail response this carries the candidate and the role's
   *  title, not a full Application — a narrower shape than the type name. */
  application: string | Application | {
    _id: string;
    candidate?: { _id: string; name: string; email?: string; phone?: string } | string;
    requisition?: { _id: string; title: string } | string;
    stage?: ApplicationStage;
    status?: ApplicationStatus;
  };
  round: number;
  title?: string;
  mode: InterviewMode;
  scheduledAt: string;
  durationMinutes: number;
  timeZone: string;
  location?: string;
  meetingLink?: string;
  /** A pointer to a recording held wherever the meeting tool put it. */
  recordingLink?: string;
  panel: Array<{ _id: string; name: string; email?: string }> | string[];
  status: InterviewStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  /** Present on the single-interview response. */
  feedback?: InterviewFeedback[];
}

export interface InterviewFeedback {
  _id: string;
  interview: string;
  panellist: { _id: string; name: string; email?: string } | string;
  recommendation: Recommendation | null;
  scores?: { skill: string; rating: number }[];
  notes?: string;
  submittedAt: string | null;
}

/** One answer on a sheet, with the question copied as it was asked. */
export interface SheetAnswer {
  questionId: string;
  question: string;
  expectedAnswer: string;
  maxMarks: number;
  /** What the candidate said, in the panellist's words. */
  response: string;
  marks: number | null;
}

/** A panellist's marking sheet. A draft is seen by nobody else. */
export interface InterviewSheet {
  _id: string;
  status: "draft" | "submitted";
  recommendation: Recommendation | null;
  notes: string;
  answers: SheetAnswer[];
  totalMarks: number | null;
  maxTotal: number | null;
  percent: number | null;
  submittedAt: string | null;
  updatedAt: string | null;
}

/** An interview on the "My interviews" list. */
export interface MyInterview {
  _id: string;
  round: number;
  title?: string;
  mode: InterviewMode;
  scheduledAt: string;
  durationMinutes: number;
  timeZone: string;
  status: InterviewStatus;
  meetingLink?: string;
  location?: string;
  candidate: { name: string };
  role: { title: string };
  questionCount: number;
  sheet: InterviewSheet | null;
}

/** Everything the marking sheet page needs. */
export interface InterviewSheetPage {
  interview: {
    _id: string; round: number; title?: string; mode: InterviewMode; scheduledAt: string;
    durationMinutes: number; timeZone: string; location?: string; meetingLink?: string;
    status: InterviewStatus; panel: Array<{ _id: string; name: string }>;
  };
  candidate: { name: string; resumeUrl: string; resumeFileName: string };
  role: { _id: string | null; title: string };
  questions: Array<Required<InterviewQuestion>>;
  sheet: InterviewSheet | null;
  /** Why it can no longer change, or null. */
  locked: string | null;
}

/** One candidate's submitted sheets on a role, best-marked first. */
export interface InterviewResult {
  application: { _id: string; stage: ApplicationStage; status: ApplicationStatus };
  candidate: { _id: string | null; name: string };
  interviews: Array<{
    _id: string; round: number; title?: string; scheduledAt: string; status: InterviewStatus;
    sheets: Array<InterviewSheet & { panellist: { _id: string | null; name: string } }>;
    /** Panellists who have not submitted yet. */
    waitingOn: string[];
  }>;
  sheetCount: number;
  averagePercent: number | null;
  recommendations: Partial<Record<Recommendation, number>>;
}

/** Who on the panel is already booked. Advisory — the form warns, not refuses. */
export interface PanelConflict {
  user: string;
  name: string;
  clashesWith: string;
  at: string;
}

// ─── Salary advances ──────────────────────────────────────────────────────────
export type SalaryAdvanceStatus = "pending" | "hr_approved" | "approved" | "rejected";
export const SALARY_ADVANCE_STATUS_LABELS: Record<SalaryAdvanceStatus, string> = {
  pending: "Waiting on HR",
  hr_approved: "Waiting on finance",
  approved: "Paid",
  rejected: "Refused",
};
export interface SalaryAdvance {
  _id: string;
  employee: { _id: string; name: string; employeeCode?: string; designation?: string } | string;
  user: { _id: string; name: string; email?: string } | string;
  amount: number;
  currency: string;
  reason: string;
  neededBy?: string | null;
  monthlySalary: number;
  status: SalaryAdvanceStatus;
  months?: number | null;
  startMonth?: string | null;
  hrReviewedBy?: { _id: string; name: string } | string | null;
  hrReviewedAt?: string | null;
  hrNote?: string;
  financeReviewedAt?: string | null;
  financeNote?: string;
  financeRef?: string;
  paidOn?: string | null;
  paymentMethod?: string;
  rejectedBy?: "hr" | "finance" | null;
  /** HR, when HR raised it on the employee's behalf. */
  raisedBy?: { _id: string; name: string } | string | null;
  /** HR went over one month's salary, with a note saying why. */
  overLimit?: boolean;
  /** What was asked for, when finance paid a different amount (2026-11-10); `amount` is then what was paid. */
  requestedAmount?: number | null;
  createdAt: string;
}
export interface SalaryAdvanceEligibility {
  canRequest: boolean;
  /** Why not, when they can't. */
  reason: string;
  monthlySalary: number;
  maxAmount: number;
  currency: string;
  /** Still owed on an earlier advance. */
  owing: number;
  /** An advance already in progress. */
  open?: boolean;
}

// ─── Approvals console ────────────────────────────────────────────────────────
export const APPROVAL_MODULES = [
  "leave", "regularization", "reimbursement", "confirmation",
  "hiring", "offer", "resignation", "agreement", "procurement", "task",
] as const;
export type ApprovalModule = (typeof APPROVAL_MODULES)[number];

/** Where each row goes when you want the record in its own module. */
export const APPROVAL_MODULE_HREF: Record<ApprovalModule, string> = {
  leave: "/leave",
  regularization: "/regularization",
  reimbursement: "/reimbursements",
  confirmation: "/confirmations",
  hiring: "/hiring",
  offer: "/hiring/candidates",
  resignation: "/resignations",
  agreement: "/agreements",
  procurement: "/assets",
  task: "/tasks?tab=waiting",
};

export interface ApprovalDecision {
  outcome: "approved" | "rejected";
  at: string | null;
  by: { id: string | null; name: string } | null;
  note: string | null;
}

/** Seven record shapes, normalised to one row. */
export interface ApprovalRow {
  id: string;
  module: ApprovalModule;
  moduleLabel: string;
  organization: { id: string | null; name: string | null };
  title: string;
  raisedBy: { id: string | null; name: string } | null;
  raisedAt: string | null;
  summary: Array<{ label: string; value: string }>;
  chain: { step: number; total: number; waitingOn: string } | null;
  href: string;
  /** Only on the decided view. */
  decided?: ApprovalDecision | null;
}

export interface ApprovalInbox {
  rows: ApprovalRow[];
  counts: Partial<Record<ApprovalModule, number>>;
  total: number;
  /** Modules whose queue hit the per-module cap, so the list is not all of it. */
  capped: ApprovalModule[];
  limit: number;
  /** Server-owned, so the console and the dashboard agree on "stuck". */
  staleAfterDays: number;
}

/** Counts only — what the dashboard card needs, without the rows. */
export interface ApprovalSummary {
  /**
   * Whether this person has any approvals at all.
   *
   * The summary answers rather than refuses so the sidebar can ask it on every
   * page load without a hundred employees generating a 403 apiece. False means
   * the counts below are zeroes standing in for "nothing here", not an empty
   * queue somebody is entitled to look at — so the link is not drawn.
   */
  canAccess: boolean;
  total: number;
  stale: number;
  staleAfterDays: number;
  oldestRaisedAt: string | null;
  /** Organisations with something waiting, not organisations that exist. */
  organizations: number;
  byModule: Array<{
    module: ApprovalModule;
    label: string;
    count: number;
    oldest: string | null;
    stale: number;
  }>;
}

export interface ApprovalDetail {
  row: ApprovalRow;
  record: Record<string, unknown>;
}

export interface BulkDecideResult {
  requested: number;
  succeeded: number;
  failed: Array<{ id: string; ok: false; error: string }>;
}

// ─── Onboarding agreements ────────────────────────────────────────────────────
export type AgreementVariant = "onsite" | "remote";
export type AgreementKind = "nda" | "tc";
export const AGREEMENT_KIND_LABELS: Record<AgreementKind, string> = {
  nda: "Non-disclosure & non-compete",
  tc: "Terms & conditions",
};

export interface InductionProgress {
  duration: number;
  /** Seconds of the video seen, each part counted once. */
  watchedSeconds: number;
  lastPosition: number;
  /** The furthest point played to — how far the player lets them skip ahead. */
  furthest: number;
  /** Where the player opens: the first part they missed, or else the furthest point. */
  resumeAt: number;
  /** The end has been reached, but too much before it was missed to count. */
  reachedEnd: boolean;
  completed: boolean;
  completedAt: string | null;
  skipAttempts: number;
  /** How much of the video has been seen, each part once — neither scrubbing nor re-watching moves it. */
  percent: number;
}

export interface AgreementState {
  /** The organization holds new joiners at this gate. Off until HR turns it on. */
  required: boolean;
  variant: AgreementVariant;
  documents: Array<{ kind: AgreementKind; title: string; version: number; url: string; fileName?: string }>;
  video: { title: string; durationSeconds: number; url: string } | null;
  videoCompleted: boolean;
  agreement: {
    _id: string;
    status: "pending" | "approved" | "rejected";
    signedAt: string;
    reviewNote?: string;
    /** The signed copies — their name and signature on the document. */
    documents: Array<{ kind: AgreementKind; version: number; url: string }>;
  } | null;
  /** Onboarding also asks for a face — and the matching service is reachable. */
  faceRequired: boolean;
  faceEnrolled: boolean;
  cleared: boolean;
}

/** One person's signing, as HR reviews it. */
export interface SignedAgreementRow {
  _id: string;
  employee?: { _id: string; name: string; employeeCode?: string; designation?: string } | string | null;
  variant: AgreementVariant;
  typedName: string;
  status: "pending" | "approved" | "rejected" | "superseded" | "closed";
  signedAt: string;
  signedIp?: string | null;
  reviewNote?: string;
  reviewedAt?: string | null;
  signatureUrl: string;
  documents: Array<{ kind: AgreementKind; version: number; url: string; sourceSha256?: string }>;
  videoView?: { watchedSeconds?: number; completedAt?: string | null; skipAttempts?: number } | null;
  createdAt: string;
}

export interface AgreementTemplateRow {
  _id: string; kind: AgreementKind; variant: AgreementVariant; version: number;
  fileName?: string; url: string; sha256: string; createdAt: string;
}


// ─── Notifications ───────────────────────────────────────────────────────────
export type NotificationKind =
  | "leave" | "regularization" | "approval" | "announcement" | "reminder" | "payroll" | "system";

export interface AppNotification {
  _id: string;
  kind: NotificationKind;
  /** Approved, rejected, or simply something to know about. */
  tone: "positive" | "negative" | "neutral";
  title: string;
  body: string;
  /** Where clicking it goes. Empty when there is nowhere useful to send them. */
  href: string;
  /** Who caused it, when a person did. */
  actor?: { _id: string; name: string } | null;
  readAt: string | null;
  createdAt: string;
}

/** One thing the global search box found, whatever kind of thing it is. */
export interface SearchHit {
  id: string;
  /** Which source it came from, for grouping and the icon. */
  group: string;
  title: string;
  subtitle: string;
  href: string;
}


// ─── Programs ────────────────────────────────────────────────────────────────
export type ProgramStatus = "draft" | "open" | "closed" | "cancelled";

export interface Program {
  _id: string;
  title: string;
  description?: string;
  location?: string;
  startsAt: string;
  endsAt?: string | null;
  /** Places available; 0 means unlimited. */
  capacity: number;
  /** Places claimed. Written only by the server's atomic seat claim. */
  seatsTaken: number;
  status: ProgramStatus;
  /** R2 key. Prefer `imageUrl`, which the server builds at read time. */
  image?: string;
  /** Ready-to-use banner URL, or "" when there is none. */
  imageUrl?: string;
  createdBy?: { _id: string; name: string } | string | null;
  createdAt: string;
  updatedAt: string;
}

/** A program as one person sees it: the thing, plus their place in it. */
export interface ProgramForUser {
  program: Program;
  registered: boolean;
  /** Null where the program has no limit — "unlimited" is not "lots left". */
  seatsLeft: number | null;
  full: boolean;
}

export interface ProgramRegistration {
  _id: string;
  user: { _id: string; name: string; email: string } | string;
  status: "registered" | "cancelled";
  registeredAt: string;
}

export const PROGRAM_STATUS_LABELS: Record<ProgramStatus, string> = {
  draft: "Draft",
  open: "Open",
  closed: "Closed",
  cancelled: "Cancelled",
};


// ─── Backups ─────────────────────────────────────────────────────────────────
export interface BackupCollection {
  name: string;
  documents: number;
  bytes: number;
  /** included — in the archive. skipped/failed — `reason` says why. */
  status: "included" | "skipped" | "failed";
  reason: string;
}

export interface BackupRun {
  _id: string;
  key: string;
  filename: string;
  bytes: number;
  status: "running" | "complete" | "failed";
  error: string;
  trigger: "scheduled" | "manual";
  triggeredBy?: { _id: string; name: string } | string | null;
  collections: BackupCollection[];
  totals: {
    collections: number;
    included: number;
    skipped: number;
    failed: number;
    documents: number;
  };
  durationMs: number;
  startedAt: string;
  finishedAt: string | null;
}

/** What restoring one collection would do, before anything is written. */
export interface RestorePreview {
  collection: string;
  inArchive: number;
  liveNow: number;
  /** Present now and would be overwritten. */
  wouldReplace: number;
  /** Missing now and would come back. */
  wouldRestore: number;
  /** Live rows the archive does not mention — never touched. */
  untouched: number;
  sample: unknown[];
}

// ── Wallet (2026-11-04) ─────────────────────────────────────────────────────
// One person's month as money in and out: a day of salary for every day, what
// came off and why, commission, the rest of the payslip, and what finance paid.

export type WalletDayKind =
  | "on_time" | "late" | "early_out" | "half_day" | "absent" | "wfh"
  | "paid_leave" | "unpaid_leave" | "holiday" | "rest_day"
  | "no_record" | "upcoming" | "not_employed";

export interface WalletDeduction {
  kind: "lop" | "late" | "early_out";
  days: number;
  amount: number;
  reason: string;
}

export interface WalletDay {
  date: string;
  kind: WalletDayKind;
  label: string;
  checkIn: string | null;
  checkOut: string | null;
  lateMinutes: number;
  workedMinutes: number;
  credit: number;
  counted: boolean;
  deductions: WalletDeduction[];
  note: string | null;
}

export type WalletItemGroup =
  | "commission" | "slab" | "finance" | "reimbursement" | "overtime" | "one_time" | "paid_separately" | "loan" | "advance" | "structure";

export interface WalletItem {
  label: string;
  amount: number;
  direction: "credit" | "debit";
  group: WalletItemGroup;
  note: string | null;
  counted: boolean;
}

export interface WalletPayment {
  date: string | null;
  source: "payroll" | "separately" | "commission";
  label: string;
  method: string;
  account: string;
  reference: string;
  amount: number;
  reversed: boolean;
  note: string | null;
}

export interface WalletCommission {
  source: "crm" | "cs";
  name: string;
  detail: string | null;
  currency: string;
  amount: number;
  state: "earned" | "approved" | "on_payroll" | "paid";
  waiting: number;
  note: string | null;
  inBalance: boolean;
}

export type WalletStatus = "in_progress" | "awaiting_payroll" | "payslip" | "part_paid" | "paid" | "paused";

export interface Wallet {
  employee: { _id: string; name: string; employeeCode: string; designation: string };
  month: string;
  currency: string;
  status: WalletStatus;
  today: string;
  firstMonth: string | null;
  complete: boolean;
  salary: { monthly: number; perDay: number; monthTotal: number; structureName: string | null; employedShare: number; daysInMonth: number };
  muted: { reason: string } | null;
  payslip: { status: PayslipStatus; netPay: number; issuedAt: string | null; paidAt: string | null } | null;
  days: WalletDay[];
  reconcile: Array<{ kind: "lop" | "late" | "early_out"; amount: number; reason: string }>;
  items: WalletItem[];
  commission: WalletCommission[];
  payments: WalletPayment[];
  totals: { credited: number; deducted: number; net: number; paid: number; balance: number; financePayable: number | null };
  finance: { connected: boolean; error: string | null; crmError: string | null; runNumbers: string[]; onHold: string | null };
}

// ─── First days (a new joiner's first 15 days) ───────────────────────────────
export type FirstDaysStepKey = "induction" | "session" | "teamVideo" | "callListening" | "rolePlay" | "access" | "coldCalls";
/** Waiting: cannot be done yet. Overdue: its day has passed undone. */
export type FirstDaysStepStatus = "done" | "todo" | "waiting" | "overdue";

/** How sending one homework to several joiners went, joiner by joiner. */
export interface HomeworkSendResult { employeeId: string; name: string; ok: boolean; message: string }

export interface FirstDaysFile { name: string; url: string; at: string | null }
/** A file in a list — with its key, which is what removing that one sends back. */
export interface FirstDaysListedFile extends FirstDaysFile { key: string }

export interface FirstDaysStep {
  key: FirstDaysStepKey;
  /** Working day 1, 2 or 3. */
  day: number;
  dueDay: string;
  title: string;
  detail: string;
  status: FirstDaysStepStatus;
  /** When it can be done, if that time has not come yet. */
  opensAt: string | null;
  waitingFor: string | null;
  /** What the person looking may do now — the server decides. */
  can: string[];
  joinerConfirmed?: boolean;
  headConfirmed?: boolean;
  file?: FirstDaysFile | null;
  video?: { title: string; durationSeconds: number } | null;
  percent?: number;
  prompt?: string | null;
  link?: string | null;
  /** The joiner's write-up of the training calls. */
  notes?: string | null;
  tools?: { threeCx: boolean; zoho: boolean; crm: boolean | null };
  assigned?: boolean;
}

/**
 * One homework: the head's question document for a day of the fifteen, and
 * the joiner's answer. Counts as one step.
 */
export interface FirstDaysHomework {
  /** The list entry's id; "legacy-1"/"legacy-2" for the old fixed slots; "day-1" for the stand-in. */
  id: string;
  /** The stand-in for the expected day-1 homework, until the head sets one. */
  placeholder: boolean;
  /** A document (question file, answer file) or a video (watched in full, then written up). */
  kind: "document" | "video";
  title: string;
  /** "YYYY-MM-DD" — answers open on it. */
  day: string;
  /** Day N of the fifteen. */
  dayNumber: number;
  /** The last day an answer is on time. */
  dueDay: string;
  status: FirstDaysStepStatus;
  /** Answered, but after the due day. */
  late: boolean;
  /** The folder it's grouped under; "" for none. */
  folder: string;
  /** The question document — or the uploaded video. The first of `questions`. */
  question: FirstDaysFile | null;
  /** Every question file (one for a video). */
  questions: FirstDaysListedFile[];
  /** Every answer file — a document's answer, or a video write-up's attachments. */
  answers: FirstDaysListedFile[];
  /** A video from the company's Vimeo folder. The link is for heads and HR; joiners watch in HRMS. */
  vimeo: { name: string; link: string } | null;
  /** The answer file — optional alongside a video's write-up. */
  answer: FirstDaysFile | null;
  /** A video's write-up: what they learned. */
  notes: string | null;
  /** A video's length in seconds. */
  durationSeconds: number;
  /** A video watched to the end, as the server counted it. */
  watched: boolean;
  /** How much of a video has been watched. */
  percent: number;
  /** When it opens, for a day still ahead. */
  opensAt: string | null;
  /** An answer kept from before questions were required. */
  missingQuestion: boolean;
  /**
   * Joiner: answer | addAnswer (document; replaceAnswer on the old fixed slots), watch | writeUp (video).
   * Head or HR: add (stand-in) | addFiles | replaceQuestion | attachQuestion | move.
   */
  can: string[];
}

/** An additional homework: the joiner's own presentation video, with feedback. Optional; not counted. */
export interface FirstDaysExtra {
  id: string;
  title: string;
  day: string;
  dayNumber: number;
  /** The joiner's own folder it's grouped under; "" for none. */
  folder: string;
  /** Uploaded to HRMS: videos, and slides or documents… */
  files: (FirstDaysListedFile & { isVideo: boolean })[];
  /** …and links: Google Drive, YouTube or Vimeo. */
  links: { url: string; host: string }[];
  addedAt: string | null;
  updatedAt: string | null;
  feedback: { text: string; byName: string; at: string | null }[];
  /** Joiner: addFiles | remove | move. Head or HR: feedback. */
  can: string[];
}

export interface FirstDaysView {
  employee: {
    _id: string; name: string; employeeCode: string; designation: string;
    department: { _id: string; name: string; isSales: boolean } | null;
  };
  startDay: string;
  /** The 15th day — the portal is red from startDay to here. */
  endDay: string;
  /** Day N of 15; past 15 once it is over. */
  day: number;
  of: number;
  redActive: boolean;
  /** Today, in the joiner's zone. */
  today: string;
  /** Working days 1, 2 and 3. */
  stepDays: string[];
  steps: FirstDaysStep[];
  homework: {
    items: FirstDaysHomework[];
    answered: number;
    total: number;
    /** Whether this viewer can set a homework now — the head or HR, during the fifteen days. */
    canAdd: boolean;
    /** The days a homework can be set for; empty when canAdd is false. */
    days: { key: string; number: number }[];
    /** The folders in use on this guide. */
    folders: string[];
  };
  /** The joiner's own additional homework. canAdd: the joiner, during the fifteen days. */
  extras: { items: FirstDaysExtra[]; canAdd: boolean; folders: string[] };
  /** Steps and homework together. */
  doneCount: number;
  totalCount: number;
  complete: boolean;
  viewer: { isJoiner: boolean; isHead: boolean; isHr: boolean };
}

/** A video in the company's Vimeo folder, and whether it can play inside HRMS. */
export interface VimeoVideo {
  id: string;
  hash: string;
  name: string;
  durationSeconds: number;
  thumbnail: string | null;
  link: string;
  playable: boolean;
  /** Why it can't play inside HRMS, and what to change in Vimeo. */
  reason: string | null;
}

export interface WatchProgress { percent: number; furthest: number; resumeAt: number; reachedEnd: boolean; completed: boolean }

export interface TeamVideoInfo {
  _id: string; title: string; fileName: string; durationSeconds: number; url: string; uploadedAt: string; uploadedBy: string;
}

// ─── Recruitment ad spend ─────────────────────────────────────────────────────
export interface AdPlatform { key: string; label: string; active: boolean }

export interface AdSpendSettings {
  currency: string;
  /** Per calendar month; 0 = none set. */
  monthlyBudget: number;
  platforms: AdPlatform[];
  /** Monday the weekly log is owed from — null: no reminders, nothing reported missing. */
  trackingFrom: string | null;
  timeZone: string;
  saved: boolean;
  updatedAt: string | null;
  updatedBy: { _id: string; name: string } | null;
  today: string;
  currentWeek: string;
  lastWeek: string;
}

export interface AdSpendRequisition { _id: string; title: string; status: string; department: string }

export interface AdSpendLine {
  _id?: string;
  requisition: string | null;
  requisitionTitle?: string | null;
  role: string;
  amounts: { platform: string; amount: number }[];
  note: string;
  total?: number;
}

export interface AdSpendAttachment {
  _id: string; key: string; fileName: string; contentType: string; size: number; url: string;
  uploadedBy: { _id: string; name: string } | null; uploadedAt: string;
}

export interface AdSpendWeekDoc {
  _id: string;
  weekStart: string;
  lines: AdSpendLine[];
  total: number;
  currency: string;
  nothingSpent: boolean;
  note: string;
  attachments: AdSpendAttachment[];
  source: "entry" | "import";
  loggedBy: { _id: string; name: string } | null;
  loggedAt: string;
  updatedBy: { _id: string; name: string } | null;
  updatedAt: string;
  history: { at: string; by: { _id: string; name: string } | null; action: "logged" | "changed" | "imported"; total: number }[];
}

export interface AdSpendWeekView { weekStart: string; weekEnd: string; label: string; future: boolean; week: AdSpendWeekDoc | null }

export interface AdSpendWeekRow {
  weekStart: string; label: string; total: number; nothingSpent: boolean; roles: string[]; attachments: number;
  source: "entry" | "import"; loggedBy: { _id: string; name: string } | null; loggedAt: string; updatedAt: string;
}

export interface AdSpendWeekList { weeks: AdSpendWeekRow[]; missing: { weekStart: string; label: string }[] }

export interface AdSpendOverview {
  from: string;
  to: string;
  currency: string;
  monthlyBudget: number;
  trackingFrom: string | null;
  months: { month: string; total: number; byPlatform: Record<string, number>; overBudget: boolean }[];
  platforms: { key: string; label: string; active: boolean; spend: number; candidates: number; costPerCandidate: number | null }[];
  roles: {
    key: string; role: string; requisition: { _id: string; title: string; status: string } | null; total: number;
    byPlatform: Record<string, number>; weeks: number; applications: number | null; hired: number | null;
    costPerApplication: number | null; costPerHire: number | null;
  }[];
  totals: { spend: number; weeksLogged: number; candidates: number; candidatesFromAds: number };
  thisMonth: { month: string; spend: number; budget: number };
  lastWeek: { weekStart: string; label: string; status: "logged" | "nothing" | "missing" | "not_tracked"; total: number };
  missing: { weekStart: string; label: string }[];
}

// ─── Visa updates from employees ─────────────────────────────────────────────
export type VisaGateReason = "missing" | "missing_date" | "missing_copy" | "expired" | "returned";

export interface VisaSubmissionLite {
  _id: string; kind: "visa" | "renewal"; status: "pending" | "approved" | "rejected";
  submittedAt: string; expiryDate: string | null; fileName: string; reviewNote: string | null; reviewedAt: string | null;
}

/** Whether the popup must show for the person signed in. */
export interface MyVisaStatus {
  applies: boolean;
  required: boolean;
  reason: VisaGateReason | null;
  pending: boolean;
  renewalUntil: string | null;
  expiryDate: string | null;
  hasCopy: boolean;
  latest: VisaSubmissionLite | null;
}

export interface VisaSubmissionRow {
  _id: string;
  kind: "visa" | "renewal";
  status: "pending" | "approved" | "rejected";
  submittedAt: string;
  expiryDate: string | null;
  file: { name: string; url: string; contentType: string };
  reviewNote: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  employee: { _id: string; name: string; employeeCode: string; department: string; currentExpiry: string | null } | null;
}

export interface VisaOutstanding {
  counts: { total: number; upToDate: number; waiting: number; outstanding: number; exempt: number };
  rows: { _id: string; name: string; employeeCode: string; department: string; reason: VisaGateReason | null; expiryDate: string | null; hasCopy: boolean }[];
}

export * from "./dgo";

// ─── Tasks (2026-11-25) ───────────────────────────────────────────────────────
export type TaskStatus = "todo" | "in_progress" | "submitted" | "done" | "cancelled";
export type TaskPriority = "urgent" | "high" | "normal" | "low";

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  submitted: "Waiting for approval",
  done: "Done",
  cancelled: "Cancelled",
};
export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };

export interface TaskCategory { _id: string; name: string; color?: string; active?: boolean }

export interface TaskStep { _id: string; title: string; done: boolean; doneAt?: string | null }

export interface TaskReview { action: "approved" | "sent_back"; byName?: string; note?: string; at: string }

export interface TaskHistoryEntry {
  at: string; byName?: string; action: string; note?: string;
  /** Documents handed in with this submission, by name (2026-11-26). */
  files?: string[];
}

export interface TaskRepeat { kind: "daily" | "weekly" | "interval"; weekdays?: number[]; everyDays?: number | null }
export interface TaskEnds { kind: "count" | "date" | "never"; count?: number | null; date?: string | null }

/** A repeating task (Part 2): the plan that makes a copy per person on each date. */
export interface TaskSeries {
  _id: string;
  title: string;
  details?: string;
  category?: TaskCategory | null;
  priority: TaskPriority;
  steps: string[];
  needsApproval: boolean;
  proofRequired: boolean;
  assignees: Array<{ employee: { _id: string; name: string } | string | null; viaDepartment?: string | null }>;
  repeat: TaskRepeat;
  startDate: string;
  dueTime: string;
  timeZone: string;
  ends: TaskEnds;
  made: number;
  lastDate?: string | null;
  state: "active" | "paused" | "ended";
  createdBy?: { _id: string; name: string } | null;
  repeatText: string;
  next: string[];
  copies: { open: number; done: number; total: number };
  createdAt: string;
}

export interface Task {
  _id: string;
  batch: string;
  /** Set when it came from a repeating task. */
  series?: { _id: string; repeat: TaskRepeat; state: string } | string | null;
  occurrenceDate?: string | null;
  title: string;
  details?: string;
  category?: TaskCategory | null;
  priority: TaskPriority;
  assignee: { _id: string; name: string; employeeCode?: string; designation?: string } | null;
  assigneeUser?: string | null;
  viaDepartment?: { _id: string; name: string } | null;
  assignedBy?: { _id: string; name: string } | null;
  dueAt: string;
  steps: TaskStep[];
  needsApproval: boolean;
  proofRequired: boolean;
  status: TaskStatus;
  /** `files`: every document handed in (2026-11-26), each round's kept; absent from an older server. */
  submission: { note: string; fileName: string; fileUrl: string; at: string | null; files?: Array<{ name: string; url: string; at: string | null }> };
  /** Files HR attached when giving it. */
  attachments?: Array<{ name: string; url: string }>;
  /** Why it's late — asked only once it's overdue (2026-12-17); empty text on a task never late. */
  lateReason?: { text: string; at: string | null } | null;
  startedAt?: string | null;
  submittedAt?: string | null;
  doneAt?: string | null;
  cancelledAt?: string | null;
  reviews: TaskReview[];
  history?: TaskHistoryEntry[];
  progress: { done: number; total: number };
  overdue: boolean;
  /** Start to Mark done, in minutes; null until both have happened (2026-12-17). */
  workedMinutes?: number | null;
  /** What the person looking may do — only on a single task, from the server (2026-12-17). */
  viewer?: { isAssignee: boolean; canStart: boolean; canReview: boolean; canManage: boolean };
  createdAt: string;
}

/** Who a department head can give a task to: their departments and the people in them (2026-12-17). */
export interface TaskAssignable {
  departments: Array<{ _id: string; name: string }>;
  employees: Array<{ _id: string; name: string; employeeCode?: string; designation?: string; department: string | null }>;
}

export interface TaskSummary { dueToday: number; overdue: number; waiting: number; doneThisMonth: number; onTimeRate: number | null }
export interface MyTaskSummary { dueToday: number; overdue: number; sentBack: number; open: number; attention: number }

// ─── Day plans (2026-11-26) ───────────────────────────────────────────────────
export interface DayPlanRoutineItem { _id?: string; title: string; mins: number; steps: string[]; fixedAt?: string | null; kind: "task" | "break" }
export interface DayPlanRoutine {
  _id: string;
  name: string;
  employee: { _id: string; name: string; employeeCode?: string; designation?: string } | null;
  weekdays: number[];
  startAt: string;
  roundEveryMins: number;
  items: DayPlanRoutineItem[];
  active: boolean;
}
export interface DayPlanStep { _id: string; title: string; done: boolean; doneAt?: string | null }
export interface DayPlanItem {
  _id: string; title: string; mins: number; steps: DayPlanStep[]; fixedAt?: string | null; kind: "task" | "break";
  plannedAt?: string | null; addedByHim?: boolean; addedByHr?: boolean; done: boolean; doneAt?: string | null;
  start: string; end: string; free: number; over: number;
}
export interface DayPlanDayView {
  _id: string; plan: string; date: string; startAt: string; endsAt: string; planName?: string;
  items: DayPlanItem[];
  rounds: Array<{ due: string; doneAt: string | null }>;
  progress: { done: number; total: number };
}

/** Someone's balances as HR sees them, with the manual edits made (2026-11-26). */
export interface EmployeeLeaveBalances {
  employee: { _id: string; name: string; employeeCode?: string };
  year: number;
  balances: LeaveBalance[];
  history: Array<{ type: string; month: number | null; at: string; byName?: string; from: number; to: number; delta: number; reason: string }>;
}

// ─── Logs (2026-12-10) ───────────────────────────────────────────────────────
export interface EmailLogRow {
  _id: string; to: string[]; subject: string; status: "sent" | "failed" | "not_sent"; reason?: string;
  from?: string; text?: string; private?: boolean; attachments?: string[]; createdAt: string;
}
export interface ActivityLogRow {
  _id: string; user?: { _id: string; name: string } | null; email?: string; method: string; path: string;
  area: string; action: string; recordId?: string; status: number; ok: boolean; ip?: string; device?: string; createdAt: string;
}
export interface ViewAsLogRow { _id: string; action: string; actorName: string; targetName?: string | null; detail?: string; createdAt: string }

// ─── Security audits (2026-12-12) ────────────────────────────────────────────
export type AssetOs = "" | "windows" | "mac" | "linux" | "chromeos" | "other";
export const ASSET_OS_LABELS: Record<Exclude<AssetOs, "">, string> = { windows: "Windows", mac: "Mac", linux: "Linux", chromeos: "ChromeOS", other: "Other" };
export const AUDIT_CHECKS = [
  { key: "updates", part: "remote", label: "Windows is up to date" },
  { key: "antivirus", part: "remote", label: "Antivirus on and up to date" },
  { key: "firewall", part: "remote", label: "Firewall on" },
  { key: "screen_lock", part: "remote", label: "Password and screen lock set" },
  { key: "admin_accounts", part: "remote", label: "No unknown admin accounts" },
  { key: "software", part: "remote", label: "No unapproved software" },
  { key: "encryption", part: "remote", label: "Disk encryption (BitLocker) on" },
  { key: "usb", part: "remote", label: "USB storage policy followed" },
  { key: "tag_serial", part: "onsite", label: "Asset tag and serial match HRMS" },
  { key: "physical", part: "onsite", label: "Physical condition fine" },
] as const;
export type AuditCheckResult = "pass" | "fail" | "na";
export interface AuditCheck { key: string; result: AuditCheckResult; note?: string; fixedAt?: string | null; fixedByName?: string; fixedNote?: string }
export interface AuditFile { key: string; name: string; url: string; at?: string; byName?: string; removedAt?: string | null; removedByName?: string }
export interface AuditCompareLine { assetTag: string; assetName: string; office: string; holderName: string; items: string[] }
export interface AuditHeadline { total: number; done: number; passed: number; issues: number }
export interface SecurityAuditCompare {
  month: string; previousMonth: string | null;
  headline: { now: AuditHeadline; before: AuditHeadline | null };
  perCheck: Array<{ key: string; label: string; now: number; before: number }>;
  perOffice: Array<{ office: string; now: AuditHeadline; before: AuditHeadline }>;
  machines: { newProblems: AuditCompareLine[]; fixed: AuditCompareLine[]; stillFailing: AuditCompareLine[]; newThisMonth: AuditCompareLine[]; notAuditedYet: AuditCompareLine[]; goneSinceLastMonth: AuditCompareLine[] };
}
export interface SecurityAuditRow {
  _id: string; round: string; asset: string; assetTag: string; assetName: string; kind: "pc" | "laptop";
  office: string; location: string; department: string; holderName: string; inRepair: boolean; order: number;
  date: string; time: string; startsAt: string; status: "scheduled" | "done"; result: "" | "pass" | "issues";
  checks: AuditCheck[]; notes?: string; auditorName?: string; doneAt?: string | null;
  moves: Array<{ from: string; to: string; why: string; byName: string; at: string }>;
  files?: AuditFile[];
  remoteDoneAt?: string | null; remoteByName?: string; onsiteDoneAt?: string | null; onsiteByName?: string;
  scan?: AuditScan;
}
export type AuditPart = "remote" | "onsite";
export interface AuditScan {
  at?: string | null; computerName?: string; serial?: string; serialOnRecord?: string; serialMatches?: boolean | null;
  suggestions?: Array<{ key: string; result: "" | "pass" | "fail"; why: string }>; lists?: { admins?: string[]; software?: string[] };
}
export interface MyOnsiteRound { roundId: string; month: string; offices: string[]; audits: SecurityAuditRow[] }
export interface SecurityAuditRound {
  _id: string; month: string; startDate: string; minutesPerMachine: number; perDay: number; slots: string[]; holidays: string[];
  auditors: Array<{ _id: string; name: string; email?: string }> | string[]; createdByName?: string; createdAt: string;
  total?: number; done?: number; issues?: number;
  files?: AuditFile[];
  onsiteCheckers?: Array<{ office: string; user: { _id: string; name: string; email?: string } | string | null }>;
}
