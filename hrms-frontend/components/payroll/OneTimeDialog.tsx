"use client";
import { useEffect } from "react";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmployeeSelect } from "@/components/pickers";
import { oneTimeFormSchema, type OneTimeFormValues } from "@/lib/validations/oneTimeSchema";
import { useCreateOneTime, useUpdateOneTime } from "@/hooks/useOneTimeAdjustments";
import { ONE_TIME_KIND_LABELS, type OneTimeAdjustment, type OneTimeKind } from "@/types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  adjustment?: OneTimeAdjustment | null;
  defaultMonth?: string;
}

const idOf = (v: unknown) => (v && typeof v === "object" ? (v as { _id: string })._id : (v as string) || "");
const thisMonth = () => new Date().toISOString().slice(0, 7);

export function OneTimeDialog({ open, onOpenChange, adjustment, defaultMonth }: Props) {
  const isEditing = !!adjustment;
  const { mutate: create, isPending: creating } = useCreateOneTime();
  const { mutate: update, isPending: updating } = useUpdateOneTime();
  const isPending = creating || updating;

  const { register, handleSubmit, control, reset, watch, formState: { errors } } = useForm<OneTimeFormValues>({
    resolver: zodResolver(oneTimeFormSchema),
    defaultValues: { employee: "", kind: "payment", label: "", amount: 0, month: defaultMonth || thisMonth(), notes: "", payVia: "payslip", finalSettlement: false },
  });

  useEffect(() => {
    if (!open) return;
    if (adjustment) {
      reset({ employee: idOf(adjustment.employee), kind: adjustment.kind, label: adjustment.label, amount: adjustment.amount, month: adjustment.month, notes: adjustment.notes ?? "", payVia: adjustment.payVia ?? "payslip", finalSettlement: !!adjustment.finalSettlement });
    } else {
      reset({ employee: "", kind: "payment", label: "", amount: 0, month: defaultMonth || thisMonth(), notes: "", payVia: "payslip", finalSettlement: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, adjustment, defaultMonth]);

  const kind = watch("kind");
  const payVia = watch("payVia");
  // How it's paid is chosen once: a payslip line and a finance payout are
  // different records, so an existing one keeps its path.
  const viaLocked = isEditing;

  const onSubmit = (data: OneTimeFormValues) => {
    const viaFinance = data.kind === "payment" && data.payVia === "finance";
    const payload = { ...data, notes: data.notes || undefined, payVia: data.kind === "payment" ? data.payVia : "payslip", finalSettlement: viaFinance && !!data.finalSettlement };
    if (isEditing) update({ id: adjustment._id, data: payload }, { onSuccess: () => onOpenChange(false) });
    else create(payload, { onSuccess: () => onOpenChange(false) });
  };

  const lockName = typeof adjustment?.employee === "object" ? adjustment?.employee?.name : "";

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent desktopClassName="max-w-lg max-h-[92vh] overflow-y-auto">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{isEditing ? "Edit One-time Adjustment" : "New One-time Adjustment"}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 px-4 sm:px-0">
          <div className="space-y-1.5">
            <Label>Employee *</Label>
            {isEditing ? (
              <div className="flex items-center rounded-md border border-input bg-muted/40 px-3 py-2 text-sm">{lockName}</div>
            ) : (
              <Controller name="employee" control={control} render={({ field }) => (
                <EmployeeSelect value={field.value} onChange={field.onChange} />
              )} />
            )}
            {errors.employee && <p className="text-xs text-destructive">{errors.employee.message}</p>}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Type *</Label>
              <Controller name="kind" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(ONE_TIME_KIND_LABELS) as OneTimeKind[]).map((k) => <SelectItem key={k} value={k}>{ONE_TIME_KIND_LABELS[k]}</SelectItem>)}
                  </SelectContent>
                </Select>
              )} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="month">{kind === "payment" && payVia === "finance" ? "For month *" : "Payout month *"}</Label>
              <Input id="month" type="month" {...register("month")} />
              {errors.month && <p className="text-xs text-destructive">{errors.month.message}</p>}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="label">Label *</Label>
              <Input id="label" placeholder="e.g. Diwali bonus / Late fine" {...register("label")} />
              {errors.label && <p className="text-xs text-destructive">{errors.label.message}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="amount">Amount *</Label>
              <Input id="amount" type="number" min="0" step="0.01" {...register("amount")} />
              {errors.amount && <p className="text-xs text-destructive">{errors.amount.message}</p>}
            </div>
          </div>

          {kind === "payment" && (
            <div className="space-y-1.5">
              <Label>How is it paid? *</Label>
              <Controller name="payVia" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange} disabled={viaLocked}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="payslip">With salary — on that month&rsquo;s payslip</SelectItem>
                    <SelectItem value="finance">Send to finance to pay directly</SelectItem>
                  </SelectContent>
                </Select>
              )} />
              <p className="text-[11px] text-muted-foreground">
                {payVia === "finance"
                  ? "Finance pays it from the finance app and marks it Paid. It never goes on a payslip, so it can't be paid twice."
                  : "Added to the payslip for the payout month and paid with salary."}
              </p>
            </div>
          )}

          {kind === "payment" && payVia === "finance" && (
            <Controller name="finalSettlement" control={control} render={({ field }) => (
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-muted/40">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={!!field.value} onChange={(e) => field.onChange(e.target.checked)} />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">Final settlement</span>
                  <span className="block text-[11px] text-muted-foreground">
                    This settles everything with them, last days&rsquo; salary included. They&rsquo;re left out of payroll from this month on, so they aren&rsquo;t paid twice.
                  </span>
                </span>
              </label>
            )} />
          )}

          <div className="space-y-1.5">
            <Label htmlFor="notes">Notes</Label>
            <Textarea id="notes" rows={2} placeholder="Optional" {...register("notes")} />
          </div>

          <ResponsiveDialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isPending}>{isPending && <Loader2 className="h-4 w-4 animate-spin" />}{isEditing ? "Save Changes" : "Add"}</Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
