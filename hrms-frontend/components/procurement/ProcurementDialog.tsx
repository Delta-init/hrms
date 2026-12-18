"use client";
import { useEffect, useRef, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { FileText, Loader2, Upload, X, Minus, Plus } from "lucide-react";
import {
  ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader,
  ResponsiveDialogTitle, ResponsiveDialogFooter,
} from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { procurementFormSchema, type ProcurementFormValues } from "@/lib/validations/procurementSchema";
import { useCreateProcurement, useUpdateProcurement, useUploadProcurementReport } from "@/hooks/useProcurements";
import { useDepartmentsSimple } from "@/hooks/useDepartments";
import { useAuth } from "@/hooks/useAuth";
import {
  PROCUREMENT_KIND_LABELS, PROCUREMENT_STATUS_LABELS,
  type Procurement, type ProcurementKind, type ProcurementStatus,
} from "@/types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  procurement?: Procurement | null;
}

const NONE = "__none__";
const EMPTY: ProcurementFormValues = {
  kind: "existing", item: "", category: "", quantity: 1, estimatedCost: undefined, vendor: "",
  department: "", neededBy: "", justification: "", status: "requested", notes: "",
};

const idOf = (v: Procurement["department"]) => (v && typeof v === "object" ? v._id : (v ?? "")) || "";
const toDateInput = (d?: string | null) => (d ? new Date(d).toISOString().slice(0, 10) : "");

