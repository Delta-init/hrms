"use client";
import { useEffect, useMemo, useRef } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, X, UserRound, User as UserIcon } from "lucide-react";
import {
  ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader,
  ResponsiveDialogTitle, ResponsiveDialogFooter,
} from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { departmentFormSchema, type DepartmentFormValues } from "@/lib/validations/departmentSchema";
import { useCreateDepartment, useOtherOrgPeople, useUpdateDepartment } from "@/hooks/useDepartments";
import { useEmployees } from "@/hooks/useEmployees";
import { useUsers } from "@/hooks/useUsers";
import { PersonPicker, type PickerPerson, type BlockedReason } from "@/components/departments/PersonPicker";
import type { Department, DepartmentMember, Employee, PersonKind } from "@/types";

const NONE = "__none__";
const keyOf = (kind: PersonKind, id: string) => `${kind}:${id}`;
const parseKey = (k: string) => {
  const [kind, ref] = k.split(":");
  return { kind: kind as PersonKind, ref };
};

/**
 * The id a roster entry points at, tolerating a target that no longer exists.
 *
 * A populated reference whose record has been deleted arrives as `null`, and
 * `typeof null === "object"` — so reading `._id` off it threw and took the whole
 * dialog down rather than just skipping the one dead entry.
 */
const refId = (m: DepartmentMember): string => {
  const r = m.ref;
  if (!r) return "";
  return typeof r === "object" ? r._id : String(r);
};

type Person = PickerPerson;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  department?: Department | null;
}

