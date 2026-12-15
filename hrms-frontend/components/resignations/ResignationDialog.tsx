"use client";
import { useEffect, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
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
import { EmployeeSelect } from "@/components/pickers";
import { useEmployee } from "@/hooks/useEmployees";
import { resignationFormSchema, type ResignationFormValues } from "@/lib/validations/resignationSchema";
import { useCreateResignation, useUpdateResignation } from "@/hooks/useResignations";
import { RESIGNATION_TYPE_LABELS, type Resignation, type ResignationType } from "@/types";

interface LockedEmployee {
  _id: string;
  name: string;
  employeeCode?: string;
  noticePeriodDays?: number;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When provided, the employee is preselected and locked (used from the profile tab). */
  employee?: LockedEmployee | null;
  /** Editing this resignation instead of recording a new one (2026-12-09). */
  editing?: Resignation | null;
}

const todayStr = () => new Date().toISOString().slice(0, 10);
const addDays = (dateStr: string, days: number) => {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  d.setDate(d.getDate() + (Number(days) || 0));
  return d.toISOString().slice(0, 10);
};

export function ResignationDialog({ open, onOpenChange, employee: lockedProp, editing = null }: Props) {
  const { mutate: create, isPending: creating } = useCreateResignation();
  const { mutate: update, isPending: updating } = useUpdateResignation();
  const isPending = creating || updating;
  const [editNote, setEditNote] = useState("");
  const editEmp = editing && typeof editing.employee === "object" ? editing.employee : null;
  const locked: LockedEmployee | null | undefined = editing
    ? (editEmp ? { _id: editEmp._id, name: editEmp.name, employeeCode: editEmp.employeeCode, noticePeriodDays: editing.noticePeriodDays } : lockedProp)
    : lockedProp;
  const ymd = (d?: string | null) => (d ? new Date(d).toISOString().slice(0, 10) : "");
  const original = editing ? {
    resignationDate: ymd(editing.resignationDate), noticePeriodDays: editing.noticePeriodDays, noticeRequired: editing.noticeRequired,
  } : null;

  const defaults = (): ResignationFormValues => {
    if (editing) {
      return {
        employee: locked?._id ?? (typeof editing.employee === "string" ? editing.employee : ""),
        resignationType: editing.resignationType,
        resignationDate: ymd(editing.resignationDate),
        noticeRequired: editing.noticeRequired,
        noticePeriodDays: editing.noticePeriodDays,
        lastWorkingDay: ymd(editing.lastWorkingDay),
        reason: editing.reason ?? "",
      };
    }
    const notice = locked?.noticePeriodDays ?? 60;
    return {
      employee: locked?._id ?? "",
      resignationType: "resignation",
      resignationDate: todayStr(),
      noticeRequired: true,
      noticePeriodDays: notice,
      lastWorkingDay: addDays(todayStr(), notice),
      reason: "",
    };
  };

  const { register, handleSubmit, control, reset, watch, setValue, formState: { errors } } = useForm<ResignationFormValues>({
    resolver: zodResolver(resignationFormSchema),
    defaultValues: defaults(),
  });

  useEffect(() => {
    if (open) { reset(defaults()); setEditNote(""); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, locked?._id, editing?._id]);

  const resignationDate = watch("resignationDate");
  const noticePeriodDays = watch("noticePeriodDays");
  const noticeRequired = watch("noticeRequired");

  // Recompute last working day when notice settings change.
  // When editing, a stored last working day stays until one of these is actually changed.
  useEffect(() => {
    if (original && resignationDate === original.resignationDate && Number(noticePeriodDays) === Number(original.noticePeriodDays) && noticeRequired === original.noticeRequired) return;
    setValue("lastWorkingDay", noticeRequired ? addDays(resignationDate, Number(noticePeriodDays)) : resignationDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resignationDate, noticePeriodDays, noticeRequired, setValue]);

  // Prefill the notice period from the chosen employee. Fetched by id rather
  // than looked up in the picker's page, which only holds one page of results.
  const selectedEmployeeId = watch("employee");
  const { data: selectedEmployee } = useEmployee(selectedEmployeeId || undefined);
  useEffect(() => {
    if (editing) return;
    if (selectedEmployee?.noticePeriodDays != null) {
      setValue("noticePeriodDays", selectedEmployee.noticePeriodDays);
    }
  }, [selectedEmployee, setValue]);

  const onSubmit = (data: ResignationFormValues) => {
    if (editing) {
      const { employee: _e, ...fields } = data;
      void _e;
      update({ id: editing._id, data: { ...fields, reason: data.reason ?? "", editNote: editNote.trim() || undefined } }, { onSuccess: () => onOpenChange(false) });
      return;
    }
    create({ ...data, reason: data.reason || undefined }, { onSuccess: () => onOpenChange(false) });
  };
  const needsNote = editing?.status === "accepted" || editing?.status === "relieved";

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent desktopClassName="max-w-lg max-h-[92vh] overflow-y-auto">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{editing ? "Edit Resignation" : "Record Resignation"}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 px-4 sm:px-0">
          <div className="space-y-1.5">
            <Label>Employee *</Label>
            {locked ? (
              <div className="flex items-center rounded-md border border-input bg-muted/40 px-3 py-2 text-sm">
                {locked.name}{locked.employeeCode ? ` (${locked.employeeCode})` : ""}
              </div>
            ) : (
              <Controller name="employee" control={control} render={({ field }) => (
                <EmployeeSelect
                  value={field.value}
                  onChange={field.onChange}
                  placeholder="Select employee"
                />
              )} />
            )}
            {errors.employee && <p className="text-xs text-destructive">{errors.employee.message}</p>}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Resigning type *</Label>
              <Controller name="resignationType" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(RESIGNATION_TYPE_LABELS) as ResignationType[]).map((t) => (
                      <SelectItem key={t} value={t}>{RESIGNATION_TYPE_LABELS[t]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="resignationDate">Submitted on *</Label>
              <Input id="resignationDate" type="date" {...register("resignationDate")} />
              {errors.resignationDate && <p className="text-xs text-destructive">{errors.resignationDate.message}</p>}
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-border p-3">
            <div>
              <p className="text-sm font-medium">Notice period required</p>
              <p className="text-[11px] text-muted-foreground">Turn off for an immediate exit (last working day = submitted date).</p>
            </div>
            <Controller name="noticeRequired" control={control} render={({ field }) => (
              <Switch checked={field.value} onCheckedChange={field.onChange} />
            )} />
          </div>

          {noticeRequired && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="noticePeriodDays">Notice period (days) *</Label>
                <Input id="noticePeriodDays" type="number" min="0" {...register("noticePeriodDays")} />
                {errors.noticePeriodDays && <p className="text-xs text-destructive">{errors.noticePeriodDays.message}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lastWorkingDay">Last working day *</Label>
                <Input id="lastWorkingDay" type="date" {...register("lastWorkingDay")} />
                {errors.lastWorkingDay && <p className="text-xs text-destructive">{errors.lastWorkingDay.message}</p>}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="reason">Reason for leaving</Label>
            <Textarea id="reason" rows={2} placeholder="Optional" {...register("reason")} />
          </div>

          {editing && (
            <div className="space-y-1.5">
              <Label htmlFor="editNote">Why the change{needsNote ? " *" : ""}</Label>
              <Textarea id="editNote" rows={2} placeholder={needsNote ? "Needed once the resignation is accepted" : "Optional"} value={editNote} onChange={(e) => setEditNote(e.target.value)} />
              {needsNote && <p className="text-[11px] text-muted-foreground">Changing the last working day also changes when they are relieved.</p>}
            </div>
          )}

          <ResponsiveDialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isPending || (needsNote && editNote.trim().length < 3)}>{isPending && <Loader2 className="h-4 w-4 animate-spin" />}{editing ? "Save changes" : "Record"}</Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
