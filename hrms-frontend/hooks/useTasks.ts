"use client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import api from "@/lib/axios";
import type { ApiResponse, MyTaskSummary, Task, TaskAssignable, TaskCategory, TaskEnds, TaskRepeat, TaskSeries, TaskSummary } from "@/types";

/* Tasks HR hands out (2026-11-25). Your own need no permission; everyone else's need `tasks`. */

const KEY = ["tasks"] as const;
const errMsg = (e: unknown, f: string) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? f;
const invalidate = (qc: ReturnType<typeof useQueryClient>) => {
  qc.invalidateQueries({ queryKey: KEY });
  // A decision here changes the Approvals counts too.
  qc.invalidateQueries({ queryKey: ["approvals"] });
};

export const useTasks = (params: Record<string, string>, enabled = true) =>
  useQuery({
    queryKey: [...KEY, "list", params],
    queryFn: async () => {
      const res = await api.get<ApiResponse<Task[]>>("/tasks", { params });
      return { data: res.data.data ?? [], pagination: res.data.pagination };
    },
    enabled,
  });

export const useTask = (id?: string | null) =>
  useQuery({
    queryKey: [...KEY, "one", id],
    queryFn: async () => (await api.get<ApiResponse<Task>>(`/tasks/${id}`)).data.data!,
    enabled: !!id,
  });

export const useTaskSummary = (enabled = true) =>
  useQuery({
    queryKey: [...KEY, "summary"],
    queryFn: async () => (await api.get<ApiResponse<TaskSummary>>("/tasks/summary")).data.data!,
    enabled,
  });

/** The caller's own counts — sidebar badge and dashboard card. */
export const useMyTaskSummary = (enabled = true) =>
  useQuery({
    queryKey: [...KEY, "mine-summary"],
    queryFn: async () => (await api.get<ApiResponse<MyTaskSummary>>("/tasks/mine/summary")).data.data!,
    enabled,
    staleTime: 60_000,
  });

export const useTaskCategories = (enabled = true) =>
  useQuery({
    queryKey: [...KEY, "categories"],
    queryFn: async () => (await api.get<ApiResponse<TaskCategory[]>>("/tasks/categories")).data.data ?? [],
    enabled,
    staleTime: 5 * 60_000,
  });

export const useCreateTaskCategory = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => (await api.post<ApiResponse<TaskCategory>>("/tasks/categories", { name })).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: [...KEY, "categories"] }); toast.success("Category added"); },
    onError: (e) => toast.error(errMsg(e, "Couldn't add the category")),
  });
};

export interface TaskInput {
  title: string; details?: string; category?: string | null; priority: string;
  employees: string[]; departments: string[]; dueAt: string; steps: string[];
  needsApproval: boolean; proofRequired: boolean;
  /** Repeating (Part 2); absent or kind "once" for a one-off task. */
  repeat?: { kind: "once" | TaskRepeat["kind"]; weekdays?: number[]; everyDays?: number | null; ends: TaskEnds };
}

export const useCreateTask = () => {
  const qc = useQueryClient();
  return useMutation({
    // With files: the task as JSON in `data`, HR's attachments under `files` (2026-11-26).
    mutationFn: async ({ files, ...data }: TaskInput & { files?: File[] }) => {
      if (!files?.length) return (await api.post<ApiResponse<{ created: number; email?: TaskEmailOutcome }>>("/tasks", data)).data;
      const form = new FormData();
      form.append("data", JSON.stringify(data));
      for (const f of files) form.append("files", f);
      return (await api.post<ApiResponse<{ created: number; email?: TaskEmailOutcome }>>("/tasks", form, { timeout: 120_000, headers: { "Content-Type": "multipart/form-data" } })).data;
    },
    onSuccess: (r) => {
      invalidate(qc);
      toast.success(r.message ?? "Task assigned");
      emailToast(r.data?.email);
    },
    onError: (e) => toast.error(errMsg(e, "Couldn't assign the task")),
  });
};

/**
 * What became of the task's email, said out loud (2026-12-18): before, it went in the background after "Task
 * assigned", so when it never arrived nobody knew why. Silent only when everyone was emailed.
 */
export interface TaskEmailOutcome { finished: boolean; sent: number; noAddress: string[]; failed: Array<{ name: string; reason: string }> }
function emailToast(e?: TaskEmailOutcome) {
  if (!e) return;
  const names = (xs: string[]) => (xs.length > 3 ? `${xs.slice(0, 3).join(", ")} and ${xs.length - 3} more` : xs.join(", "));
  if (e.failed.length) {
    toast.error(`The task email didn't go to ${names(e.failed.map((f) => f.name))}`, { description: e.failed[0].reason, duration: 15_000 });
  }
  if (e.noAddress.length) {
    toast.warning(`Not emailed: ${names(e.noAddress)} — no email on their login or employee record`, { duration: 12_000 });
  }
  if (!e.finished) toast.info("The task email is still sending — check its history in a minute");
  else if (e.sent && !e.failed.length && !e.noAddress.length) toast.success(`Task emailed to ${e.sent === 1 ? "them" : `${e.sent} addresses`}`);
}

