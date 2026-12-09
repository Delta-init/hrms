"use client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import api from "@/lib/axios";
import type { ApiResponse, Resignation, FinalSettlement, CrmHandoverStatus } from "@/types";

const KEY = ["resignations"] as const;
function errMsg(e: unknown, f: string) {
  return (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? f;
}

export const useResignations = (params?: Record<string, string>, options?: { enabled?: boolean }) =>
  useQuery({
    queryKey: [...KEY, params],
    queryFn: async () => {
      const res = await api.get<ApiResponse<Resignation[]>>("/resignations", { params });
      return { data: res.data.data ?? [], pagination: res.data.pagination };
    },
    enabled: options?.enabled ?? true,
  });

export const useCreateResignation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: Record<string, unknown>) => (await api.post<ApiResponse<Resignation>>("/resignations", data)).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast.success("Resignation recorded"); },
    onError: (e) => toast.error(errMsg(e, "Failed to record resignation")),
  });
};

/** Edit the details of a pending or accepted resignation (2026-12-09). */
export const useUpdateResignation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) => (await api.put<ApiResponse<Resignation>>(`/resignations/${id}`, data)).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); qc.invalidateQueries({ queryKey: ["employees"] }); toast.success("Resignation updated"); },
    onError: (e) => toast.error(errMsg(e, "Failed to update resignation")),
  });
};

export const useReviewResignation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) => (await api.patch<ApiResponse<Resignation>>(`/resignations/${id}/review`, data)).data.data!,
    onSuccess: (_d, v) => { qc.invalidateQueries({ queryKey: KEY }); qc.invalidateQueries({ queryKey: ["employees"] }); toast.success(`Resignation ${(v.data.status as string) === "accepted" ? "accepted" : "rejected"}`); },
    onError: (e) => toast.error(errMsg(e, "Failed to review resignation")),
  });
};

export const useWithdrawResignation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await api.patch<ApiResponse<Resignation>>(`/resignations/${id}/withdraw`, {})).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); qc.invalidateQueries({ queryKey: ["employees"] }); toast.success("Resignation withdrawn"); },
    onError: (e) => toast.error(errMsg(e, "Failed to withdraw")),
  });
};

export const useRelieveResignation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await api.patch<ApiResponse<Resignation>>(`/resignations/${id}/relieve`, {})).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); qc.invalidateQueries({ queryKey: ["employees"] }); toast.success("Employee relieved"); },
    onError: (e) => toast.error(errMsg(e, "Failed to relieve")),
  });
};

export const useDeleteResignation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { await api.delete(`/resignations/${id}`); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast.success("Resignation deleted"); },
    onError: (e) => toast.error(errMsg(e, "Failed to delete")),
  });
};

export const useSetExitDetails = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      (await api.patch<ApiResponse<Resignation>>(`/resignations/${id}/exit`, data)).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); qc.invalidateQueries({ queryKey: ["employees"] }); toast.success("Exit details saved"); },
    onError: (e) => toast.error(errMsg(e, "Failed to save exit details")),
  });
};

// ── Full & final settlement ──
export const usePreviewSettlement = () =>
  useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      (await api.post<ApiResponse<FinalSettlement>>(`/resignations/${id}/settlement/preview`, data)).data.data!,
    onError: (e) => toast.error(errMsg(e, "Failed to compute settlement")),
  });

export const useSaveSettlement = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      (await api.put<ApiResponse<FinalSettlement>>(`/resignations/${id}/settlement`, data)).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast.success("Settlement saved"); },
    onError: (e) => toast.error(errMsg(e, "Failed to save settlement")),
  });
};

/** Send a finalised settlement to accounts — finance's One-time payments (2026-12-09). */
export const useSendSettlementToAccounts = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await api.post<ApiResponse<FinalSettlement>>(`/resignations/${id}/settlement/send-to-accounts`, {})).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast.success("Sent to accounts"); },
    onError: (e) => toast.error(errMsg(e, "Failed to send to accounts")),
  });
};

