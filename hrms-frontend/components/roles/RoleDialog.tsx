"use client";
import { useEffect, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Copy, Loader2 } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import api from "@/lib/axios";
import { toast } from "@/lib/toast";
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
} from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PermissionMatrix } from "./PermissionMatrix";
import {
  createRoleSchema, updateRoleSchema,
  type CreateRoleFormValues, type UpdateRoleFormValues,
} from "@/lib/validations/roleSchema";
import { useCreateRole, useUpdateRole, useRolesSimple } from "@/hooks/useRoles";
import type { ApiResponse, Role, PermissionsMap } from "@/types";
import { HRMS_MODULES, isSharedRole } from "@/types";

const defaultPermissions: PermissionsMap = Object.fromEntries(
  HRMS_MODULES.map((mod) => [
    mod,
    { view: false, create: false, edit: false, delete: false, approve: false, export: false },
  ])
) as PermissionsMap;

interface RoleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  role?: Role | null;
  /** Look only — a shared role seen from inside an organisation by someone who can't change it. */
  readOnly?: boolean;
  /** Create a new role filled from this one ("Make a copy for this organisation"). */
  copyOf?: Role | null;
  /** The organisation name for the copy's suggested name. */
  orgName?: string;
}

export function RoleDialog({ open, onOpenChange, role, readOnly = false, copyOf = null, orgName = "" }: RoleDialogProps) {
  const isEditing = !!role;
  const sharedEdit = isEditing && !readOnly && isSharedRole(role!);
  const { mutate: createRole, isPending: creating } = useCreateRole();
  const { mutate: updateRole, isPending: updating } = useUpdateRole();
  const isPending = creating || updating;

  const {
    register,
    handleSubmit,
    control,
    reset,
    setValue,
    formState: { errors },
  } = useForm<CreateRoleFormValues>({
    resolver: zodResolver(isEditing ? updateRoleSchema : createRoleSchema) as never,
    defaultValues: {
      roleName: "",
      description: "",
      permissions: defaultPermissions,
    },
  });

  useEffect(() => {
    if (open) {
      if (role) {
        reset({
          roleName: role.roleName,
          description: role.description ?? "",
          permissions: { ...defaultPermissions, ...role.permissions },
        });
      } else if (copyOf) {
        reset({
          roleName: `${copyOf.roleName}${orgName ? ` (${orgName})` : " (copy)"}`,
          description: copyOf.description ?? "",
          permissions: { ...defaultPermissions, ...copyOf.permissions },
        });
      } else {
        reset({ roleName: "", description: "", permissions: defaultPermissions });
      }
    }
  }, [open, role, copyOf, orgName, reset]);

  // Copy permissions from another role (2026-12-14): fills the ticks only — nothing is saved until Create / Save.
  const { data: allRoles = [] } = useRolesSimple();
  const [copyFrom, setCopyFrom] = useState("");
  const [copying, setCopying] = useState(false);
  useEffect(() => { if (open) setCopyFrom(""); }, [open]);
  const copyable = allRoles.filter((r) => r._id !== role?._id && !(r.isSystemRole && r.roleName === "Super Admin"));
  const copyPermissions = async (id: string) => {
    setCopyFrom(id);
    setCopying(true);
    try {
      const res = await api.get<ApiResponse<Role>>(`/roles/${id}`);
      const from = res.data.data;
      if (!from) throw new Error();
      setValue("permissions", { ...defaultPermissions, ...from.permissions } as never, { shouldDirty: true });
      toast.success(`Permissions copied from ${from.roleName} — change what you need, then ${isEditing ? "save" : "create"}`);
    } catch {
      toast.error("Couldn't copy that role's permissions");
      setCopyFrom("");
    } finally {
      setCopying(false);
    }
  };

  const onSubmit = (data: CreateRoleFormValues) => {
    if (isEditing) {
      updateRole(
        { id: role._id, data: data as UpdateRoleFormValues },
        { onSuccess: () => onOpenChange(false) }
      );
    } else {
      createRole(data, { onSuccess: () => onOpenChange(false) });
    }
  };

  const lockName = isEditing && role?.isSystemRole && role.roleName === "Super Admin";

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent desktopClassName="max-w-4xl max-h-[90vh] overflow-y-auto">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{readOnly ? role?.roleName : isEditing ? "Edit Role" : copyOf ? `Copy of ${copyOf.roleName}` : "Create New Role"}</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>
            {readOnly ? "A shared role used by every organisation. Only a Super Admin can change it — make a copy to have your own version."
              : copyOf ? `A new role for ${orgName || "this organisation"} only, starting with ${copyOf.roleName}'s permissions. People stay on ${copyOf.roleName} until you move them on the Users page.`
              : "Configure role name and set granular permissions for each module."}
          </ResponsiveDialogDescription>
          {sharedEdit && (
            <p className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              Shared role: changes apply to <b>every organisation</b> that uses it, not just the one selected.
            </p>
          )}
        </ResponsiveDialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6 px-4 sm:px-0">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="roleName">Role Name *</Label>
              <Input
                id="roleName"
                placeholder="e.g. HR Manager"
                {...register("roleName")}
                disabled={lockName || readOnly}
              />
              {errors.roleName && (
                <p className="text-xs text-destructive">{errors.roleName.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="description">Description</Label>
              <Input
                id="description"
                placeholder="Brief description of this role"
                {...register("description")}
                disabled={readOnly}
              />
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h4 className="text-sm font-semibold">Permissions Matrix</h4>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Configure access for each module. Use the &quot;All&quot; column to toggle all permissions for a row.
                </p>
              </div>
              {!lockName && !readOnly && copyable.length > 0 && (
                <div className="flex items-center gap-2">
                  {copying ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : <Copy className="h-4 w-4 text-muted-foreground" />}
                  <Select value={copyFrom} onValueChange={(v) => void copyPermissions(v)} disabled={copying}>
                    <SelectTrigger className="h-9 w-[220px]"><SelectValue placeholder="Copy permissions from…" /></SelectTrigger>
                    <SelectContent>{copyable.map((r) => <SelectItem key={r._id} value={r._id}>{r.roleName}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
            </div>
            <Controller
              name="permissions"
              control={control}
              render={({ field }) => (
                <PermissionMatrix
                  value={(field.value as PermissionsMap) ?? defaultPermissions}
                  onChange={field.onChange}
                  disabled={lockName || readOnly}
                />
              )}
            />
          </div>

          <ResponsiveDialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {readOnly ? "Close" : "Cancel"}
            </Button>
            {!readOnly && (
              <Button type="submit" disabled={isPending}>
                {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                {isEditing ? (sharedEdit ? "Save for every organisation" : "Save Changes") : "Create Role"}
              </Button>
            )}
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
