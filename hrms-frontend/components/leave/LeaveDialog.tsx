"use client";
import { useEffect, useMemo, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Stethoscope } from "lucide-react";
import {
  ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader,
  ResponsiveDialogTitle, ResponsiveDialogFooter,
} from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UserSelect } from "@/components/pickers";
import { leaveFormSchema, type LeaveFormValues } from "@/lib/validations/leaveSchema";
import { useCreateLeave, useUpdateLeave, useLeaveOptions, useSetLeaveStatus } from "@/hooks/useLeaves";
import { useUser } from "@/hooks/useUsers";
import { useAuth } from "@/hooks/useAuth";
import { useMyCompOffBalance, useCompOffBalanceFor, useCompOffDays } from "@/hooks/useCompOff";
import { CERTIFIED_SICK, LEAVE_TYPE_LABELS, TIME_ZONES, fmtWorkedDay, type LeaveRequest, type LeaveStatus, type LeaveType } from "@/types";

/** ISO → YYYY-MM-DD in the record's own timezone, so the edit prefill matches
 *  the list display (avoids a silent off-by-one for zones ahead of UTC). */
function toDateInput(iso?: string | null, tz?: string): string {
  return iso ? new Intl.DateTimeFormat("en-CA", { timeZone: tz || undefined, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso)) : "";
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leave?: LeaveRequest | null;
  /** When set, the dialog applies for this user only (self-service) — employee picker is hidden. */
  lockToUserId?: string;
}

/** A not-yet-eligible type says when it opens rather than reading as "0 left". */
const fmtDay = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso)) : "later";

