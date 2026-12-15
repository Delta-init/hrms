"use client";
import { useEffect, useRef, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { AlertTriangle, ArrowLeft, ArrowRight, FileText, Loader2, Upload, X } from "lucide-react";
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
import { InterviewQuestionsEditor } from "@/components/hiring/InterviewQuestionsEditor";
import { useCreateRequisition, useUpdateRequisition, useUploadJd, useReplaceable, useRequisition, useOtherOrgs } from "@/hooks/useHiring";
import { useDepartments, useMyDepartments } from "@/hooks/useDepartments";
import { useEmployee } from "@/hooks/useEmployees";
import { blankQuestion, isBlankQuestion, questionsReady } from "@/lib/interviewQuestions";
import { cn } from "@/lib/utils";
import {
  EMPLOYMENT_TYPE_LABELS, LOCATION_LABELS, REQUISITION_PRIORITY_LABELS, REQUISITION_TYPE_LABELS,
  type EmployeeLocation, type EmploymentType, type InterviewQuestion, type JobRequisition, type RequisitionPriority, type RequisitionType,
} from "@/types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Raised by a department head without the hiring permission: only their own
   * departments, only their own people to replace, and no salary on show.
   * The server enforces the same; this only keeps the form from offering what
   * it would refuse.
   */
  headMode?: boolean;
  /** Editing this one rather than raising a new one. */
  requisition?: JobRequisition | null;
}

interface FormValues {
  type: RequisitionType;
  replacing: string;
  title: string;
  department: string;
  designation: string;
  location: EmployeeLocation | "";
  employmentType: EmploymentType;
  headcount: number;
  salaryMin: string;
  salaryMax: string;
  currency: string;
  justification: string;
  targetStartDate: string;
  priority: RequisitionPriority;
  jdText: string;
}

const EMPTY: FormValues = {
  type: "replacement", replacing: "", title: "", department: "", designation: "",
  location: "", employmentType: "full_time", headcount: 1,
  salaryMin: "", salaryMax: "", currency: "AED", justification: "", targetStartDate: "", priority: "normal", jdText: "",
};

/**
 * Raising a request to fill a role, in two steps: the role, then the questions
 * its interviews will ask.
 *
 * The form says who will have to approve it before it is submitted, because the
 * answer depends on what is typed into it: new headcount always goes to
 * Finance, and a replacement does only when it costs more than the person
 * leaving. Discovering that after submitting would make the rule feel arbitrary.
 *
 * The questions come from whoever needs the role filled, because they know what
 * a good answer sounds like and the panel may not. At least one is needed.
 */
const idOf = (v: unknown) => (v && typeof v === "object" ? String((v as { _id: string })._id) : String(v ?? ""));

/** A saved requisition as the form holds it. */
function toForm(r: JobRequisition): FormValues {
  return {
    type: r.type, replacing: r.type === "replacement" ? idOf(r.replacing) : "", title: r.title,
    department: idOf(r.department), designation: r.designation ?? "", location: r.location ?? "",
    employmentType: r.employmentType ?? "full_time", headcount: r.headcount ?? 1,
    salaryMin: r.salaryMin != null ? String(r.salaryMin) : "", salaryMax: r.salaryMax != null ? String(r.salaryMax) : "",
    currency: r.currency ?? "AED", justification: r.justification ?? "",
    targetStartDate: r.targetStartDate ? r.targetStartDate.slice(0, 10) : "", priority: r.priority ?? "normal", jdText: r.jdText ?? "",
  };
}