export function ProcurementDialog({ open, onOpenChange, procurement }: Props) {
  const isEditing = !!procurement;
  // Raised by someone who approves procurement (HR, Business Administration), a request still waits for HR —
  // another member's approval, never their own (2026-12-18, reversing 2026-12-08's "skips HR").
  const { hasPermission } = useAuth();
  const approvesOwnKind = !isEditing && hasPermission("procurement", "approve");
  const { mutate: create, isPending: creating } = useCreateProcurement();
  const { mutate: update, isPending: updating } = useUpdateProcurement();
  const { mutateAsync: uploadReport, isPending: uploading } = useUploadProcurementReport();
  const { data: departments = [] } = useDepartmentsSimple({ enabled: open });
  const isPending = creating || updating || uploading;

  const { register, handleSubmit, control, reset, watch, setValue, formState: { errors } } = useForm<ProcurementFormValues>({
    resolver: zodResolver(procurementFormSchema),
    defaultValues: EMPTY,
  });

  // A quote, spec sheet or photo backing the request up. Held here and sent
  // once the record itself has an id — on create that means after saving; on
  // an edit the id already exists, so it goes up straight away.
  const [reportFile, setReportFile] = useState<File | null>(null);
  const reportInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setReportFile(null);
    reset(
      procurement
        ? {
            kind: procurement.kind,
            item: procurement.item,
            category: procurement.category ?? "",
            quantity: procurement.quantity ?? 1,
            estimatedCost: procurement.estimatedCost ?? undefined,
            vendor: procurement.vendor ?? "",
            department: idOf(procurement.department),
            neededBy: toDateInput(procurement.neededBy),
            justification: procurement.justification ?? "",
            // A bought record waiting for approval shows what it will become (2026-10-23).
            status: procurement.kind === "existing" && procurement.status === "requested" ? procurement.boughtStatus ?? "ordered" : procurement.status,
            notes: procurement.notes ?? "",
          }
        : EMPTY
    );
  }, [open, procurement, reset]);

  const kind = watch("kind");
  // A new request is decided by HR and finance, so its status is theirs to set,
  // not something typed into this form.
  const statusEditable = kind === "existing";

  const onSubmit = (data: ProcurementFormValues) => {
    const payload = {
      ...data,
      department: data.department || null,
      neededBy: data.neededBy || null,
      vendor: data.vendor || "",
    };
    if (isEditing) {
      update(
        { id: procurement._id, data: payload },
        {
          onSuccess: async () => {
            // A report that will not upload must not cost us the edit — it is
            // saved either way, and the hook has already said what went wrong.
            if (reportFile) await uploadReport({ id: procurement._id, file: reportFile }).catch(() => {});
            onOpenChange(false);
          },
        }
      );
    } else {
      create(payload, {
        onSuccess: async (record) => {
          if (reportFile) await uploadReport({ id: record._id, file: reportFile }).catch(() => {});
          onOpenChange(false);
        },
      });
    }
  };

  const field = "space-y-1.5";

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent desktopClassName="max-w-lg max-h-[90vh] overflow-y-auto">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{isEditing ? "Edit Procurement" : "New Procurement"}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-2 gap-4 px-4 sm:px-0">
          <div className={`${field} col-span-2`}>
            <Label>Kind *</Label>
            <Controller
              control={control}
              name="kind"
              render={({ field: f }) => (
                <Select value={f.value} onValueChange={f.onChange} disabled={isEditing}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(PROCUREMENT_KIND_LABELS) as ProcurementKind[]).map((k) => (
                      <SelectItem key={k} value={k}>{PROCUREMENT_KIND_LABELS[k]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            <p className="text-xs text-muted-foreground">
              {kind === "new"
                ? approvesOwnKind
                  ? "Another HR member has to approve it before it goes to finance — you can't approve your own. You will be emailed either way."
                  : "Goes to HR, then to finance. You will be emailed either way."
                : "A record of something already bought — saved as it is, with no approval, and nothing for finance."}
            </p>
          </div>

          <div className={`${field} col-span-2`}>
            <Label htmlFor="item">Item *</Label>
            <Input id="item" placeholder="e.g. Dell 24&quot; monitor" {...register("item")} />
            {errors.item && <p className="text-xs text-destructive">{errors.item.message}</p>}
          </div>

          <div className={field}>
            <Label htmlFor="category">Category</Label>
            <Input id="category" placeholder="e.g. furniture" {...register("category")} />
          </div>
          <div className={field}>
            <Label htmlFor="quantity">Quantity *</Label>
            {/* − and + for the usual small changes; the box still takes a typed number. */}
            <div className="flex items-center gap-1.5">
              <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0" aria-label="One fewer"
                disabled={(Number(watch("quantity")) || 1) <= 1}
                onClick={() => setValue("quantity", Math.max(1, (Number(watch("quantity")) || 1) - 1) as never, { shouldDirty: true, shouldValidate: true })}>
                <Minus className="h-4 w-4" />
              </Button>
              <Input id="quantity" type="number" min="1" inputMode="numeric" className="text-center tabular-nums" {...register("quantity")} />
              <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0" aria-label="One more"
                onClick={() => setValue("quantity", ((Number(watch("quantity")) || 0) + 1) as never, { shouldDirty: true, shouldValidate: true })}>
                <Plus className="h-4 w-4" />
              </Button>
            </div>
            {errors.quantity && <p className="text-xs text-destructive">{errors.quantity.message}</p>}
          </div>

          <div className={field}>
            <Label htmlFor="estimatedCost">Estimated cost (AED)</Label>
            <Input id="estimatedCost" type="number" min="0" step="0.01" placeholder="For the whole quantity" {...register("estimatedCost")} />
          </div>
          <div className={field}>
            <Label htmlFor="vendor">Suggested vendor</Label>
            <Input id="vendor" placeholder="Optional" {...register("vendor")} />
          </div>

          <div className={field}>
            <Label>Department</Label>
            <Controller
              control={control}
              name="department"
              render={({ field: f }) => (
                <Select value={f.value || NONE} onValueChange={(v) => f.onChange(v === NONE ? "" : v)}>
                  <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>None</SelectItem>
                    {departments.map((d) => <SelectItem key={d._id} value={d._id}>{d.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            />
          </div>
          <div className={field}>
            <Label htmlFor="neededBy">Needed by</Label>
            <Input id="neededBy" type="date" {...register("neededBy")} />
          </div>

          {statusEditable && (
          <div className={field}>
            <Label>Status</Label>
            <Controller
              control={control}
              name="status"
              render={({ field: f }) => (
                <Select value={f.value} onValueChange={f.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(["ordered", "received", "cancelled"] as ProcurementStatus[]).map((s) => (
                      <SelectItem key={s} value={s}>{PROCUREMENT_STATUS_LABELS[s]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </div>
          )}

          <div className={`${field} col-span-2`}>
            <Label htmlFor="justification">Why it is needed</Label>
            <Textarea id="justification" rows={2} placeholder="Optional" {...register("justification")} />
          </div>
          <div className={`${field} col-span-2`}>
            <Label htmlFor="notes">Notes</Label>
            <Textarea id="notes" rows={2} placeholder="Optional" {...register("notes")} />
          </div>

          {/* A quote, spec sheet or photo — the requester or their department
              head may attach one, same as editing the request itself. */}
          <div className={`${field} col-span-2`}>
            <Label>Supporting document</Label>
            <input
              ref={reportInput}
              type="file"
              className="hidden"
              accept=".pdf,image/*"
              onChange={(e) => { setReportFile(e.target.files?.[0] ?? null); e.target.value = ""; }}
            />
            {reportFile ? (
              <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{reportFile.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{Math.ceil(reportFile.size / 1024)} KB</span>
                <button type="button" onClick={() => setReportFile(null)} aria-label="Remove the file"
                  className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : procurement?.reportUrl ? (
              <div className="flex items-center gap-2">
                <a href={procurement.reportUrl} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm text-primary hover:bg-muted">
                  <FileText className="h-3.5 w-3.5" />{procurement.reportFileName || "Attached document"}
                </a>
                <Button type="button" variant="outline" size="sm" onClick={() => reportInput.current?.click()}>Replace</Button>
              </div>
            ) : (
              <Button type="button" variant="outline" className="w-full justify-start font-normal text-muted-foreground"
                onClick={() => reportInput.current?.click()}>
                <Upload className="h-4 w-4" />Attach a document
              </Button>
            )}
            <p className="text-[11px] text-muted-foreground">PDF or an image, up to 10 MB. Optional.</p>
          </div>

          <ResponsiveDialogFooter className="col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isPending}>
              {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {uploading ? "Attaching document…" : isEditing ? "Save Changes" : "Add Procurement"}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