export function LeaveDialog({ open, onOpenChange, leave, lockToUserId }: Props) {
  const isEditing = !!leave;
  const selfMode = !!lockToUserId && !isEditing;
  const { mutate: create, isPending: creating } = useCreateLeave();
  const { mutateAsync: update, isPending: updating } = useUpdateLeave();
  const { mutateAsync: setStatus, isPending: settingStatus } = useSetLeaveStatus();
  const isPending = creating || updating || settingStatus;

  // HR's hand on the status — leave.approve, and never on one's own request.
  const { user: me, hasPermission } = useAuth();
  const leaveUserId = leave ? (typeof leave.user === "object" ? leave.user._id : leave.user) : "";
  const canSetStatus = isEditing && hasPermission("leave", "approve") && leaveUserId !== me?._id;
  const [status, setStatusValue] = useState<LeaveStatus>("pending");
  const [statusNote, setStatusNote] = useState("");
  useEffect(() => { if (open && leave) { setStatusValue(leave.status); setStatusNote(""); } }, [open, leave]);
  const statusChanged = !!leave && status !== leave.status;
  // Certified Sick Leave's dates and type are its own — only its status moves.
  const detailsLocked = isEditing && leave?.type === CERTIFIED_SICK;

  const { register, handleSubmit, control, reset, setValue, watch, formState: { errors } } = useForm<LeaveFormValues>({
    resolver: zodResolver(leaveFormSchema),
    defaultValues: { user: "", type: "annual", startDate: "", endDate: "", halfDay: false, timeZone: "Asia/Dubai", reason: "" },
  });

  // Default the time zone from the picked person's work schedule. Fetched by id
  // rather than looked up in the picker's page, which holds one page of results.
  //
  // Only when creating: an existing request stores the time zone it was filed
  // in, and its dates are rendered against that. Re-applying the person's
  // current schedule on open would silently rewrite it — and shift the dates
  // the user sees — for a request nobody edited.
  const selectedUserId = watch("user");
  const startDate = watch("startDate");
  const type = watch("type");
  const timeZone = watch("timeZone");
  // Certified Sick Leave is for today only — the dates are set and held.
  const certified = !isEditing && type === CERTIFIED_SICK;
  useEffect(() => {
    if (!certified) return;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "Asia/Dubai" }).format(new Date());
    setValue("startDate", today);
    setValue("endDate", today);
  }, [certified, timeZone, setValue]);

  // What this person may actually request. Only types a policy grants them are
  // offered, and the remaining balance is shown so the limit is visible before
  // the form is filled in rather than after it is rejected. Comp-off is earned
  // rather than granted, so it is always available.
  const { data: leaveOptions, isLoading: optionsLoading } = useLeaveOptions(
    lockToUserId ?? selectedUserId ?? "",
    startDate ? startDate.slice(0, 7) : undefined
  );
  // Comp-off is never policy-driven (see leaveOptionsFor), so any policy-based
  // entry for it is dropped defensively here too — the real balance below is
  // the only source of truth for that row.
  const allowed = (leaveOptions?.options ?? []).filter((o) => o.type !== "comp_off");
  const nothingAvailable = !!leaveOptions && allowed.length === 0;

  // The real, earned comp-off balance for whoever this request is actually
  // for — not a policy figure, which comp-off never has. Self and
  // create-for-another use different endpoints (the latter needs
  // leave.approve), so only one of the two queries below is ever enabled.
  const { user: currentUser } = useAuth();
  const targetUserId = lockToUserId ?? selectedUserId ?? "";
  const targetIsSelf = !!targetUserId && targetUserId === currentUser?._id;
  const { data: myCompOff } = useMyCompOffBalance(targetIsSelf);
  const { data: otherCompOff } = useCompOffBalanceFor(targetUserId, !!targetUserId && !targetIsSelf);
  const compOffBalance = targetIsSelf ? myCompOff?.balance : otherCompOff?.balance;

  // Comp-off: which day worked it pays back — asked for and required (2026-11-28). The days on offer
  // are the person's approved ones with something left; editing, this request's own days are offered too.
  const compOff = type === "comp_off" && !detailsLocked;
  const { data: freeDays, isLoading: daysLoading } = useCompOffDays(targetUserId, targetIsSelf, compOff);
  const ownDays = useMemo(
    () => (leave?.compOffCredits ?? []).filter((c): c is { _id: string; date: string; amount: number } => typeof c === "object" && !!c?.date)
      .map((c) => ({ id: c._id, date: c.date, amount: c.amount, remaining: c.amount, reason: "" })),
    [leave],
  );
  const dayOptions = useMemo(() => {
    const byId = new Map([...ownDays, ...(freeDays ?? [])].map((d) => [d.id, d]));
    return Array.from(byId.values()).sort((a, b) => +new Date(a.date) - +new Date(b.date));
  }, [ownDays, freeDays]);
  const [workedDays, setWorkedDays] = useState<string[]>([]);
  useEffect(() => { if (open) setWorkedDays(ownDays.map((d) => d.id)); }, [open, ownDays]);
  const pickedTotal = dayOptions.filter((d) => workedDays.includes(d.id)).reduce((a, d) => a + d.remaining, 0);
  const needsWorkedDay = compOff && workedDays.length === 0;
  const { data: selectedUser } = useUser(isEditing ? "" : selectedUserId || "");
  useEffect(() => {
    if (isEditing) return;
    const ws = selectedUser?.workSchedule;
    if (ws && typeof ws === "object" && ws.timeZone) setValue("timeZone", ws.timeZone);
  }, [isEditing, selectedUser, setValue]);

  useEffect(() => {
    if (!open) return;
    if (leave) {
      reset({
        user: leave.user && typeof leave.user === "object" ? leave.user._id : leave.user,
        type: leave.type,
        startDate: toDateInput(leave.startDate, leave.timeZone),
        endDate: toDateInput(leave.endDate, leave.timeZone),
        halfDay: leave.halfDay,
        timeZone: leave.timeZone,
        reason: leave.reason ?? "",
      });
    } else {
      const today = new Date().toISOString().slice(0, 10);
      reset({ user: lockToUserId ?? "", type: "annual", startDate: today, endDate: today, halfDay: false, timeZone: "Asia/Dubai", reason: "" });
    }
  }, [open, leave, reset, lockToUserId]);

  const onSubmit = (data: LeaveFormValues) => {
    if (data.type === "comp_off" && !detailsLocked && workedDays.length === 0) return;
    const payload: Record<string, unknown> = {
      ...(data.type === "comp_off" && !detailsLocked ? { compOffCredits: workedDays } : {}),
      type: data.type,
      startDate: data.startDate,
      endDate: data.endDate,
      halfDay: data.halfDay,
      timeZone: data.timeZone,
      reason: data.reason || undefined,
    };
    if (isEditing) {
      (async () => {
        try {
          if (!detailsLocked) await update({ id: leave._id, data: payload });
          if (statusChanged) await setStatus({ id: leave._id, status, note: statusNote.trim() });
          onOpenChange(false);
        } catch { /* the hooks toast the reason */ }
      })();
    } else {
      create({ ...payload, user: lockToUserId ?? data.user }, { onSuccess: () => onOpenChange(false) });
    }
  };

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent desktopClassName="max-w-lg">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{isEditing ? "Edit Leave Request" : "New Leave Request"}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-2 gap-4 px-4 sm:px-0">
          {!selfMode && (
            <div className="col-span-2 space-y-1.5">
              <Label>Employee *</Label>
              <Controller
                name="user"
                control={control}
                render={({ field }) => (
                  <UserSelect
                    value={field.value}
                    onChange={field.onChange}
                    disabled={isEditing}
                    selectedLabel={leave && typeof leave.user === "object" ? leave.user.name : undefined}
                    placeholder="Select employee"
                  />
                )}
              />
              {errors.user && <p className="text-xs text-destructive">{errors.user.message}</p>}
            </div>
          )}

          <div className="space-y-1.5">
            <Label>Leave Type</Label>
            <Controller
              name="type"
              control={control}
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange} disabled={detailsLocked}>
                  <SelectTrigger>
                    <SelectValue placeholder={optionsLoading ? "Loading…" : "Select leave type"} />
                  </SelectTrigger>
                  <SelectContent>
                    {allowed.map((o) => (
                      <SelectItem key={o.type} value={o.type} disabled={!o.eligible || (!o.unlimited && o.remaining <= 0)}>
                        {o.label}
                        {!o.eligible
                          ? ` · from ${fmtDay(o.eligibleOn)}`
                          : o.unlimited
                            ? " · no limit"
                            : ` · ${o.remaining}/${o.days} left ${o.period === "month" ? "this month" : "this year"}`}
                        {o.paid ? "" : " · unpaid"}
                      </SelectItem>
                    ))}
                    {/* Earned by working extra rather than granted by a policy — its
                        balance comes from the comp-off ledger, not leaveOptions. */}
                    <SelectItem value="comp_off" disabled={compOffBalance !== undefined && compOffBalance <= 0}>
                      {LEAVE_TYPE_LABELS.comp_off}
                      {compOffBalance !== undefined ? ` · ${compOffBalance} available` : ""}
                    </SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
            {nothingAvailable && (
              <p className="text-[11px] text-amber-600">
                No leave policies cover {leaveOptions?.scheduleName ? `the ${leaveOptions.scheduleName} schedule` : "this employee"} yet.
                Only comp-off can be requested until one is added under Leave → Balances.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Time Region</Label>
            <Controller
              name="timeZone"
              control={control}
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange} disabled={detailsLocked}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {TIME_ZONES.map((tz) => <SelectItem key={tz} value={tz}>{tz}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="startDate">Start Date *</Label>
            <Input id="startDate" type="date" readOnly={certified || detailsLocked} className={certified || detailsLocked ? "bg-muted/40" : undefined} {...register("startDate")} />
            {errors.startDate && <p className="text-xs text-destructive">{errors.startDate.message}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="endDate">End Date *</Label>
            <Input id="endDate" type="date" readOnly={certified || detailsLocked} className={certified || detailsLocked ? "bg-muted/40" : undefined} {...register("endDate")} />
            {errors.endDate && <p className="text-xs text-destructive">{errors.endDate.message}</p>}
          </div>

          <div className="col-span-2 flex items-center justify-between rounded-lg border border-border p-3">
            <div>
              <Label htmlFor="halfDay">Half day</Label>
              <p className="text-xs text-muted-foreground">Counts as 0.5 day of leave</p>
            </div>
            <Controller
              name="halfDay"
              control={control}
              render={({ field }) => <Switch id="halfDay" checked={field.value} onCheckedChange={field.onChange} disabled={detailsLocked} />}
            />
          </div>

          {compOff && (
            <div className="col-span-2 space-y-1.5">
              <Label>Which day did you work? *</Label>
              {daysLoading ? (
                <p className="text-xs text-muted-foreground">Loading worked days…</p>
              ) : dayOptions.length === 0 ? (
                <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                  No approved comp-off day to take this against. Ask for one under Leave → Comp-off (the day you worked), or HR can add it.
                </p>
              ) : (
                <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
                  {dayOptions.map((d) => {
                    const on = workedDays.includes(d.id);
                    return (
                      <label key={d.id} className={`flex cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm ${on ? "bg-primary/10" : "hover:bg-muted/50"}`}>
                        <span className="flex items-center gap-2">
                          <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={on}
                            onChange={() => setWorkedDays((cur) => (on ? cur.filter((x) => x !== d.id) : [...cur, d.id]))} />
                          {fmtWorkedDay(d.date)}
                        </span>
                        <span className="text-xs text-muted-foreground">{d.remaining} day{d.remaining === 1 ? "" : "s"}{d.remaining !== d.amount ? ` left of ${d.amount}` : ""}</span>
                      </label>
                    );
                  })}
                </div>
              )}
              <p className={`text-[11px] ${needsWorkedDay ? "text-destructive" : "text-muted-foreground"}`}>
                {needsWorkedDay
                  ? "Pick the day you worked that this leave is for."
                  : `Picked ${pickedTotal} day${pickedTotal === 1 ? "" : "s"} — pick enough to cover the leave, and no more.`}
              </p>
            </div>
          )}

          {certified && (
            <div className="col-span-2 flex gap-2.5 rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 text-xs leading-relaxed text-sky-800 dark:text-sky-300">
              <Stethoscope className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                <strong>Certified Sick Leave</strong> is for today, with no limit on how often. Upload a <strong>medical certificate within 9 hours</strong> of
                applying (open the request under Leave). With the certificate it goes for approval — <strong>approved is paid leave</strong>, rejected
                is unpaid. Without it, the day becomes <strong>unpaid leave</strong> automatically.
              </p>
            </div>
          )}

          {allowed?.length === 0 && (
            <p className="col-span-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
              The assigned work schedule grants no leave types, so nothing can be requested. Add an allowance
              to that schedule first.
            </p>
          )}

          <div className="col-span-2 space-y-1.5">
            <Label htmlFor="reason">Reason</Label>
            <Textarea id="reason" placeholder="Optional reason" rows={2} readOnly={detailsLocked} {...register("reason")} />
          </div>

          {detailsLocked && (
            <p className="col-span-2 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
              Certified Sick Leave keeps the day and type it was applied with — only its status can be changed here.
            </p>
          )}

          {canSetStatus && leave && (
            <div className="col-span-2 space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-3">
                <Label>Status</Label>
                <Select value={status} onValueChange={(v) => setStatusValue(v as LeaveStatus)}>
                  <SelectTrigger className="h-9 w-[160px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(["pending", "approved", "rejected", "cancelled"] as LeaveStatus[]).map((s) => (
                      <SelectItem key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {statusChanged && (
                <>
                  <Textarea rows={2} maxLength={500} value={statusNote} onChange={(e) => setStatusNote(e.target.value)}
                    placeholder={`Why it is moving from ${leave.status} to ${status} — the employee sees this`} />
                  <p className="text-[11px] text-muted-foreground">
                    {status === "approved" && leave.type === CERTIFIED_SICK && !leave.certificate
                      ? "There is no medical certificate on this request, so it can't be approved as Certified Sick Leave."
                      : status === "rejected" && leave.type === CERTIFIED_SICK
                        ? "Refusing Certified Sick Leave makes the day unpaid leave."
                        : "The employee is told in the app. A payslip already generated for the month needs recalculating."}
                  </p>
                </>
              )}
              {!!leave.statusHistory?.length && (
                <ul className="space-y-1 border-t border-border pt-2 text-[11px] text-muted-foreground">
                  {leave.statusHistory.map((h, i) => (
                    <li key={i}>
                      <span className="font-medium text-foreground">{h.from} → {h.to}</span>
                      {" · "}{typeof h.by === "object" && h.by ? h.by.name : "HR"}{" · "}
                      {new Date(h.at).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}
                      {h.note ? ` — ${h.note}` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <ResponsiveDialogFooter className="col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isPending || needsWorkedDay || (statusChanged && statusNote.trim().length < 3)}>
              {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {isEditing ? "Save Changes" : "Create Request"}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
