"use client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import api from "@/lib/axios";
import type { ApiResponse, Department, DepartmentSimple, DepartmentReport } from "@/types";

const KEY = ["departments"] as const;
function errMsg(e: unknown, f: string) {
  return (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? f;
}

export const useDepartments = (params?: Record<string, string>, options?: { enabled?: boolean }) =>
  useQuery({
    queryKey: [...KEY, params],
    queryFn: async () => {
      const res = await api.get<ApiResponse<Department[]>>("/departments", { params });
      return { data: res.data.data ?? [], pagination: res.data.pagination };
    },
    enabled: options?.enabled ?? true,
  });

export const useDepartmentsSimple = (options?: { enabled?: boolean }) =>
  useQuery({
    queryKey: [...KEY, "simple"],
    queryFn: async () => {
      const res = await api.get<ApiResponse<DepartmentSimple[]>>("/departments/all");
      return res.data.data ?? [];
    },
    staleTime: 5 * 60 * 1000,
    enabled: options?.enabled ?? true,
  });

/**
 * The department(s) this login heads. Empty for almost everybody.
 *
 * Asked for unconditionally, like the approvals summary beside it — the
 * server answers with an empty array rather than refusing, so this is what
 * lets the sidebar decide whether to show a head their own department without
 * needing the `departments` permission to ask the question in the first place.
 */
/** People from other organisations whose role can switch to this one — for the head/member pickers (2026-12-15). */
export const useOtherOrgPeople = (enabled = true) =>
  useQuery({
    queryKey: [...KEY, "other-org-people"],
    queryFn: async () =>
      (await api.get<ApiResponse<Array<{ _id: string; name: string; email: string; orgName: string }>>>("/departments/other-org-people")).data.data ?? [],
    enabled,
    // Not everyone who sees a people picker may read it; a refusal just means no extra names.
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

export const useMyDepartments = () =>
  useQuery({
    queryKey: [...KEY, "mine"],
    queryFn: async () => (await api.get<ApiResponse<DepartmentSimple[]>>("/departments/mine")).data.data ?? [],
    staleTime: 5 * 60 * 1000,
  });

export const useDepartmentReport = (id: string, month: string) =>
  useQuery({
    queryKey: [...KEY, "report", id, month],
    queryFn: async () => (await api.get<ApiResponse<DepartmentReport>>(`/departments/${id}/report`, { params: { month } })).data.data!,
    enabled: !!id && !!month,
  });

export const useCreateDepartment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: Record<string, unknown>) => (await api.post<ApiResponse<Department>>("/departments", data)).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast.success("Department created"); },
    onError: (e) => toast.error(errMsg(e, "Failed to create department")),
  });
};

export const useUpdateDepartment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) => (await api.put<ApiResponse<Department>>(`/departments/${id}`, data)).data.data!,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); toast.success("Department updated"); },
    onError: (e) => toast.error(errMsg(e, "Failed to update department")),
  });
};

/** Who deleting this department would leave without one — former employees included. */
export const useDepartmentEmployees = (id?: string) =>
  useQuery({
    queryKey: [...KEY, "employees", id ?? ""],
    queryFn: async () =>
      (await api.get<ApiResponse<Array<{ _id: string; name: string; employeeCode?: string; status?: string }>>>(`/departments/${id}/employees`)).data.data ?? [],
    enabled: !!id,
  });

export const useDeleteDepartment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await api.delete<ApiResponse<null>>(`/departments/${id}`)).data.message,
    // Its employees lose their department too, so their lists are stale as well.
    onSuccess: (msg) => { qc.invalidateQueries({ queryKey: KEY }); qc.invalidateQueries({ queryKey: ["employees"] }); toast.success(msg ?? "Department deleted"); },
    onError: (e) => toast.error(errMsg(e, "Failed to delete department")),
  });
};
