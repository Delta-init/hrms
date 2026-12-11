"use client";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/axios";
import type { ActivityLogRow, ApiResponse, EmailLogRow, ViewAsLogRow } from "@/types";

/* The Logs page (2026-12-10): needs logs:view. */

const list = <T,>(path: string, params: Record<string, string>) => async () => {
  const res = await api.get<ApiResponse<T[]>>(path, { params });
  return { data: res.data.data ?? [], pagination: res.data.pagination };
};

export const useEmailLog = (params: Record<string, string>) =>
  useQuery({ queryKey: ["logs", "emails", params], queryFn: list<EmailLogRow>("/logs/emails", params), placeholderData: (p) => p });
export const useEmailLogEntry = (id: string | null) =>
  useQuery({ queryKey: ["logs", "email", id], enabled: !!id, queryFn: async () => (await api.get<ApiResponse<EmailLogRow>>(`/logs/emails/${id}`)).data.data! });
export const useActivityLog = (params: Record<string, string>) =>
  useQuery({ queryKey: ["logs", "activity", params], queryFn: list<ActivityLogRow>("/logs/activity", params), placeholderData: (p) => p });
export const useActivityAreas = () =>
  useQuery({ queryKey: ["logs", "areas"], queryFn: async () => (await api.get<ApiResponse<string[]>>("/logs/activity/areas")).data.data ?? [] });
export const useViewAsLog = (params: Record<string, string>) =>
  useQuery({ queryKey: ["logs", "view-as", params], queryFn: list<ViewAsLogRow>("/logs/view-as", params), placeholderData: (p) => p });