export const useFinaliseSettlement = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await api.post<ApiResponse<FinalSettlement>>(`/resignations/${id}/settlement/settle`, {})).data.data!,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ["loans"] });
      qc.invalidateQueries({ queryKey: ["reimbursements"] });
      qc.invalidateQueries({ queryKey: ["payslips"] });
      toast.success("Settlement finalised");
    },
    onError: (e) => toast.error(errMsg(e, "Failed to finalise settlement")),
  });
};

// ── Exit clearance & interview ──────────────────────────────────────────────

/** Seed the default checklist. Idempotent — safe to call on an exit that already has one. */
export const useStartClearance = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await api.post<ApiResponse<Resignation>>(`/resignations/${id}/clearance/start`, {})).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast.success("Clearance checklist started"); },
    onError: (e) => toast.error(errMsg(e, "Failed to start clearance")),
  });
};

/** Replace the whole checklist — used when adding or removing lines. */
export const useSetClearance = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, items }: { id: string; items: Record<string, unknown>[] }) =>
      (await api.put<ApiResponse<Resignation>>(`/resignations/${id}/clearance`, { items })).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast.success("Checklist updated"); },
    onError: (e) => toast.error(errMsg(e, "Failed to update checklist")),
  });
};

export const useUpdateClearanceItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, itemId, data }: { id: string; itemId: string; data: Record<string, unknown> }) =>
      (await api.patch<ApiResponse<Resignation>>(`/resignations/${id}/clearance/${itemId}`, data)).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); },
    onError: (e) => toast.error(errMsg(e, "Failed to update clearance item")),
  });
};

export const useSaveExitInterview = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      (await api.put<ApiResponse<Resignation>>(`/resignations/${id}/exit-interview`, data)).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast.success("Exit interview saved"); },
    onError: (e) => toast.error(errMsg(e, "Failed to save exit interview")),
  });
};

// ── CRM handover before finalising (2026-11-19) ──
const HANDOVER = (id: string) => [...KEY, id, "crm-handover"] as const;

/** Each CRM: what the leaver holds there and whether it's clear for the settlement. Checked live. */
export const useCrmHandover = (id: string, enabled = true) =>
  useQuery({
    queryKey: HANDOVER(id),
    queryFn: async () => (await api.get<ApiResponse<CrmHandoverStatus>>(`/resignations/${id}/crm-handover`)).data.data!,
    enabled: !!id && enabled,
    staleTime: 0,
  });

export interface HandoverTarget { userId: string; count?: number | null }

/** Turn their login off in that CRM and move their open leads as chosen. */
export const useHandOverCrm = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, crm, targets }: { id: string; crm: string; targets: HandoverTarget[] }) =>
      (await api.post<ApiResponse<CrmHandoverStatus>>(`/resignations/${id}/crm-handover/${crm}`, { targets }, { timeout: 150_000 })).data.data!,
    onSuccess: (data, v) => { qc.setQueryData(HANDOVER(v.id), data); toast.success("Handed over"); },
    onError: (e) => toast.error(errMsg(e, "Couldn't hand over")),
  });
};

export const useMarkCrmOutside = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, crm, reason }: { id: string; crm: string; reason: string }) =>
      (await api.post<ApiResponse<CrmHandoverStatus>>(`/resignations/${id}/crm-handover/${crm}/outside`, { reason })).data.data!,
    onSuccess: (data, v) => { qc.setQueryData(HANDOVER(v.id), data); toast.success("Noted as handled outside HRMS"); },
    onError: (e) => toast.error(errMsg(e, "Couldn't save the note")),
  });
};

export const useClearCrmOutside = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, crm }: { id: string; crm: string }) =>
      (await api.delete<ApiResponse<CrmHandoverStatus>>(`/resignations/${id}/crm-handover/${crm}/outside`)).data.data!,
    onSuccess: (data, v) => { qc.setQueryData(HANDOVER(v.id), data); toast.success("Note removed"); },
    onError: (e) => toast.error(errMsg(e, "Couldn't remove the note")),
  });
};