export const useUpdateTask = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<TaskInput> }) => (await api.put<ApiResponse<Task>>(`/tasks/${id}`, data)).data.data!,
    onSuccess: () => { invalidate(qc); toast.success("Task updated"); },
    onError: (e) => toast.error(errMsg(e, "Couldn't update the task")),
  });
};

export const useCancelTask = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, note }: { id: string; note?: string }) => (await api.patch<ApiResponse<Task>>(`/tasks/${id}/cancel`, { note })).data.data!,
    onSuccess: () => { invalidate(qc); toast.success("Task cancelled"); },
    onError: (e) => toast.error(errMsg(e, "Couldn't cancel the task")),
  });
};

/** Who a department head can give tasks to (2026-12-17). */
export const useTaskAssignable = (enabled = true) =>
  useQuery({
    queryKey: [...KEY, "assignable"],
    queryFn: async () => (await api.get<ApiResponse<TaskAssignable>>("/tasks/assignable")).data.data ?? { departments: [], employees: [] },
    enabled,
    staleTime: 5 * 60_000,
  });

/** "Working on it": start the task and its clock (2026-12-17). */
export const useStartTask = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await api.post<ApiResponse<Task>>(`/tasks/${id}/start`)).data.data!,
    onSuccess: (t) => { qc.setQueryData([...KEY, "one", t._id], t); invalidate(qc); toast.success("Started — the clock is running"); },
    onError: (e) => toast.error(errMsg(e, "Couldn't start the task")),
  });
};

/** Why an overdue task is late (2026-12-17) — whoever gave it is told. */
export const useExplainLate = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) =>
      (await api.post<ApiResponse<Task>>(`/tasks/${id}/late-reason`, { reason })).data.data!,
    onSuccess: (t) => { qc.setQueryData([...KEY, "one", t._id], t); invalidate(qc); toast.success("Reason saved"); },
    onError: (e) => toast.error(errMsg(e, "Couldn't save the reason")),
  });
};

/** Tick or untick a step. Quiet on success — the tick itself is the feedback. */
export const useToggleTaskStep = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, stepId, done }: { id: string; stepId: string; done: boolean }) =>
      (await api.patch<ApiResponse<Task>>(`/tasks/${id}/steps/${stepId}`, { done })).data.data!,
    onSuccess: (t) => { qc.setQueryData([...KEY, "one", t._id], t); qc.invalidateQueries({ queryKey: [...KEY, "list"] }); qc.invalidateQueries({ queryKey: [...KEY, "mine-summary"] }); },
    onError: (e) => toast.error(errMsg(e, "Couldn't update the step")),
  });
};

export const useSubmitTask = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, note, lateReason, files }: { id: string; note?: string; lateReason?: string; files?: File[] }) => {
      const form = new FormData();
      if (note) form.append("note", note);
      if (lateReason) form.append("lateReason", lateReason);
      for (const f of files ?? []) form.append("files", f);
      // Said outright: the shared client labels every request JSON, and axios then turns FormData into JSON and the
      // files are lost — which is why proof never arrived (fixed 2026-11-26).
      return (await api.post<ApiResponse<Task>>(`/tasks/${id}/submit`, form, { timeout: 120_000, headers: { "Content-Type": "multipart/form-data" } })).data;
    },
    onSuccess: (r) => { invalidate(qc); toast.success(r.message ?? "Sent to HR for approval"); },
    onError: (e) => toast.error(errMsg(e, "Couldn't mark it done")),
  });
};

export const useReviewTask = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, decision, note }: { id: string; decision: "approve" | "send_back"; note?: string }) =>
      (await api.patch<ApiResponse<Task>>(`/tasks/${id}/review`, { decision, note })).data,
    onSuccess: (r) => { invalidate(qc); toast.success(r.message ?? "Done"); },
    onError: (e) => toast.error(errMsg(e, "Couldn't save the decision")),
  });
};

// ── Repeating tasks (Part 2) ─────────────────────────────────────────────────

export const useTaskSeriesList = (enabled = true) =>
  useQuery({
    queryKey: [...KEY, "series"],
    queryFn: async () => (await api.get<ApiResponse<TaskSeries[]>>("/tasks/series")).data.data ?? [],
    enabled,
  });

export interface SeriesInput {
  title?: string; details?: string; category?: string | null; priority?: string; steps?: string[];
  needsApproval?: boolean; proofRequired?: boolean; dueTime?: string;
  repeat?: { kind: TaskRepeat["kind"]; weekdays?: number[]; everyDays?: number | null; ends: TaskEnds };
}

export const useUpdateTaskSeries = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: SeriesInput }) => (await api.put<ApiResponse<TaskSeries>>(`/tasks/series/${id}`, data)).data.data!,
    onSuccess: () => { invalidate(qc); toast.success("Repeating task updated"); },
    onError: (e) => toast.error(errMsg(e, "Couldn't update it")),
  });
};

export const useSetTaskSeriesState = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, state }: { id: string; state: TaskSeries["state"] }) => (await api.patch<ApiResponse<TaskSeries>>(`/tasks/series/${id}/state`, { state })).data,
    onSuccess: (r) => { invalidate(qc); toast.success(r.message ?? "Saved"); },
    onError: (e) => toast.error(errMsg(e, "Couldn't change it")),
  });
};
