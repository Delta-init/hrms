"use client";
import { useState } from "react";
import { motion } from "framer-motion";
import {
  CalendarClock, Plus, Pencil, Trash2, Loader2, Check, X,
  CalendarDays, PartyPopper, ListChecks, CalendarRange, Inbox, Send, Wallet, CalendarPlus, Undo2,
} from "lucide-react";
import { useLeaves, useMyLeaves, useReviewLeave, useDeleteLeave, useWithdrawLeave, useHolidays, useDeleteHoliday, useSetLeaveStatus } from "@/hooks/useLeaves";
import { useAuth } from "@/hooks/useAuth";
import { useTableQuery } from "@/hooks/useTableQuery";
import { DateRangeFilter } from "@/components/shared/DateRangeFilter";
import { PageHeader } from "@/components/shared/PageHeader";
import { Tabs } from "@/components/shared/Tabs";
import { DataTable, type DataTableColumn } from "@/components/shared/DataTable";
import { LeaveDialog } from "@/components/leave/LeaveDialog";
import { CertificateStatus, awaitingCertificate } from "@/components/leave/CertificateStatus";
import { HolidayDialog } from "@/components/leave/HolidayDialog";
import { LeaveCalendar } from "@/components/leave/LeaveCalendar";
import { LeaveBalances } from "@/components/leave/LeaveBalances";
import { CompOffLedger } from "@/components/leave/CompOffLedger";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { ReviewDialog } from "@/components/shared/ReviewDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader,
  ResponsiveDialogTitle, ResponsiveDialogDescription, ResponsiveDialogFooter,
} from "@/components/ui/responsive-dialog";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmployeeMultiSelect } from "@/components/pickers";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getInitials, cn } from "@/lib/utils";
import { canActOnWorkflowStep, workflowStepLabel } from "@/lib/workflow";
import { LEAVE_TYPE_LABELS, type LeaveRequest, type LeaveStatus, type LeaveType, leaveTypeLabel, workedDaysLabel, BUILTIN_LEAVE_TYPES, type Holiday } from "@/types";

const ALL = "__all__";
const statusStyles: Record<LeaveStatus, string> = {
  pending: "bg-amber-500/10 text-amber-600 border-amber-500/20",
  approved: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20",
  rejected: "bg-red-500/10 text-red-600 border-red-500/20",
  cancelled: "bg-muted text-muted-foreground border-border",
};
const fmtDate = (iso: string, tz?: string) => new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: tz }).format(new Date(iso));

/** When it was raised / decided, in Dubai time: "08 Dec, 10:32". */
const fmtWhen = (iso?: string | null) => iso
  ? new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Dubai" }).format(new Date(iso))
  : "";
const nameOf = (v: unknown) => (v && typeof v === "object" ? (v as { name?: string }).name ?? "" : "");
const leaveOwnerId = (l: LeaveRequest) => (l.user && typeof l.user === "object" ? l.user._id : String(l.user ?? ""));

/** "Requested 08 Dec, 10:32" under the dates (2026-12-08). */
function RaisedAt({ leave }: { leave: LeaveRequest }) {
  return leave.createdAt ? <span className="block text-[11px] text-muted-foreground">Requested {fmtWhen(leave.createdAt)}</span> : null;
}

/**
 * Who decided it and when, under the status: each workflow step's approver
 * (department head, HR …), or the one reviewer, then any later change HR made
 * by hand — a revoke shows as "Cancelled by … · time".
 */
