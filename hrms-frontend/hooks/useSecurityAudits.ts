"use client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import api from "@/lib/axios";
import type { ApiResponse, AuditCheckResult, SecurityAuditCompare, SecurityAuditRound, SecurityAuditRow } from "@/types";

/* Monthly security audits (2026-12-12). */

const KEY = ["security-audits"] as const;
const errMsg = (e: unknown, f: string) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? f;
const get = async <T,>(url: string) => (await api.get<ApiResponse<T>>(url)).data.data as T;

export const useAuditRounds = () => useQuery({ queryKey: [...KEY, "rounds"], queryFn: () => get<SecurityAuditRound[]>("/security-audits/rounds") });
export const useAuditRound = (id: string | null) =>
  useQuery({ queryKey: [...KEY, "round", id], enabled: !!id, queryFn: () => get<{ round: SecurityAuditRound; audits: SecurityAuditRow[] }>(`/security-audits/rounds/${id}`) });
export interface AuditMachine { assetTag: string; assetName: string; kind: "pc" | "laptop"; office: string; department: string; holderName: string; inRepair: boolean }
export const useAuditMachines = (enabled = true) =>
  useQuery({ queryKey: [...KEY, "machines"], enabled, queryFn: () => get<{ machines: AuditMachine[]; pcs: number; laptops: number; inRepair: number }>("/security-audits/machines") });
export const useAuditPeople = (enabled: boolean) =>
  useQuery({ queryKey: [...KEY, "people"], enabled, queryFn: () => get<Array<{ _id: string; name: string; email: string }>>("/security-audits/people") });
export const useOpenAuditIssues = () => useQuery({ queryKey: [...KEY, "issues"], queryFn: () => get<SecurityAuditRow[]>("/security-audits/issues") });
export const useAssetSecurityAudits = (assetId: string) =>
  useQuery({ queryKey: [...KEY, "asset", assetId], queryFn: () => get<SecurityAuditRow[]>(`/security-audits/asset/${assetId}`) });

function useAct<V>(fn: (v: V) => Promise<unknown>, ok: string, failed: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { toast.success(ok); qc.invalidateQueries({ queryKey: KEY }); },
    onError: (e) => toast.error(errMsg(e, failed)),
  });
}
export interface PlanInput { startDate: string; minutesPerMachine: number; perDay: number; slots: string[]; holidays: string[]; auditors: string[] }
export const usePlanRound = () =>
  useAct((v: PlanInput) => api.post<ApiResponse<{ round: SecurityAuditRound }>>("/security-audits/rounds", v).then((r) => r.data.data!), "Month planned", "Couldn't plan the month");
export const useDeleteRound = () => useAct((id: string) => api.delete(`/security-audits/rounds/${id}`), "Plan deleted", "Couldn't delete the plan");
export const useRecordAudit = () =>
  useAct((v: { id: string; checks: Array<{ key: string; result: AuditCheckResult; note?: string }>; notes?: string }) =>
    api.patch(`/security-audits/audits/${v.id}/record`, { checks: v.checks, notes: v.notes }), "Audit saved", "Couldn't save the audit");
export const useMissAudit = () => useAct((v: { id: string; why: string }) => api.patch(`/security-audits/audits/${v.id}/miss`, { why: v.why }), "Rebooked into the next free slot", "Couldn't rebook");
export const useMoveAudit = () =>
  useAct((v: { id: string; date: string; time: string; why?: string }) => api.patch(`/security-audits/audits/${v.id}/move`, v), "Moved", "Couldn't move it");
export const useFixIssue = () =>
  useAct((v: { id: string; key: string; note: string }) => api.patch(`/security-audits/audits/${v.id}/issues/${v.key}/fix`, { note: v.note }), "Marked fixed", "Couldn't mark it fixed");

/* Documents and the month comparison (2026-12-12). */
export const useAuditCompare = (roundId: string | null) =>
  useQuery({ queryKey: [...KEY, "compare", roundId], enabled: !!roundId, queryFn: () => get<SecurityAuditCompare>(`/security-audits/rounds/${roundId}/compare`) });
const base = (kind: "audit" | "round", id: string) => `/security-audits/${kind === "audit" ? "audits" : "rounds"}/${id}/files`;
export const useAttachAuditFiles = () =>
  useAct((v: { kind: "audit" | "round"; id: string; files: File[] }) => {
    const form = new FormData();
    v.files.forEach((f) => form.append("files", f));
    return api.post(base(v.kind, v.id), form, { headers: { "Content-Type": "multipart/form-data" } });
  }, "Attached", "Couldn't attach the file");
export const useRemoveAuditFile = () =>
  useAct((v: { kind: "audit" | "round"; id: string; key: string }) => api.delete(base(v.kind, v.id), { params: { key: v.key } }), "File removed", "Couldn't remove the file");