export function DepartmentDialog({ open, onOpenChange, department }: Props) {
  const isEditing = !!department;
  // Current staff only. Somebody who has left cannot lead a department, and
  // offering them made the list longer in exactly the way that hides the person
  // being looked for — sixty leavers among a hundred names.
  const { data: empData } = useEmployees({ limit: "200", staff: "current" });
  // 100, because that is what the server will give: asking for 200 and being
  // handed 100 silently dropped three of the hundred and three logins, and the
  // picker had no way to know it was showing an incomplete list.
  const { data: usersData } = useUsers({ limit: "100" });
  // Managers in other organisations who can switch to this one may head or join it too (2026-12-15).
  const { data: otherOrgPeople } = useOtherOrgPeople(open);
  const { mutate: create, isPending: creating } = useCreateDepartment();
  const { mutate: update, isPending: updating } = useUpdateDepartment();
  const isPending = creating || updating;

  // Combined people list (employees + users) for leader/member pickers, each
  // carrying the department they already belong to so the pickers can show it.
  const people = useMemo<Person[]>(() => {
    const employees = empData?.data ?? [];
    const deptOf = (d: Employee["department"]) =>
      d && typeof d === "object" ? { deptId: d._id, deptName: d.name } : { deptId: null, deptName: null };

    // A login account maps to the same human as their linked employee record,
    // so it inherits that employee's department for the "already assigned" check.
    const empByUserId = new Map(
      employees
        .filter((e) => e.user)
        .map((e) => [typeof e.user === "object" ? e.user!._id : String(e.user), e])
    );

    const emps = employees.map((e) => ({
      key: keyOf("Employee", e._id), kind: "Employee" as const, id: e._id,
      label: e.name, sub: e.employeeCode, ...deptOf(e.department),
    }));
    const usrs = (usersData?.data ?? []).map((u) => ({
      key: keyOf("User", u._id), kind: "User" as const, id: u._id,
      label: u.name, sub: u.email, ...deptOf(empByUserId.get(u._id)?.department),
    }));
    const others = (otherOrgPeople ?? []).map((u) => ({
      key: keyOf("User", u._id), kind: "User" as const, id: u._id,
      label: u.name, sub: `${u.email}${u.orgName ? ` · ${u.orgName}` : ""}`, deptId: null, deptName: null,
    }));
    return [...emps, ...usrs, ...others];
  }, [empData, usersData, otherOrgPeople]);
  const byKey = useMemo(() => Object.fromEntries(people.map((p) => [p.key, p])), [people]);

  /**
   * Everybody the department itself names, whether or not the pickers can list them.
   *
   * The pickers only offer current staff and the first hundred logins, so a
   * leaver on the roster, or a login outside that hundred, was in the form's
   * value but not in `byKey` — and the chip was skipped for want of a name. It
   * stayed on the department invisibly and could not be removed. The department
   * arrives with every roster entry already named, so the chip is drawn from
   * that instead.
   */
  const namedByDepartment = useMemo(() => {
    const out: Record<string, Person> = {};
    const add = (m: DepartmentMember) => {
      const id = refId(m);
      if (!id) return;
      const r = typeof m.ref === "object" ? m.ref : null;
      const key = keyOf(m.kind, id);
      out[key] = {
        key, kind: m.kind, id,
        label: r?.name ?? "Unknown person",
        sub: r?.employeeCode ?? r?.email ?? "",
        deptId: department?._id ?? null, deptName: department?.name ?? null,
      };
    };
    (department?.members ?? []).forEach(add);
    (department?.coLeaders ?? []).forEach(add);
    return out;
  }, [department]);

  /** A chip's person: the pickers' list first, then what the department says, never nothing. */
  const lookup = (k: string): Person =>
    byKey[k] ?? namedByDepartment[k] ?? {
      // Still shown, as something that can be removed, rather than skipped: a
      // member who is not drawn is a member nobody can take off.
      key: k, kind: parseKey(k).kind, id: parseKey(k).ref, label: "Unknown person", sub: "",
    };

  /**
   * People who belong to this department by their own record but are on no roster.
   *
   * Everything else in the system — the member count, the department page,
   * approvals — reads `Employee.department`; the roster below is only what this
   * dialog stores. Somebody given a department from their own profile, by the
   * migration or by a script is in the department without the roster knowing,
   * and the dialog opened without them: forty-two people across nine
   * departments. Worse, saving then sent a short list.
   *
   * The head and co-leaders are left out because they have their own slots, and
   * so is anyone already on the roster as a login rather than an employee — the
   * same human, and a second chip for them would only be a duplicate.
   */
  const seedKeys = useMemo(() => {
    if (!department) return [] as string[];
    const employees = empData?.data ?? [];
    const userIdOf = (e: Employee) => (e.user ? (typeof e.user === "object" ? e.user._id : String(e.user)) : null);
    const empByUserId = new Map(employees.flatMap((e) => { const u = userIdOf(e); return u ? [[u, e._id] as const] : []; }));

    // The humans the department already accounts for, however each is recorded.
    const accounted = new Set<string>();
    const note = (kind: PersonKind, id: string) => {
      if (!id) return;
      if (kind === "User") { const e = empByUserId.get(id); if (e) accounted.add(e); }
      else accounted.add(id);
    };
    (department.members ?? []).forEach((m) => note(m.kind, refId(m)));
    (department.coLeaders ?? []).forEach((m) => note(m.kind, refId(m)));
    const leaderId = department.leader ? (typeof department.leader === "object" ? department.leader._id : department.leader) : "";
    if (leaderId) note(department.leaderKind ?? "Employee", leaderId);

    return employees
      .filter((e) => e.department && typeof e.department === "object" && e.department._id === department._id)
      .filter((e) => !accounted.has(e._id))
      .map((e) => keyOf("Employee", e._id));
  }, [department, empData]);
  // Compared by content: the array is rebuilt on every employee refetch, and
  // resetting the form each time would throw away whatever has been typed.
  const seedSig = seedKeys.join("|");

  /**
   * Who the editor was shown as a member when the form opened.
   *
   * Sent back as `removedMembers`, so the server can tell "took them off" from
   * "was never listed". Without it the only signal is a list shorter than the
   * department, which is exactly what an incomplete form produces too.
   */
  const shownAsMembers = useRef<Set<string>>(new Set());

  const { register, handleSubmit, control, reset, watch, formState: { errors } } = useForm<DepartmentFormValues>({
    resolver: zodResolver(departmentFormSchema),
    defaultValues: { name: "", code: "", description: "", leader: "", coLeaders: [], members: [], webOnlyForRemote: false, isSales: false, callListening: false, status: "active" },
  });

  useEffect(() => {
    if (!open) return;
    if (department) {
      const leaderId = department.leader ? (typeof department.leader === "object" ? department.leader._id : department.leader) : "";
      const leaderKey = leaderId && department.leaderKind ? keyOf(department.leaderKind, leaderId) : "";
      // A roster entry whose target no longer exists is skipped, not fatal.
      const rosterKeys = (department.members ?? []).filter((m) => refId(m)).map((m) => keyOf(m.kind, refId(m)));
      const coLeaderKeys = (department.coLeaders ?? []).filter((m) => refId(m)).map((m) => keyOf(m.kind, refId(m)));
      // The stored roster plus everyone whose own record puts them here.
      const memberKeys = Array.from(new Set([...rosterKeys, ...seedKeys]));
      shownAsMembers.current = new Set(memberKeys);
      reset({
        name: department.name,
        code: department.code ?? "",
        description: department.description ?? "",
        leader: leaderKey,
        coLeaders: coLeaderKeys,
        members: memberKeys,
        webOnlyForRemote: department.webOnlyForRemote ?? false,
        isSales: department.isSales ?? false,
        callListening: department.callListening ?? false,
        status: department.status,
      });
    } else {
      shownAsMembers.current = new Set();
      reset({ name: "", code: "", description: "", leader: "", coLeaders: [], members: [], webOnlyForRemote: false, isSales: false, callListening: false, status: "active" });
    }
    // `seedKeys` is read through `seedSig`, deliberately — see where it is built.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, department, reset, seedSig]);

  // Live form values so each picker can grey out whoever the other one has taken.
  const currentLeader = watch("leader");
  const currentMembers = watch("members") ?? [];
  const currentCoLeaders = watch("coLeaders") ?? [];

  /**
   * Why a person can't be picked, if they can't.
   *
   * Blocked people stay visible with a badge rather than disappearing from the
   * list, so it's clear they exist and why they're unavailable. Someone already
   * in THIS department isn't blocked — re-selecting them is how you keep them.
   */
  const blockedFor = (p: Person, slot: "leader" | "coLeader" | "member"): BlockedReason => {
    const isLeader = currentLeader === p.key;
    const isCoLeader = currentCoLeaders.includes(p.key);
    const isMember = currentMembers.includes(p.key);

    // One person fills one role on a team. "Added" is the answer in the slot
    // they already occupy; anywhere else they're named by the role they hold.
    if (slot === "coLeader" && isCoLeader) return { label: "Added", tone: "leader" };
    if (slot === "member" && isMember) return { label: "Added", tone: "member" };
    if (slot !== "leader" && isLeader) return { label: "Department head", tone: "leader" };
    if (slot !== "coLeader" && isCoLeader) return { label: "Co-leader", tone: "leader" };
    if (slot !== "member" && isMember) return { label: "Member", tone: "member" };
    // Already belongs to a different department — moving them is a deliberate
    // act that should happen from their own profile, not silently from here.
    if (p.deptId && p.deptId !== department?._id) {
      return { label: p.deptName ?? "Assigned", tone: "other-dept" };
    }
    return null;
  };

  const onSubmit = (data: DepartmentFormValues) => {
    const leader = data.leader ? parseKey(data.leader) : null;
    const payload: Record<string, unknown> = {
      name: data.name,
      code: data.code || undefined,
      description: data.description || undefined,
      status: data.status,
      leader: leader?.ref ?? null,
      leaderKind: leader?.kind ?? "Employee",
      coLeaders: (data.coLeaders ?? []).map(parseKey),
      members: (data.members ?? []).map(parseKey),
      webOnlyForRemote: data.webOnlyForRemote,
      isSales: data.isSales,
      callListening: data.callListening,
    };
    if (isEditing) {
      // Shown when the form opened, gone now, and not simply moved to another
      // slot. These are the only people the server is told to take off the
      // department; everybody else is left exactly as they were.
      const stillOnIt = new Set([...(data.members ?? []), ...(data.coLeaders ?? []), ...(data.leader ? [data.leader] : [])]);
      payload.removedMembers = Array.from(shownAsMembers.current).filter((k) => !stillOnIt.has(k)).map(parseKey);
      update({ id: department._id, data: payload }, { onSuccess: () => onOpenChange(false) });
    } else {
      create(payload, { onSuccess: () => onOpenChange(false) });
    }
  };

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent desktopClassName="max-w-lg max-h-[90vh] overflow-y-auto">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{isEditing ? "Edit Department" : "New Department"}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-2 gap-4 px-4 sm:px-0">
          <div className="space-y-1.5">
            <Label htmlFor="name">Name *</Label>
            <Input id="name" placeholder="e.g. Engineering" {...register("name")} />
            {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="code">Code</Label>
            <Input id="code" placeholder="e.g. ENG" {...register("code")} />
          </div>

          {/* The department head — an employee or a login. */}
          <div className="space-y-1.5">
            <Label>Department Head</Label>
            <Controller
              name="leader"
              control={control}
              render={({ field }) => (
                <div className="space-y-2">
                  <PersonPicker
                    people={people}
                    value={field.value}
                    onSelect={(k) => field.onChange(k === field.value ? "" : k)}
                    blockedFor={(p) => blockedFor(p, "leader")}
                    placeholder="None"
                  />
                  {field.value && (
                    <button
                      type="button"
                      onClick={() => field.onChange("")}
                      className="text-xs font-medium text-muted-foreground hover:text-destructive"
                    >
                      Clear department head
                    </button>
                  )}
                </div>
              )}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Controller
              name="status"
              control={control}
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </div>

          <div className="col-span-2 flex items-center justify-between gap-3 rounded-lg border border-border p-3">
            <div>
              <Label htmlFor="webOnlyForRemote">Web-only for remote members</Label>
              <p className="text-xs text-muted-foreground">
                Refuses a phone or tablet sign-in for this department&apos;s work-from-home members. Office-based members are unaffected.
              </p>
            </div>
            <Controller control={control} name="webOnlyForRemote" render={({ field }) => (
              <Switch id="webOnlyForRemote" checked={!!field.value} onCheckedChange={field.onChange} />
            )} />
          </div>

          <div className="col-span-2 flex items-center justify-between gap-3 rounded-lg border border-border p-3">
            <div>
              <Label htmlFor="isSales">Sales team</Label>
              <p className="text-xs text-muted-foreground">
                New joiners here also get the sales steps of their first days: the ChatGPT client role-play, sales CRM access and their first cold calls.
              </p>
            </div>
            <Controller control={control} name="isSales" render={({ field }) => (
              <Switch id="isSales" checked={!!field.value} onCheckedChange={field.onChange} />
            )} />
          </div>

          <div className="col-span-2 flex items-center justify-between gap-3 rounded-lg border border-border p-3">
            <div>
              <Label htmlFor="callListening">Training-call listening</Label>
              <p className="text-xs text-muted-foreground">
                New joiners here sit in on training calls on the afternoon of their second day, then write up what they observed.
              </p>
            </div>
            <Controller control={control} name="callListening" render={({ field }) => (
              <Switch id="callListening" checked={!!field.value} onCheckedChange={field.onChange} />
            )} />
          </div>

          {/* Co-leaders — equal authority to the head, minus the reporting line. */}
          <div className="col-span-2 space-y-1.5">
            <Label>Co-leaders</Label>
            <p className="text-xs text-muted-foreground">
              They approve for this team and see it under My Team, exactly as the head does. The reporting line still points at the head.
            </p>
            <Controller
              name="coLeaders"
              control={control}
              render={({ field }) => {
                const selected = field.value ?? [];
                return (
                  <div className="space-y-2">
                    <PersonPicker
                      people={people}
                      onSelect={(k) => field.onChange([...selected, k])}
                      blockedFor={(p) => blockedFor(p, "coLeader")}
                      placeholder="Add co-leader…"
                      stayOpenOnSelect
                    />
                    {selected.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {selected.map((k) => {
                          const p = lookup(k);
                          return (
                            <span key={k} className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 py-1 pl-2 pr-1 text-xs">
                              {p.kind === "Employee" ? <UserRound className="h-3 w-3 text-primary" /> : <UserIcon className="h-3 w-3 text-indigo-500" />}
                              {p.label}
                              <button type="button" onClick={() => field.onChange(selected.filter((x) => x !== k))} className="rounded-full p-0.5 hover:bg-destructive/10 hover:text-destructive">
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }}
            />
          </div>

          {/* Members (Employee or User) */}
          <div className="col-span-2 space-y-1.5">
            <Label>Members</Label>
            <Controller
              name="members"
              control={control}
              render={({ field }) => {
                const selected = field.value ?? [];
                return (
                  <div className="space-y-2">
                    <PersonPicker
                      people={people}
                      onSelect={(k) => field.onChange([...selected, k])}
                      blockedFor={(p) => blockedFor(p, "member")}
                      placeholder="Add member…"
                      stayOpenOnSelect
                    />
                    {selected.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {selected.map((k) => {
                          const p = lookup(k);
                          return (
                            <span key={k} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/50 py-1 pl-2 pr-1 text-xs">
                              {p.kind === "Employee" ? <UserRound className="h-3 w-3 text-primary" /> : <UserIcon className="h-3 w-3 text-indigo-500" />}
                              {p.label}
                              <button type="button" onClick={() => field.onChange(selected.filter((x) => x !== k))} className="rounded-full p-0.5 hover:bg-destructive/10 hover:text-destructive">
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }}
            />
          </div>

          <div className="col-span-2 space-y-1.5">
            <Label htmlFor="description">Description</Label>
            <Textarea id="description" rows={2} placeholder="Optional" {...register("description")} />
          </div>

          <ResponsiveDialogFooter className="col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isPending}>
              {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {isEditing ? "Save Changes" : "Create Department"}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