export function RequisitionDialog({ open, onOpenChange, headMode = false, requisition = null }: Props) {
  const { mutate: create, isPending: creating } = useCreateRequisition();
  const { mutate: update, isPending: updating } = useUpdateRequisition();
  const isPending = creating || updating;
  const editing = !!requisition;
  const { mutateAsync: uploadJd, isPending: uploading } = useUploadJd();
  const { data: departmentData } = useDepartments(undefined, { enabled: !headMode });
  const { data: myDepartments = [] } = useMyDepartments();
  // Another organisation (2026-12-15): a team head may raise a new-headcount request for any department there.
  const { data: otherOrgs = [] } = useOtherOrgs(open && !requisition);
  const [targetOrg, setTargetOrg] = useState("");
  const target = otherOrgs.find((o) => o._id === targetOrg) ?? null;
  const departments = target ? target.departments : headMode ? myDepartments : departmentData?.data ?? [];
  const { data: team = [] } = useReplaceable(headMode && open);
  // A list row carries only how many questions there are; the full set is
  // fetched to edit them.
  const { data: full } = useRequisition(open && requisition ? requisition._id : undefined);

  const [step, setStep] = useState<1 | 2>(1);
  const [questions, setQuestions] = useState<InterviewQuestion[]>([blankQuestion()]);
  const [questionsTouched, setQuestionsTouched] = useState(false);
  const [showQuestionErrors, setShowQuestionErrors] = useState(false);

  const { register, handleSubmit, control, reset, watch, formState: { errors } } = useForm<FormValues>({
    defaultValues: EMPTY,
  });

  // The JD file rides along with the form but is sent separately: the upload
  // needs an id to attach to, which does not exist until the requisition is
  // saved. A typed JD has no such problem and travels with the rest of the form.
  const [jdFile, setJdFile] = useState<File | null>(null);
  const jdInput = useRef<HTMLInputElement>(null);

  const type = watch("type");
  const replacing = watch("replacing");
  const salaryMax = watch("salaryMax");

  // The outgoing salary is the number the budget rule compares against, so it
  // is fetched to show the comparison rather than describe it.
  // Not for a head: an employee's record (and salary) is behind employees.view.
  const { data: outgoing } = useEmployee(type === "replacement" && !headMode ? replacing : undefined);
  const outgoingSalary = outgoing?.salary ?? null;
  const proposed = Number(salaryMax) || null;

  // Mirrors requiresBudgetApproval() on the server, including failing closed
  // when the comparison cannot be made.
  const needsFinance =
    type === "new_headcount" || !proposed || !outgoingSalary || proposed > outgoingSalary;

  // A head of one department has nothing to choose; it is filled in for them.
  useEffect(() => {
    if (!open) return;
    reset(requisition ? toForm(requisition) : { ...EMPTY, department: headMode && myDepartments.length === 1 ? myDepartments[0]._id : "" });
    setTargetOrg("");
    setJdFile(null);
    setStep(1);
    setQuestions([blankQuestion()]);
    setQuestionsTouched(false);
    setShowQuestionErrors(false);
  }, [open, reset, headMode, myDepartments, requisition]);

  // The saved questions, once they arrive — unless they have already been
  // typed over in the meantime.
  useEffect(() => {
    if (!open || questionsTouched || !full?.interviewQuestions?.length) return;
    setQuestions(full.interviewQuestions.map((q) => ({ _id: q._id, question: q.question, expectedAnswer: q.expectedAnswer, maxMarks: q.maxMarks })));
  }, [open, full, questionsTouched]);

  const editQuestions = (next: InterviewQuestion[]) => { setQuestions(next); setQuestionsTouched(true); };

  const onSubmit = (data: FormValues) => {
    const save = (payload: Record<string, unknown>, done: (record: JobRequisition) => Promise<void>) =>
      requisition
        ? update({ id: requisition._id, data: payload as never }, { onSuccess: done })
        : create(payload as never, { onSuccess: done });
    save(
      {
        ...data,
        replacing: data.type === "replacement" ? data.replacing : null,
        department: data.department || null,
        ...(target ? { organization: target._id, type: "new_headcount", replacing: null } : {}),
        location: (data.location || undefined) as EmployeeLocation | undefined,
        salaryMin: data.salaryMin ? Number(data.salaryMin) : undefined,
        salaryMax: data.salaryMax ? Number(data.salaryMax) : undefined,
        headcount: Number(data.headcount) || 1,
        targetStartDate: data.targetStartDate || null,
        jdText: data.jdText || undefined,
        interviewQuestions: questions.filter((q) => !isBlankQuestion(q)).map((q) => ({
          ...q, question: q.question.trim(), expectedAnswer: q.expectedAnswer.trim(),
        })),
      },
      async (record) => {
        // A JD that will not upload must not cost us the requisition — it is
        // saved either way, and the hook has already said what went wrong.
        if (jdFile) await uploadJd({ id: record._id, file: jdFile }).catch(() => {});
        onOpenChange(false);
      }
    );
  };

  const questionsProblem = questionsReady(questions);
  const submitAll = () => {
    setShowQuestionErrors(true);
    if (questionsProblem) return;
    void handleSubmit(onSubmit, () => setStep(1))();
  };

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent desktopClassName="max-w-2xl">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{editing ? "Edit requisition" : "Raise a hiring requisition"}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>

        {/* Where they are, and that there is a second step coming. */}
        <ol className="flex items-center gap-2 px-4 text-xs sm:px-0">
          {([[1, "Role details"], [2, "Interview questions"]] as const).map(([n, label], i) => (
            <li key={n} className="flex items-center gap-2">
              {i > 0 && <span className="h-px w-6 bg-border" />}
              <span className={cn(
                "flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold",
                step === n ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              )}>{n}</span>
              <span className={cn(step === n ? "font-medium text-foreground" : "text-muted-foreground")}>{label}</span>
            </li>
          ))}
        </ol>

        <form
          onSubmit={(e) => { e.preventDefault(); if (step === 1) void handleSubmit(() => setStep(2))(); else submitAll(); }}
          className="space-y-4 px-4 sm:px-0"
        >
          {step === 2 ? (
            <InterviewQuestionsEditor value={questions} onChange={editQuestions} showErrors={showQuestionErrors} />
          ) : (<>
          {!editing && otherOrgs.length > 0 && (
            <div className="space-y-1.5">
              <Label>Organisation</Label>
              <Select value={targetOrg || "__home__"} onValueChange={(v) => {
                const next = v === "__home__" ? "" : v;
                setTargetOrg(next);
                reset({ ...watch(), department: next ? "" : headMode && myDepartments.length === 1 ? myDepartments[0]._id : "", type: next ? "new_headcount" : watch("type"), replacing: "" });
                if (next) setJdFile(null);
              }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__home__">My organisation</SelectItem>
                  {otherOrgs.map((o) => <SelectItem key={o._id} value={o._id}>{o.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {target && <p className="text-[11px] text-muted-foreground">Raised in {target.name}: their HR (and finance) approve it. You&apos;ll see it in your list and hear the decision. New headcount only.</p>}
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Why are you hiring? *</Label>
              <Controller name="type" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(REQUISITION_TYPE_LABELS) as RequisitionType[]).filter((t) => !target || t === "new_headcount").map((t) => (
                      <SelectItem key={t} value={t}>{REQUISITION_TYPE_LABELS[t]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>

            {type === "replacement" && (
              <div className="space-y-1.5">
                <Label>Replacing *</Label>
                <Controller name="replacing" control={control} rules={{ required: type === "replacement" }} render={({ field }) => (
                  headMode ? (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger><SelectValue placeholder={team.length ? "Who is leaving?" : "Nobody in your department"} /></SelectTrigger>
                      <SelectContent>
                        {team.map((e) => (
                          <SelectItem key={e._id} value={e._id}>
                            {e.name}{e.employeeCode ? ` · ${e.employeeCode}` : ""}{e.designation ? ` — ${e.designation}` : ""}
                            {e.status === "terminated" ? " — left" : e.status === "resigned" ? " — resigned" : e.status === "notice_period" ? " — on notice" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    // Leavers too, tagged: the person being replaced has often already gone (2026-11-20).
                    <EmployeeSelect value={field.value} onChange={field.onChange} placeholder="Who is leaving?" allowClear activeOnly={false} showStatus />
                  )
                )} />
                {errors.replacing && <p className="text-xs text-destructive">Say who is being replaced</p>}
                {outgoingSalary != null && (
                  <p className="text-[11px] text-muted-foreground">Currently paid {outgoingSalary}</p>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="title">Role title *</Label>
              <Input id="title" placeholder="e.g. Senior Accountant" {...register("title", { required: true })} />
              {errors.title && <p className="text-xs text-destructive">Give the role a title</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="designation">Designation</Label>
              <Input id="designation" {...register("designation")} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label>Department{headMode || target ? " *" : ""}</Label>
              <Controller name="department" control={control} rules={{ required: headMode || !!target }} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                  <SelectContent>
                    {departments.map((d) => <SelectItem key={d._id} value={d._id}>{d.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )} />
              {errors.department && <p className="text-xs text-destructive">Choose your department</p>}
            </div>
            <div className="space-y-1.5">
              <Label>Location</Label>
              <Controller name="location" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(LOCATION_LABELS) as EmployeeLocation[]).map((l) => (
                      <SelectItem key={l} value={l}>{LOCATION_LABELS[l]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
            <div className="space-y-1.5">
              <Label>Employment type</Label>
              <Controller name="employmentType" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(EMPLOYMENT_TYPE_LABELS) as EmploymentType[]).map((t) => (
                      <SelectItem key={t} value={t}>{EMPLOYMENT_TYPE_LABELS[t]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="headcount">Headcount</Label>
              <Input id="headcount" type="number" min={1} {...register("headcount")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="currency">Currency</Label>
              <Input id="currency" className="uppercase" {...register("currency")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="salaryMin">Budget from</Label>
              <Input id="salaryMin" type="number" min={0} {...register("salaryMin")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="salaryMax">Budget up to</Label>
              <Input id="salaryMax" type="number" min={0} {...register("salaryMax")} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="targetStartDate">Wanted by</Label>
              <Input id="targetStartDate" type="date" {...register("targetStartDate")} />
            </div>
            <div className="space-y-1.5">
              <Label>Priority</Label>
              <Controller name="priority" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(REQUISITION_PRIORITY_LABELS) as RequisitionPriority[]).map((x) => (
                      <SelectItem key={x} value={x}>{REQUISITION_PRIORITY_LABELS[x]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="justification">Justification</Label>
            <Textarea id="justification" rows={3} placeholder="Why is this role needed?" {...register("justification")} />
          </div>

          {/* Either way, or both — a written brief and an attached file are not
              alternatives to each other. */}
          <div className="space-y-1.5">
            <Label htmlFor="jdText">Job description</Label>
            <Textarea id="jdText" rows={3} placeholder="Paste or type the description…" {...register("jdText")} />

            <input
              ref={jdInput}
              type="file"
              className="hidden"
              accept=".pdf,image/*"
              onChange={(e) => { setJdFile(e.target.files?.[0] ?? null); e.target.value = ""; }}
            />
            {target ? (
              <p className="text-[11px] text-muted-foreground">A JD file can be attached by {target.name}&apos;s HR — type the description above.</p>
            ) : jdFile ? (
              <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{jdFile.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{Math.ceil(jdFile.size / 1024)} KB</span>
                <button
                  type="button"
                  onClick={() => setJdFile(null)}
                  aria-label="Remove the JD file"
                  className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <Button type="button" variant="outline" size="sm" className="font-normal text-muted-foreground"
                onClick={() => jdInput.current?.click()}>
                <Upload className="h-3.5 w-3.5" />Attach a JD file
              </Button>
            )}
            {!target && <p className="text-[11px] text-muted-foreground">PDF or an image, up to 10 MB. Optional — either or both.</p>}
          </div>

          {/* Said before submitting, not discovered afterwards. */}
          <div className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${needsFinance ? "bg-amber-500/10 text-amber-700 dark:text-amber-400" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"}`}>
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {headMode && type === "replacement" ? (
                <>It goes to <strong>Accounts</strong> first if the budget is above what the person leaving is paid, then to <strong>HR</strong>.</>
              ) : needsFinance ? (
                <>
                  This goes to <strong>Accounts first</strong>, then HR.{" "}
                  {type === "new_headcount"
                    ? "New headcount is not in an existing budget."
                    : !proposed || !outgoingSalary
                      ? "Without both the budget and the outgoing salary it cannot be shown to cost no more, so it is treated as an increase."
                      : `${proposed} is above the ${outgoingSalary} currently paid.`}
                </>
              ) : (
                <>This goes <strong>straight to HR</strong> — a like-for-like replacement is already budgeted.</>
              )}
            </span>
          </div>
          </>)}

          {step === 2 && showQuestionErrors && questionsProblem && (
            <p className="text-xs text-destructive">{questionsProblem}</p>
          )}

          <ResponsiveDialogFooter>
            {step === 1 ? (
              <>
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
                <Button type="submit">Next: interview questions<ArrowRight className="h-4 w-4" /></Button>
              </>
            ) : (
              <>
                <Button type="button" variant="outline" onClick={() => setStep(1)} disabled={isPending || uploading}>
                  <ArrowLeft className="h-4 w-4" />Back
                </Button>
                <Button type="submit" disabled={isPending || uploading}>
                  {(isPending || uploading) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {uploading ? "Attaching JD…" : editing ? "Save changes" : "Raise requisition"}
                </Button>
              </>
            )}
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