function DecidedBy({ leave }: { leave: LeaveRequest }) {
  const lines: string[] = [];
  for (const t of leave.approvalTrail ?? []) {
    lines.push(`${t.action === "approved" ? "Approved" : "Rejected"} by ${nameOf(t.by) || t.roleName || "approver"}${t.roleName && nameOf(t.by) ? ` (${t.roleName})` : ""} · ${fmtWhen(t.at)}`);
  }
  if (!leave.approvalTrail?.length && leave.reviewedAt && (leave.status === "approved" || leave.status === "rejected")) {
    lines.push(`${leave.status === "approved" ? "Approved" : "Rejected"}${nameOf(leave.reviewedBy) ? ` by ${nameOf(leave.reviewedBy)}` : ""} · ${fmtWhen(leave.reviewedAt)}`);
  }
  for (const h of leave.statusHistory ?? []) {
    const word = h.to === "cancelled" && h.from === "approved" ? "Revoked" : h.to[0].toUpperCase() + h.to.slice(1);
    lines.push(`${word} by ${nameOf(h.by) || "HR"} · ${fmtWhen(h.at)}`);
  }
  if (!lines.length) return null;
  return <>{lines.map((t, i) => <span key={i} className="block text-[11px] text-muted-foreground">{t}</span>)}</>;
}

