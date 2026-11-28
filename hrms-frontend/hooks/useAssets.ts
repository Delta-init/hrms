"use client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import api from "@/lib/axios";
import type { ApiResponse, Asset } from "@/types";

const KEY = ["assets"] as const;
function errMsg(e: unknown, f: string) {
  return (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? f;
}
const invalidate = (qc: ReturnType<typeof useQueryClient>) => qc.invalidateQueries({ queryKey: KEY });

export const useAssets = (params?: Record<string, string>) =>
  useQuery({
    queryKey: [...KEY, params],
    queryFn: async () => {
      const res = await api.get<ApiResponse<Asset[]>>("/assets", { params });
      return { data: res.data.data ?? [], pagination: res.data.pagination };
    },
  });

/**
 * The category and branch values the register actually uses.
 *
 * Both are open text, so a hard-coded filter list goes stale the moment
 * somebody adds a kind of thing nobody had bought before.
 */
export const useAssetFacets = (enabled = true) =>
  useQuery({
    queryKey: [...KEY, "facets"],
    queryFn: async () =>
      (await api.get<ApiResponse<{
        categories: { value: string; count: number }[];
        branches: { value: string; count: number }[];
        /** Departments that hold something. */
        departments?: { value: string; label: string; count: number }[];
        /** People who hold something now — the "Assigned to" filter. */
        people?: { value: string; label: string; sub?: string; count: number }[];
      }>>("/assets/facets")).data.data!,
    enabled,
  });

/**
 * People or departments an asset can be issued to.
 *
 * Its own endpoint under Assets, not the employee directory: whoever issues assets may hold Assets without
 * Employees (the Business Administrator does), and then the directory answers nothing.
 */
export const useAssetHolders = (kind: "person" | "department", search: string, enabled = true) =>
  useQuery({
    queryKey: [...KEY, "holders", kind, search],
    queryFn: async () =>
      (await api.get<ApiResponse<{ _id: string; name: string; sub: string }[]>>("/assets/holders", {
        params: { kind, limit: "25", ...(search ? { search } : {}) },
      })).data.data ?? [],
    enabled,
    placeholderData: (prev) => prev,
  });

/** Self-service — assets currently assigned to the caller. */
export const useMyAssets = () =>
  useQuery({
    queryKey: [...KEY, "mine"],
    queryFn: async () => (await api.get<ApiResponse<Asset[]>>("/assets/mine")).data.data ?? [],
  });

export const useAsset = (id?: string) =>
  useQuery({
    queryKey: [...KEY, id],
    queryFn: async () => (await api.get<ApiResponse<Asset>>(`/assets/${id}`)).data.data!,
    enabled: !!id,
  });

export const useCreateAsset = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: Record<string, unknown>) => (await api.post<ApiResponse<Asset>>("/assets", data)).data.data!,
    onSuccess: () => { invalidate(qc); toast.success("Asset added"); },
    onError: (e) => toast.error(errMsg(e, "Failed to add asset")),
  });
};

export const useUpdateAsset = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) => (await api.put<ApiResponse<Asset>>(`/assets/${id}`, data)).data.data!,
    onSuccess: () => { invalidate(qc); toast.success("Asset updated"); },
    onError: (e) => toast.error(errMsg(e, "Failed to update asset")),
  });
};

export const useDeleteAsset = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => { await api.delete(`/assets/${id}`); },
    onSuccess: () => { invalidate(qc); toast.success("Asset removed"); },
    onError: (e) => toast.error(errMsg(e, "Failed to remove asset")),
  });
};

export const useIssueAsset = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) => (await api.patch<ApiResponse<Asset>>(`/assets/${id}/issue`, data)).data.data!,
    onSuccess: () => { invalidate(qc); toast.success("Asset issued"); },
    onError: (e) => toast.error(errMsg(e, "Failed to issue asset")),
  });
};

/** Several available assets to one person or department — all or nothing. */
export const useBulkIssueAssets = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { ids: string[]; employee?: string; department?: string; notes?: string }) =>
      (await api.post<ApiResponse<{ issued: number }>>("/assets/bulk-issue", data)).data.data!,
    onSuccess: (d) => { invalidate(qc); toast.success(`${d.issued} asset${d.issued === 1 ? "" : "s"} issued`); },
    onError: (e) => toast.error(errMsg(e, "Failed to issue assets")),
  });
};

export const useReturnAsset = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) => (await api.patch<ApiResponse<Asset>>(`/assets/${id}/return`, data)).data.data!,
    onSuccess: () => { invalidate(qc); toast.success("Asset returned"); },
    onError: (e) => toast.error(errMsg(e, "Failed to return asset")),
  });
};

export const useMarkAssetAvailable = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await api.patch<ApiResponse<Asset>>(`/assets/${id}/available`, {})).data.data!,
    onSuccess: () => { invalidate(qc); toast.success("Asset marked available"); },
    onError: (e) => toast.error(errMsg(e, "Failed to update asset")),
  });
};

export const useRetireAsset = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await api.patch<ApiResponse<Asset>>(`/assets/${id}/retire`, {})).data.data!,
    onSuccess: () => { invalidate(qc); toast.success("Asset retired"); },
    onError: (e) => toast.error(errMsg(e, "Failed to retire asset")),
  });
};