/** HR takes back an approval — whoever gave it — with a reason the employee sees. */
function RevokeDialog({ leave, onOpenChange }: { leave: LeaveRequest | null; onOpenChange: (open: boolean) => void }) {
  const [note, setNote] = useState("");
  const { mutate: setStatus, isPending } = useSetLeaveStatus();
  const who = leave ? nameOf(leave.user) : "";
  return (
    <ResponsiveDialog open={!!leave} onOpenChange={(o) => { if (!o) setNote(""); onOpenChange(o); }}>
      <ResponsiveDialogContent desktopClassName="max-w-sm">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>Revoke approved leave</ResponsiveDialogTitle>
          {leave && (
            <ResponsiveDialogDescription className="px-4 pt-1 sm:px-0">
              {who} · {leaveTypeLabel(leave.type)} · {fmtDate(leave.startDate, leave.timeZone)} → {fmtDate(leave.endDate, leave.timeZone)}. It becomes Cancelled and {who || "the employee"} is told why.
            </ResponsiveDialogDescription>
          )}
        </ResponsiveDialogHeader>
        <div className="space-y-2 px-4 sm:px-0">
          <Label htmlFor="revokeNote">Reason (required)</Label>
          <Textarea id="revokeNote" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why the approval is taken back — the employee sees this" />
        </div>
        <ResponsiveDialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>Cancel</Button>
          <Button className="bg-red-600 hover:bg-red-700" disabled={isPending || note.trim().length < 3}
            onClick={() => leave && setStatus({ id: leave._id, status: "cancelled", note: `Approval revoked: ${note.trim()}` }, { onSuccess: () => { setNote(""); onOpenChange(false); } })}>
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}Revoke
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

// Simple table for Approvals / My tabs (bounded lists).
function SimpleLeaveTable({ leaves, loading, emptyText, canApprove, onReview, reviewerRoleId, isSuperAdmin, onWithdraw, withdrawing, meId, onRevoke }: {
  leaves: LeaveRequest[]; loading?: boolean; emptyText: string; canApprove?: boolean; meId?: string;
  onRevoke?: (l: LeaveRequest) => void;
  onReview?: (l: LeaveRequest, a: "approved" | "rejected") => void;
  reviewerRoleId?: string; isSuperAdmin?: boolean;
  onWithdraw?: (l: LeaveRequest) => void; withdrawing?: boolean;
}) {
  const showActions = canApprove || !!onWithdraw || !!onRevoke;
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-5 py-3 font-semibold">Employee</th><th className="px-5 py-3 font-semibold">Type</th>
              <th className="px-5 py-3 font-semibold">Dates</th><th className="px-5 py-3 font-semibold">Days</th>
              <th className="px-5 py-3 font-semibold">Status</th>{showActions && <th className="px-5 py-3 text-right font-semibold">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {loading ? <tr><td colSpan={6} className="px-5 py-16 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" /></td></tr>
            : leaves.length === 0 ? <tr><td colSpan={6} className="px-5 py-16 text-center text-muted-foreground">{emptyText}</td></tr>
            : leaves.map((l) => {
              const name = l.user && typeof l.user === "object" ? l.user.name : "—";
              return (
                <tr key={l._id} className="hover:bg-muted/30">
                  <td className="px-5 py-3.5"><div className="flex items-center gap-3"><div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{getInitials(name)}</div><span className="font-medium">{name}</span></div></td>
                  <td className="px-5 py-3.5">{leaveTypeLabel(l.type)}<WorkedDays leave={l} /><CertificateStatus leave={l} meId={meId} /></td>
                  <td className="px-5 py-3.5 text-xs text-muted-foreground">{fmtDate(l.startDate, l.timeZone)} → {fmtDate(l.endDate, l.timeZone)}<RaisedAt leave={l} /></td>
                  <td className="px-5 py-3.5 font-medium">{l.days}</td>
                  <td className="px-5 py-3.5">
                    <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize", statusStyles[l.status])}>{l.status}</span>
                    {workflowStepLabel(l) && <span className="ml-1.5 text-[11px] text-muted-foreground">{workflowStepLabel(l)}</span>}
                    <DecidedBy leave={l} />
                  </td>
                  {showActions && (
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-1">
                        {canApprove && l.status === "pending" && canActOnWorkflowStep(l, reviewerRoleId, isSuperAdmin) && <>
                          <Button size="sm" variant="outline" className="h-7 gap-1 text-emerald-600" disabled={awaitingCertificate(l)} title={awaitingCertificate(l) ? "Waiting for the medical certificate" : undefined} onClick={() => onReview?.(l, "approved")}><Check className="h-3.5 w-3.5" />Approve</Button>
                          <Button size="sm" variant="outline" className="h-7 gap-1 text-red-600" onClick={() => onReview?.(l, "rejected")}><X className="h-3.5 w-3.5" />Reject</Button>
                        </>}
                        {onRevoke && l.status === "approved" && leaveOwnerId(l) !== meId && (
                          <Button size="sm" variant="outline" className="h-7 gap-1 text-red-600" onClick={() => onRevoke(l)}><Undo2 className="h-3.5 w-3.5" />Revoke</Button>
                        )}
                        {onWithdraw && l.status === "pending" && (
                          <Button size="sm" variant="outline" className="h-7 gap-1 text-muted-foreground hover:text-destructive" disabled={withdrawing} onClick={() => onWithdraw(l)}>
                            <X className="h-3.5 w-3.5" />Withdraw
                          </Button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export default function LeavePage() {
  const { user, hasPermission } = useAuth();
  const canView = hasPermission("leave", "view");
  const canCreate = hasPermission("leave", "create");
  const canApprove = hasPermission("leave", "approve");
  const canEdit = hasPermission("leave", "edit");
  const canDelete = hasPermission("leave", "delete");
  const reviewerRoleId = user?.role?._id;
  const isSuperAdmin = !!user?.role?.isSystemRole && user?.role?.roleName === "Super Admin";

  const [tab, setTab] = useState("requests");
  const [employeeIds, setEmployeeIds] = useState<string[]>([]);
  const query = useTableQuery({ defaultSortBy: "createdAt", defaultSortOrder: "desc" });

  const employeeFilter = employeeIds.length ? employeeIds.join(",") : undefined;
  const leaveParams = { ...query.params, ...(employeeFilter ? { user: employeeFilter } : {}) };
  const { data: reqData, isLoading: reqLoading, isFetching } = useLeaves(canApprove ? leaveParams : undefined);
  const { data: allData } = useLeaves(canApprove ? { limit: "500" } : undefined);
  const { data: pendingData } = useLeaves(canApprove ? { status: "pending", limit: "200", ...(employeeFilter ? { user: employeeFilter } : {}) } : undefined);
  const { data: mineData, isLoading: mineLoading } = useMyLeaves({ limit: "200" });
  const { data: holidayData } = useHolidays({ limit: "200" });

  const { mutate: reviewLeave, isPending: reviewing } = useReviewLeave();
  const { mutate: removeLeave, isPending: deleting } = useDeleteLeave();
  const { mutate: withdrawLeave, isPending: withdrawing } = useWithdrawLeave();
  const { mutate: removeHoliday } = useDeleteHoliday();

  const pending = pendingData?.data ?? [];
  const mine = mineData?.data ?? [];
  const holidays = holidayData?.data ?? [];
  const calendarLeaves = (allData?.data ?? mine).filter((leave) => !employeeIds.length || employeeIds.includes(typeof leave.user === "object" && leave.user ? leave.user._id : String(leave.user)));

  const [leaveDialog, setLeaveDialog] = useState(false);
  const [applyDialog, setApplyDialog] = useState(false);
  const [holidayDialog, setHolidayDialog] = useState(false);
  const [editingHoliday, setEditingHoliday] = useState<Holiday | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selected, setSelected] = useState<LeaveRequest | null>(null);
  const [review, setReview] = useState<{ leave: LeaveRequest; action: "approved" | "rejected" } | null>(null);
  const [withdrawTarget, setWithdrawTarget] = useState<LeaveRequest | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<LeaveRequest | null>(null);

  const tabs = [
    canApprove && { key: "requests", label: "Requests", icon: ListChecks },
    canView && { key: "calendar", label: "Calendar", icon: CalendarRange },
    canApprove && { key: "approvals", label: "Approvals", icon: Inbox, count: pending.length },
    { key: "apply", label: "Apply", icon: Send },
    { key: "balances", label: "Balances", icon: Wallet },
    { key: "comp-off", label: "Comp-Off", icon: CalendarPlus },
    canView && { key: "holidays", label: "Holidays", icon: CalendarDays },
  ].filter(Boolean) as { key: string; label: string; icon: React.ElementType; count?: number }[];
  const activeTab = tabs.some((t) => t.key === tab) ? tab : (tabs[0]?.key ?? "apply");

  const columns: DataTableColumn<LeaveRequest>[] = [
    {
      id: "employee", label: "Employee", alwaysVisible: true,
      render: (l) => { const name = l.user && typeof l.user === "object" ? l.user.name : "—"; return <div className="flex items-center gap-3"><div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{getInitials(name)}</div><span className="font-medium">{name}</span></div>; },
    },
    { id: "type", label: "Type", sortKey: "type", render: (l) => <>{leaveTypeLabel(l.type)}{l.halfDay && <span className="ml-1 text-xs text-muted-foreground">(½)</span>}<WorkedDays leave={l} /><CertificateStatus leave={l} meId={user?._id} /></> },
    { id: "dates", label: "Dates", sortKey: "startDate", render: (l) => <span className="text-xs text-muted-foreground">{fmtDate(l.startDate, l.timeZone)} → {fmtDate(l.endDate, l.timeZone)}<RaisedAt leave={l} /></span> },
    { id: "days", label: "Days", sortKey: "days", render: (l) => <span className="font-medium">{l.days}</span> },
    {
      id: "status", label: "Status", sortKey: "status",
      render: (l) => (
        <>
          <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize", statusStyles[l.status])}>{l.status}</span>
          {workflowStepLabel(l) && <span className="ml-1.5 text-[11px] text-muted-foreground">{workflowStepLabel(l)}</span>}
          <DecidedBy leave={l} />
        </>
      ),
    },
    { id: "reviewedBy", label: "Reviewed by", defaultVisible: false, render: (l) => <span className="text-muted-foreground">{typeof l.reviewedBy === "object" && l.reviewedBy ? l.reviewedBy.name : "—"}</span> },
    {
      id: "actions", label: "", alwaysVisible: true, align: "right",
      render: (l) => (
        <div className="flex items-center justify-end gap-1">
          {canApprove && l.status === "pending" && canActOnWorkflowStep(l, reviewerRoleId, isSuperAdmin) && <>
            <Button size="sm" variant="outline" className="h-7 gap-1 text-emerald-600" disabled={awaitingCertificate(l)} title={awaitingCertificate(l) ? "Waiting for the medical certificate" : undefined} onClick={() => setReview({ leave: l, action: "approved" })}><Check className="h-3.5 w-3.5" />Approve</Button>
            <Button size="sm" variant="outline" className="h-7 gap-1 text-red-600" onClick={() => setReview({ leave: l, action: "rejected" })}><X className="h-3.5 w-3.5" />Reject</Button>
          </>}
          {canApprove && l.status === "approved" && leaveOwnerId(l) !== user?._id && (
            <Button size="sm" variant="outline" className="h-7 gap-1 text-red-600" onClick={() => setRevokeTarget(l)}><Undo2 className="h-3.5 w-3.5" />Revoke</Button>
          )}
          {(canEdit || canDelete) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-8 w-8"><Pencil className="h-3.5 w-3.5" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canEdit && <DropdownMenuItem onClick={() => { setSelected(l); setLeaveDialog(true); }} className="cursor-pointer"><Pencil className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>}
                {canDelete && <DropdownMenuItem onClick={() => { setSelected(l); setDeleteOpen(true); }} className="cursor-pointer text-destructive focus:text-destructive"><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      ),
    },
  ];

  const filters = (
    <>
      <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Employee</Label>
        <EmployeeMultiSelect value={employeeIds} onChange={setEmployeeIds} placeholder="All employees" className="h-9 w-[180px]" />
      </div>
      <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Status</Label>
        <Select value={query.filters.status ?? ALL} onValueChange={(v) => query.setFilter("status", v)}><SelectTrigger className="h-9 w-[130px]"><SelectValue placeholder="All" /></SelectTrigger><SelectContent><SelectItem value={ALL}>All status</SelectItem>{(["pending", "approved", "rejected", "cancelled"] as LeaveStatus[]).map((s) => <SelectItem key={s} value={s} className="capitalize">{s}</SelectItem>)}</SelectContent></Select>
      </div>
      <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Type</Label>
        <Select value={query.filters.type ?? ALL} onValueChange={(v) => query.setFilter("type", v)}><SelectTrigger className="h-9 w-[130px]"><SelectValue placeholder="All" /></SelectTrigger><SelectContent><SelectItem value={ALL}>All types</SelectItem>{BUILTIN_LEAVE_TYPES.map((t) => <SelectItem key={t} value={t}>{LEAVE_TYPE_LABELS[t]}</SelectItem>)}</SelectContent></Select>
      </div>
      <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">From</Label><Input type="date" value={query.filters.dateFrom ?? ""} onChange={(e) => query.setFilter("dateFrom", e.target.value)} className="h-9 w-[150px]" /></div>
      <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">To</Label><Input type="date" value={query.filters.dateTo ?? ""} onChange={(e) => query.setFilter("dateTo", e.target.value)} className="h-9 w-[150px]" /></div>
    </>
  );

  return (
    <div>
      <PageHeader
        title="Leave"
        description="Requests, approvals, calendar and the holiday calendar."
        icon={CalendarClock}
        action={canView && canCreate && activeTab === "requests" && <Button onClick={() => { setSelected(null); setLeaveDialog(true); }} className="shadow-sm"><Plus className="h-4 w-4" />New Request</Button>}
      />

      <Tabs tabs={tabs} value={activeTab} onChange={setTab} />

      {activeTab === "requests" && (
        <DataTable
          tableId="leave-requests" columns={columns} rows={reqData?.data ?? []} rowKey={(l) => l._id}
          loading={reqLoading || isFetching} pagination={reqData?.pagination} query={query}
          searchable={false} filters={filters} rowLabel="requests" emptyText="No leave requests match the filters." minWidth={720}
            quickFilters={
              <DateRangeFilter
                from={query.filters.dateFrom}
                to={query.filters.dateTo}
                onChange={({ from, to }) => query.setFilters({ dateFrom: from, dateTo: to })}
                onClear={() => query.setFilters({ dateFrom: undefined, dateTo: undefined })}
              />
            }
          exportName="leave-requests"
          exportMapper={(l) => ({
            Employee: l.user && typeof l.user === "object" ? l.user.name : "",
            Type: leaveTypeLabel(l.type), "Worked day(s)": workedDaysLabel(l), Start: fmtDate(l.startDate, l.timeZone), End: fmtDate(l.endDate, l.timeZone),
            Days: l.days, HalfDay: l.halfDay ? "Yes" : "No", Status: l.status,
            ReviewedBy: typeof l.reviewedBy === "object" && l.reviewedBy ? l.reviewedBy.name : "",
            Requested: fmtWhen(l.createdAt), Decided: fmtWhen(l.reviewedAt),
          })}
        />
      )}

      {activeTab === "calendar" && <div className="space-y-3"><div className="flex flex-wrap items-center gap-2"><Label className="text-xs text-muted-foreground">Employees</Label><EmployeeMultiSelect value={employeeIds} onChange={setEmployeeIds} placeholder="All employees" className="h-9 w-[220px]" /></div><Card className="p-5"><LeaveCalendar leaves={calendarLeaves} holidays={holidays} /></Card></div>}

      {activeTab === "approvals" && <div className="space-y-3"><div className="flex flex-wrap items-center gap-2"><Label className="text-xs text-muted-foreground">Employees</Label><EmployeeMultiSelect value={employeeIds} onChange={setEmployeeIds} placeholder="All employees" className="h-9 w-[220px]" /></div><SimpleLeaveTable meId={user?._id} leaves={pending} emptyText="No pending requests 🎉" canApprove={canApprove} onReview={(l, a) => setReview({ leave: l, action: a })} reviewerRoleId={reviewerRoleId} isSuperAdmin={isSuperAdmin} /></div>}

      {activeTab === "apply" && (
        <div className="space-y-4">
          <Card className="flex items-center justify-between p-5">
            <div><h3 className="text-base font-semibold">Apply for leave</h3><p className="text-sm text-muted-foreground">{canApprove ? "Submit a leave request for an employee." : "Submit a leave request for yourself. It goes to your manager for approval."}</p></div>
            <Button onClick={() => setApplyDialog(true)}><Plus className="h-4 w-4" />Apply</Button>
          </Card>
          {canApprove && <div className="flex flex-wrap items-center gap-2"><Label className="text-xs text-muted-foreground">Employees</Label><EmployeeMultiSelect value={employeeIds} onChange={setEmployeeIds} placeholder="All employees" className="h-9 w-[220px]" /></div>}
          <div><h4 className="mb-2 text-sm font-semibold text-muted-foreground">{canApprove ? "Leave Requests" : "My Requests"}</h4><SimpleLeaveTable meId={user?._id} leaves={canApprove ? reqData?.data ?? [] : mine} loading={canApprove ? reqLoading || isFetching : mineLoading} emptyText={canApprove ? "No leave requests match the selected employees." : "You haven't applied for any leave yet."} onWithdraw={!canApprove ? setWithdrawTarget : undefined} withdrawing={withdrawing} onRevoke={canApprove ? setRevokeTarget : undefined} /></div>
        </div>
      )}

      {activeTab === "balances" && <LeaveBalances canManage={canEdit} />}

      {activeTab === "comp-off" && <CompOffLedger canManage={canApprove} />}

      {activeTab === "holidays" && (
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-primary" /><h3 className="text-sm font-semibold">Holiday Calendar</h3></div>
            {canCreate && <Button size="sm" variant="outline" className="h-8" onClick={() => { setEditingHoliday(null); setHolidayDialog(true); }}><Plus className="h-3.5 w-3.5" />Add</Button>}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {holidays.length === 0 ? <p className="col-span-2 py-6 text-center text-sm text-muted-foreground">No holidays added.</p>
            : holidays.map((h) => (
              <div key={h._id} className="group flex items-center gap-3 rounded-lg border border-border p-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><PartyPopper className="h-4 w-4" /></div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{h.name}</p>
                  <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                    <span>{fmtDate(h.date, h.timeZone)} · {h.type}{h.recurring ? " · yearly" : ""}</span>
                    {/* Who this is for, right where it can be misread — the list
                        has no other way to tell a WFH-only day from everybody's. */}
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                        h.workMode === "office" ? "bg-sky-500/10 text-sky-600 dark:text-sky-400"
                          : h.workMode === "wfh" ? "bg-violet-500/10 text-violet-600 dark:text-violet-400"
                          : "bg-muted text-muted-foreground"
                      )}
                    >
                      {h.workMode === "office" ? "Office only" : h.workMode === "wfh" ? "WFH only" : "Everyone"}
                    </span>
                    {h.provisional && (
                      <span className="rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">
                        Date may move
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                  {canEdit && (
                    <button onClick={() => { setEditingHoliday(h); setHolidayDialog(true); }} className="p-1 text-muted-foreground hover:text-foreground">
                      <Pencil className="h-4 w-4" />
                    </button>
                  )}
                  {canDelete && (
                    <button onClick={() => removeHoliday(h._id)} className="p-1 text-muted-foreground hover:text-destructive">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <LeaveDialog open={leaveDialog} onOpenChange={setLeaveDialog} leave={selected} />
      <RevokeDialog leave={revokeTarget} onOpenChange={(o) => !o && setRevokeTarget(null)} />
      <LeaveDialog open={applyDialog} onOpenChange={setApplyDialog} lockToUserId={canApprove ? undefined : user?._id} />
      <HolidayDialog
        open={holidayDialog}
        onOpenChange={(v) => { setHolidayDialog(v); if (!v) setEditingHoliday(null); }}
        holiday={editingHoliday}
      />
      <ConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} title="Delete leave request" description="This leave request will be permanently removed." isPending={deleting} onConfirm={() => selected && removeLeave(selected._id, { onSuccess: () => setDeleteOpen(false) })} />
      <ConfirmDialog
        open={!!withdrawTarget} onOpenChange={(o) => !o && setWithdrawTarget(null)}
        title="Withdraw leave request" description="This request will be marked as cancelled. You can apply again if you still need the time off."
        confirmLabel="Withdraw"
        isPending={withdrawing}
        onConfirm={() => withdrawTarget && withdrawLeave(withdrawTarget._id, { onSuccess: () => setWithdrawTarget(null) })}
      />
      <ReviewDialog open={!!review} onOpenChange={(o) => !o && setReview(null)} action={review?.action ?? "approved"} subject={review ? `${review.leave.user && typeof review.leave.user === "object" ? review.leave.user.name : ""} · ${leaveTypeLabel(review.leave.type)}${workedDaysLabel(review.leave) ? ` · worked ${workedDaysLabel(review.leave)}` : ""}` : undefined} isPending={reviewing} onConfirm={(note) => review && reviewLeave({ id: review.leave._id, data: { status: review.action, reviewNote: note || undefined } }, { onSuccess: () => setReview(null) })} />
    </div>
  );
}

/** Comp-off leave: the day(s) worked it pays back, under its type. Nothing for older requests or other types. */
function WorkedDays({ leave }: { leave: LeaveRequest }) {
  const label = leave.type === "comp_off" ? workedDaysLabel(leave) : "";
  return label ? <span className="block text-xs text-muted-foreground">Worked {label}</span> : null;
}
