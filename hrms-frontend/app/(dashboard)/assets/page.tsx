"use client";
import { useEffect, useState } from "react";
import {
  Boxes, Plus, Pencil, Trash2, Loader2, Send, Undo2, CheckCircle2, Archive, Eye, ListChecks, ShoppingCart, X, Paperclip, BookOpen, PackageCheck,
  Building2,
} from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { AssetViewDialog, ASSET_STATUS_STYLES, ASSET_CONDITION_STYLES } from "@/components/assets/AssetViewDialog";
import { useAssets, useAssetFacets, useMyAssets, useDeleteAsset, useMarkAssetAvailable, useRetireAsset } from "@/hooks/useAssets";
import { useAuth } from "@/hooks/useAuth";
import { PageHeader } from "@/components/shared/PageHeader";
import { Tabs } from "@/components/shared/Tabs";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useProcurements, useProcurementSummary, useDeleteProcurement, useReviewProcurement } from "@/hooks/useProcurements";
import { AssetDialog } from "@/components/assets/AssetDialog";
import { ProcurementDialog } from "@/components/procurement/ProcurementDialog";
import { ProcurementLedger } from "@/components/procurement/ProcurementLedger";
import { ReceiveProcurementDialog } from "@/components/procurement/ReceiveProcurementDialog";
import { IssueAssetDialog } from "@/components/assets/IssueAssetDialog";
import { ReturnAssetDialog } from "@/components/assets/ReturnAssetDialog";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Pagination } from "@/components/shared/Pagination";
import { AssetHolderFilter, type HolderKey } from "@/components/assets/AssetHolderFilter";
import { getInitials, cn } from "@/lib/utils";
import {
  assetCategoryLabel, ASSET_CONDITION_LABELS, ASSET_STATUS_LABELS, PROCUREMENT_STATUS_LABELS, PROCUREMENT_REFUND_LABELS, PROCUREMENT_KIND_LABELS,
  type Asset, type AssetStatus, type Procurement, type ProcurementStatus,
} from "@/types";

const ALL = "__all__";
const procurementStatusStyles: Record<ProcurementStatus, string> = {
  requested: "bg-sky-500/10 text-sky-600 border-sky-500/20",
  hr_approved: "bg-violet-500/10 text-violet-600 border-violet-500/20",
  approved: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20",
  rejected: "bg-red-500/10 text-red-600 border-red-500/20",
  ordered: "bg-amber-500/10 text-amber-600 border-amber-500/20",
  received: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20",
  cancelled: "bg-muted text-muted-foreground border-border",
};
const statusStyles = ASSET_STATUS_STYLES;
const conditionStyles = ASSET_CONDITION_STYLES;
/**
 * The holder the imported register named, for anything not yet matched.
 *
 * The migration could not turn most of those free-text names into employees, so
 * it kept them in the notes rather than throwing them away. Showing it beats an
 * empty dash: it says "we know who has this, we just have not linked it".
 */
const sheetHolder = (a: Asset) => a.notes?.match(/Sheet says held by:\s*(.+)/)?.[1]?.trim() ?? "";
const assigneeOf = (a: Asset) => (a.assignedTo && typeof a.assignedTo === "object" ? a.assignedTo : null);
/** The department holding it, when a department does rather than a person. */
const departmentOf = (a: Asset) => (a.assignedDepartment && typeof a.assignedDepartment === "object" ? a.assignedDepartment : null);
const fmtDate = (iso?: string | null) => (iso ? new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(iso)) : "—");

export default function AssetsPage() {
  const { hasPermission, user } = useAuth();
  const canView = hasPermission("assets", "view");
  const canCreate = hasPermission("assets", "create");
  const canEdit = hasPermission("assets", "edit");
  const canDelete = hasPermission("assets", "delete");
  const canViewProcurement = hasPermission("procurement", "view") || !!user?.isDepartmentHead;
  // Heading a team is its own licence to ask for something: that authority
  // comes from the org chart, not from a role, so it is not in the permissions.
  const headsATeam = !!user?.isDepartmentHead;
  const canCreateProcurement = hasPermission("procurement", "create") || headsATeam;
  const canEditProcurement = hasPermission("procurement", "edit") || headsATeam;
  const canDeleteProcurement = hasPermission("procurement", "delete");
  const canApproveProcurement = hasPermission("procurement", "approve");
  /** Raised by whoever is looking — they can't approve it themselves (2026-10-23). */
  const raisedByMe = (p: { requestedBy?: { _id: string } | string | null }) =>
    !!user?._id && (typeof p.requestedBy === "string" ? p.requestedBy : p.requestedBy?._id) === user._id;

  const [status, setStatus] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [branch, setBranch] = useState(ALL);
  /** Held by: everyone, people only, or departments only. */
  const [heldBy, setHeldBy] = useState(ALL);
  /** Assigned to: any of these people ("p:<id>") and departments ("d:<id>") — 2026-11-28. */
  const [holders, setHolders] = useState<HolderKey[]>([]);
  const [search, setSearch] = useState("");
  // One page at a time from the server (2026-11-28) — before, the first 200 and no way past them.
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const params: Record<string, string> = { page: String(page), limit: String(limit) };
  if (status !== ALL) params.status = status;
  if (category !== ALL) params.category = category;
  if (branch !== ALL) params.branch = branch;
  if (heldBy === "person" || heldBy === "department") params.holder = heldBy;
  const pickedPeople = holders.filter((h) => h.startsWith("p:")).map((h) => h.slice(2));
  const pickedDepartments = holders.filter((h) => h.startsWith("d:")).map((h) => h.slice(2));
  if (pickedPeople.length) params.assignedTo = pickedPeople.join(",");
  if (pickedDepartments.length) params.assignedDepartment = pickedDepartments.join(",");
  if (search) params.search = search;
  // A new filter starts again at page 1.
  const filtersOnly = JSON.stringify({ status, category, branch, heldBy, holders, search });
  useEffect(() => { setPage(1); }, [filtersOnly]);

  const { data, isLoading, isFetching } = useAssets(canView ? params : undefined);
  const { data: facets } = useAssetFacets(canView);
  const rows = data?.data ?? [];
  const { data: mine, isLoading: mineLoading } = useMyAssets();
  const { mutate: remove, isPending: deleting } = useDeleteAsset();
  const { mutate: markAvailable, isPending: markingAvailable } = useMarkAssetAvailable();
  const { mutate: retire, isPending: retiring } = useRetireAsset();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [selected, setSelected] = useState<Asset | null>(null);
  const [issueTarget, setIssueTarget] = useState<Asset | null>(null);
  const [returnTarget, setReturnTarget] = useState<Asset | null>(null);
  const [viewTarget, setViewTarget] = useState<Asset | null>(null);
  /** Ticked available assets, for issuing several at once. Cleared when the filters change. */
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const filterKey = JSON.stringify(params);
  useEffect(() => { setChecked(new Set()); }, [filterKey]);
  const selectable = canEdit ? rows.filter((a) => a.status === "available") : [];
  const tickedCount = selectable.filter((a) => checked.has(a._id)).length;
  const allTicked = selectable.length > 0 && tickedCount === selectable.length;
  const toggle = (id: string) => setChecked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleAll = () => setChecked(allTicked ? new Set() : new Set(selectable.map((a) => a._id)));
  const [deleteTarget, setDeleteTarget] = useState<Asset | null>(null);
  const [retireTarget, setRetireTarget] = useState<Asset | null>(null);

  const [procDialogOpen, setProcDialogOpen] = useState(false);
  const [selectedProc, setSelectedProc] = useState<Procurement | null>(null);
  const [procDeleteTarget, setProcDeleteTarget] = useState<Procurement | null>(null);
  // Taking delivery is on the permission, not on heading a team — as the API holds it.
  const canReceive = hasPermission("procurement", "edit");
  const [receiveTarget, setReceiveTarget] = useState<Procurement | null>(null);

  const [tab, setTab] = useState("mine");
  const tabs = [
    { key: "mine", label: "My Assets", icon: Boxes },
    canView && { key: "all", label: "All Assets", icon: ListChecks },
    canViewProcurement && { key: "procurement", label: "Procurement", icon: ShoppingCart },
    // HR's view of the shelf — the permission itself, not heading a team.
    hasPermission("procurement", "view") && { key: "ledger", label: "Ledger", icon: BookOpen },
  ].filter(Boolean) as { key: string; label: string; icon: React.ElementType }[];
  const activeTab = tabs.some((t) => t.key === tab) ? tab : "mine";

  // Only fetched while the tab is actually open — the assets page is opened
  // far more often for a laptop than for a purchase request.
  // Every request, with filters and totals by status (2026-10-23): what was asked, waits, was bought, refused.
  const [procStatus, setProcStatus] = useState(ALL);
  const [procKind, setProcKind] = useState(ALL);
  const [procSearch, setProcSearch] = useState("");
  const [procFrom, setProcFrom] = useState("");
  const [procTo, setProcTo] = useState("");
  const procFilters: Record<string, string> = {};
  if (procKind !== ALL) procFilters.kind = procKind;
  if (procSearch.trim()) procFilters.search = procSearch.trim();
  if (procFrom) procFilters.from = procFrom;
  if (procTo) procFilters.to = procTo;
  const procOpen = canViewProcurement && activeTab === "procurement";
  const { data: procurement, isLoading: procLoading } = useProcurements(
    { limit: "200", ...procFilters, ...(procStatus !== ALL ? { status: procStatus } : {}) }, procOpen);
  const { data: procSummary } = useProcurementSummary(procFilters, procOpen);
  const { mutate: removeProcurement, isPending: deletingProcurement } = useDeleteProcurement();
  const { mutate: review, isPending: reviewing } = useReviewProcurement();

  /** What can be done to one asset — the same buttons on the table row and the phone card. */
  const rowActions = (a: Asset, wrap = false) => (
    <div className={cn("flex items-center gap-1", wrap ? "flex-wrap" : "justify-end")}>
      <Button size="icon" variant="ghost" className="h-8 w-8" title="View details and history" aria-label="View" onClick={() => setViewTarget(a)}><Eye className="h-4 w-4" /></Button>
      {canEdit && <Button size="sm" variant="outline" onClick={() => { setSelected(a); setDialogOpen(true); }}><Pencil className="h-3.5 w-3.5" />Edit</Button>}
      {canEdit && a.status === "available" && <Button size="sm" variant="outline" onClick={() => setIssueTarget(a)}><Send className="h-3.5 w-3.5" />Issue</Button>}
      {canEdit && a.status === "assigned" && <Button size="sm" variant="outline" onClick={() => setReturnTarget(a)}><Undo2 className="h-3.5 w-3.5" />Return</Button>}
      {canEdit && a.status === "maintenance" && <Button size="sm" variant="outline" onClick={() => markAvailable(a._id)} disabled={markingAvailable}><CheckCircle2 className="h-3.5 w-3.5" />Available</Button>}
      {canEdit && a.status !== "retired" && a.status !== "assigned" && (
        <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground" title="Retire" aria-label="Retire" onClick={() => setRetireTarget(a)}><Archive className="h-4 w-4" /></Button>
      )}
      {canDelete && a.status !== "assigned" && <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" title="Delete" aria-label="Delete" onClick={() => setDeleteTarget(a)}><Trash2 className="h-4 w-4" /></Button>}
    </div>
  );

  return (
    <div>
      <PageHeader
        title="Assets"
        description="Track company equipment from purchase through issue, return and retirement."
        icon={Boxes}
        action={
          activeTab === "all" ? (
            canCreate ? <Button onClick={() => { setSelected(null); setDialogOpen(true); }} className="shadow-sm"><Plus className="h-4 w-4" />New Asset</Button> : null
          ) : activeTab === "procurement" && canCreateProcurement ? (
            <Button onClick={() => { setSelectedProc(null); setProcDialogOpen(true); }} className="shadow-sm"><Plus className="h-4 w-4" />New Procurement</Button>
          ) : null
        }
      />

      <Tabs tabs={tabs} value={activeTab} onChange={setTab} />

      {activeTab === "mine" && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3 font-medium">Asset</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Condition</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="w-12 px-4 py-3"><span className="sr-only">View</span></th>
                </tr>
              </thead>
              <tbody>
                {mineLoading ? (
                  <tr><td colSpan={5} className="py-16 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" /></td></tr>
                ) : !mine?.length ? (
                  <tr><td colSpan={5} className="py-16 text-center text-muted-foreground"><Boxes className="mx-auto mb-2 h-7 w-7" />No assets currently assigned to you.</td></tr>
                ) : mine.map((a) => (
                  <tr key={a._id} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                    <td className="px-4 py-3">
                      <p className="font-medium">{a.name}</p>
                      <p className="text-xs text-muted-foreground">{a.assetTag}{a.serialNumber ? ` · SN ${a.serialNumber}` : ""}</p>
                    </td>
                    <td className="px-4 py-3">{assetCategoryLabel(a.category)}</td>
                    <td className={cn("px-4 py-3 font-medium", conditionStyles[a.condition])}>{ASSET_CONDITION_LABELS[a.condition]}</td>
                    <td className="px-4 py-3">
                      <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium", statusStyles[a.status])}>{ASSET_STATUS_LABELS[a.status]}</span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button size="icon" variant="ghost" className="h-8 w-8" title="View details and history" aria-label="View" onClick={() => setViewTarget(a)}><Eye className="h-4 w-4" /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {activeTab === "all" && (!canView ? (
        <Card className="p-16 text-center text-muted-foreground">You don&apos;t have access to assets.</Card>
      ) : (
        <div className="space-y-4">
          <Card className="flex flex-wrap items-end gap-4 p-4">
            <div className="min-w-[200px] flex-1 space-y-1.5">
              <Label className="text-xs text-muted-foreground">Search</Label>
              <Input placeholder="Name, tag, serial, location, notes…" value={search} onChange={(e) => setSearch(e.target.value)} className="h-9" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Status</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="h-9 w-[150px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All status</SelectItem>
                  {(Object.keys(ASSET_STATUS_LABELS) as AssetStatus[]).map((k) => <SelectItem key={k} value={k}>{ASSET_STATUS_LABELS[k]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="h-9 w-[150px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All categories</SelectItem>
                  {(facets?.categories ?? []).map((c) => (
                    <SelectItem key={c.value} value={c.value}>{assetCategoryLabel(c.value)} ({c.count})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {!!facets?.branches.length && (
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Branch</Label>
                <Select value={branch} onValueChange={setBranch}>
                  <SelectTrigger className="h-9 w-[170px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All branches</SelectItem>
                    {facets.branches.map((b) => (
                      <SelectItem key={b.value} value={b.value}>{b.value} ({b.count})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Held by</Label>
              <Select value={heldBy} onValueChange={setHeldBy}>
                <SelectTrigger className="h-9 w-[170px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Anyone</SelectItem>
                  <SelectItem value="person">People</SelectItem>
                  <SelectItem value="department">Departments</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs text-muted-foreground">Assigned to</Label>
              <AssetHolderFilter value={holders} onChange={setHolders} people={facets?.people ?? []} departments={facets?.departments ?? []} className="w-[200px]" />
            </div>
          </Card>

          {/* Several at once (2026-11-20 — "bulk select, issue"): only available assets can be ticked. */}
          {canEdit && selectable.length > 0 && (
            <div className={cn(
              "flex flex-wrap items-center gap-3 rounded-xl border px-4 py-2.5 text-sm",
              tickedCount ? "border-primary/30 bg-primary/5" : "border-dashed border-border text-muted-foreground"
            )}>
              <label className="flex cursor-pointer items-center gap-2 md:hidden">
                <Checkbox checked={allTicked ? true : tickedCount ? "indeterminate" : false} onCheckedChange={toggleAll} aria-label="Select all available" />
                <span>All available</span>
              </label>
              <span className={cn("tabular-nums", tickedCount && "font-medium text-foreground")}>
                {tickedCount ? `${tickedCount} selected` : "Tick available assets to issue several at once"}
              </span>
              {tickedCount > 0 && (
                <div className="ml-auto flex items-center gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setChecked(new Set())}>Clear</Button>
                  <Button size="sm" onClick={() => setBulkOpen(true)}><Send className="h-3.5 w-3.5" />Issue {tickedCount}</Button>
                </div>
              )}
            </div>
          )}

          {/* Phones: a card per asset, so its buttons are never off the side of a table. */}
          <div className="space-y-2 md:hidden">
            {isLoading || isFetching ? (
              <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
            ) : rows.length === 0 ? (
              <Card className="py-16 text-center text-sm text-muted-foreground"><Boxes className="mx-auto mb-2 h-7 w-7" />No assets match these filters.</Card>
            ) : rows.map((a) => {
              const assignee = assigneeOf(a);
              const dept = departmentOf(a);
              return (
                <Card key={a._id} className={cn("space-y-2 p-3", checked.has(a._id) && "border-primary/40 bg-primary/5")}>
                  <div className="flex items-start justify-between gap-2">
                    {canEdit && a.status === "available" && (
                      <Checkbox className="mt-1" checked={checked.has(a._id)} onCheckedChange={() => toggle(a._id)} aria-label={`Select ${a.assetTag}`} />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 truncate font-medium">
                        {a.name}
                        {(a.quantity ?? 1) > 1 && <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground">×{a.quantity}</span>}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">{a.assetTag} · {assetCategoryLabel(a.category)}{a.serialNumber ? ` · SN ${a.serialNumber}` : ""}</p>
                    </div>
                    <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium", statusStyles[a.status])}>{ASSET_STATUS_LABELS[a.status]}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    <span className={cn("font-medium", conditionStyles[a.condition])}>{ASSET_CONDITION_LABELS[a.condition]}</span>
                    {assignee ? <> · <span className="text-foreground">{assignee.name}</span></>
                      : dept ? <> · <Building2 className="mb-0.5 inline h-3 w-3" aria-hidden /> <span className="text-foreground">{dept.name}</span></>
                      : sheetHolder(a) ? ` · ${sheetHolder(a)} (unmatched)` : ""}
                    {a.branch || a.location ? ` · ${[a.branch, a.location].filter(Boolean).join(", ")}` : ""}
                  </p>
                  {rowActions(a, true)}
                </Card>
              );
            })}
          </div>

          <Card className="hidden overflow-hidden md:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[880px] text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    {canEdit && (
                      <th className="w-10 py-3 pl-4">
                        <Checkbox
                          checked={allTicked ? true : tickedCount ? "indeterminate" : false}
                          onCheckedChange={toggleAll} disabled={!selectable.length}
                          aria-label="Select all available" title="Select all available"
                        />
                      </th>
                    )}
                    <th className="px-4 py-3 font-medium">Asset</th>
                    <th className="px-4 py-3 font-medium">Category</th>
                    <th className="px-4 py-3 font-medium">Where</th>
                    <th className="px-4 py-3 font-medium">Condition</th>
                    <th className="px-4 py-3 font-medium">Assigned to</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium"></th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading || isFetching ? (
                    <tr><td colSpan={canEdit ? 8 : 7} className="py-16 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" /></td></tr>
                  ) : rows.length === 0 ? (
                    <tr><td colSpan={canEdit ? 8 : 7} className="py-16 text-center text-muted-foreground"><Boxes className="mx-auto mb-2 h-7 w-7" />No assets match these filters.</td></tr>
                  ) : rows.map((a) => {
                    const assignee = assigneeOf(a);
                    const dept = departmentOf(a);
                    return (
                      <tr key={a._id} className={cn("border-b border-border/60 last:border-0 hover:bg-muted/30", checked.has(a._id) && "bg-primary/5")}>
                        {canEdit && (
                          <td className="w-10 py-3 pl-4">
                            {a.status === "available" && (
                              <Checkbox checked={checked.has(a._id)} onCheckedChange={() => toggle(a._id)} aria-label={`Select ${a.assetTag}`} />
                            )}
                          </td>
                        )}
                        <td className="px-4 py-3">
                          <p className="flex items-center gap-2 font-medium">
                            {a.name}
                            {(a.quantity ?? 1) > 1 && (
                              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground">×{a.quantity}</span>
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground">{a.assetTag}{a.serialNumber ? ` · SN ${a.serialNumber}` : ""}</p>
                        </td>
                        <td className="px-4 py-3">{assetCategoryLabel(a.category)}</td>
                        <td className="px-4 py-3">
                          {a.branch || a.location ? (
                            <>
                              <p>{a.branch || "—"}</p>
                              {a.location && <p className="text-xs text-muted-foreground">{a.location}</p>}
                            </>
                          ) : <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className={cn("px-4 py-3 font-medium", conditionStyles[a.condition])}>{ASSET_CONDITION_LABELS[a.condition]}</td>
                        <td className="px-4 py-3">
                          {assignee ? (
                            <div className="flex items-center gap-2">
                              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">{getInitials(assignee.name)}</div>
                              <span className="truncate">{assignee.name}</span>
                            </div>
                          ) : dept ? (
                            <div className="flex items-center gap-2" title="Held by the department">
                              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-muted text-muted-foreground"><Building2 className="h-3.5 w-3.5" aria-hidden /></div>
                              <div className="min-w-0">
                                <p className="truncate">{dept.name}</p>
                                <p className="text-xs text-muted-foreground">Department</p>
                              </div>
                            </div>
                          ) : sheetHolder(a) ? (
                            <span className="text-xs text-muted-foreground" title="From the imported register — not yet matched to an employee">
                              {sheetHolder(a)} <span className="opacity-70">(unmatched)</span>
                            </span>
                          ) : <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className="px-4 py-3">
                          <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium", statusStyles[a.status])}>{ASSET_STATUS_LABELS[a.status]}</span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {rowActions(a)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
          <Card className="overflow-hidden">
            <Pagination pagination={data?.pagination} page={page} limit={limit} onPageChange={setPage} onLimitChange={(n) => { setLimit(n); setPage(1); }} label="assets" />
          </Card>
        </div>
      ))}

      {activeTab === "ledger" && <ProcurementLedger canGiveOut={hasPermission("procurement", "edit")} />}

      {activeTab === "procurement" && (!canViewProcurement ? (
        <Card className="p-16 text-center text-muted-foreground">You do not have access to procurement.</Card>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setProcStatus(ALL)}
              className={cn("rounded-full border px-3 py-1 text-sm font-medium", procStatus === ALL ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted/50")}>
              All <span className="tabular-nums opacity-80">{procSummary?.total ?? "…"}</span>
            </button>
            {(Object.keys(PROCUREMENT_STATUS_LABELS) as ProcurementStatus[]).map((k) => {
              const t = procSummary?.byStatus.find((s) => s.status === k);
              const cost = t?.costs.map((c) => `${c.currency} ${c.amount.toLocaleString()}`).join(" + ");
              return (
                <button key={k} type="button" onClick={() => setProcStatus(procStatus === k ? ALL : k)} title={cost ? `Estimated ${cost}` : undefined}
                  className={cn("rounded-full border px-3 py-1 text-sm font-medium", procStatus === k ? "border-primary bg-primary text-primary-foreground" : cn("bg-card hover:bg-muted/50", procurementStatusStyles[k]))}>
                  {PROCUREMENT_STATUS_LABELS[k]} <span className="tabular-nums opacity-80">{t?.count ?? 0}</span>
                  {cost && <span className="ml-1 text-xs opacity-70">· {cost}</span>}
                </button>
              );
            })}
          </div>
          <Card className="flex flex-wrap items-end gap-4 p-4">
            <div className="min-w-[200px] flex-1 space-y-1.5">
              <Label className="text-xs text-muted-foreground">Search</Label>
              <Input placeholder="Item…" value={procSearch} onChange={(e) => setProcSearch(e.target.value)} className="h-9" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Kind</Label>
              <Select value={procKind} onValueChange={setProcKind}>
                <SelectTrigger className="h-9 w-[150px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All kinds</SelectItem>
                  {(Object.keys(PROCUREMENT_KIND_LABELS) as (keyof typeof PROCUREMENT_KIND_LABELS)[]).map((k) => <SelectItem key={k} value={k}>{PROCUREMENT_KIND_LABELS[k]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Raised from</Label>
              <Input type="date" value={procFrom} max={procTo || undefined} onChange={(e) => setProcFrom(e.target.value)} className="h-9 w-[150px]" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">To</Label>
              <Input type="date" value={procTo} min={procFrom || undefined} onChange={(e) => setProcTo(e.target.value)} className="h-9 w-[150px]" />
            </div>
            {(procStatus !== ALL || procKind !== ALL || procSearch || procFrom || procTo) && (
              <Button variant="ghost" size="sm" className="h-9" onClick={() => { setProcStatus(ALL); setProcKind(ALL); setProcSearch(""); setProcFrom(""); setProcTo(""); }}>
                <X className="h-3.5 w-3.5" />Clear
              </Button>
            )}
          </Card>
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3 font-medium">Item</th>
                  <th className="px-4 py-3 font-medium">Why needed</th>
                  <th className="px-4 py-3 font-medium">Kind</th>
                  <th className="px-4 py-3 font-medium">Qty</th>
                  <th className="px-4 py-3 font-medium">Est. cost</th>
                  <th className="px-4 py-3 font-medium">Vendor</th>
                  <th className="px-4 py-3 font-medium">Department</th>
                  <th className="px-4 py-3 font-medium">Needed by</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {procLoading ? (
                  <tr><td colSpan={10} className="py-16 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" /></td></tr>
                ) : !procurement?.data.length ? (
                  <tr><td colSpan={10} className="py-16 text-center text-muted-foreground">{Object.keys(procFilters).length || procStatus !== ALL ? "Nothing matches these filters." : "Nothing has been requested yet."}</td></tr>
                ) : (
                  procurement.data.map((p) => {
                    const dept = p.department && typeof p.department === "object" ? p.department.name : null;
                    return (
                      <tr key={p._id} className="border-b border-border last:border-0 hover:bg-muted/30">
                        <td className="px-4 py-3">
                          <p className="flex items-center gap-1.5 font-medium">
                            {p.item}
                            {p.reportUrl && (
                              <a href={p.reportUrl} target="_blank" rel="noopener noreferrer" title={p.reportFileName || "Attached document"}
                                className="text-muted-foreground hover:text-primary">
                                <Paperclip className="h-3.5 w-3.5" />
                              </a>
                            )}
                          </p>
                          {p.category && <p className="text-xs capitalize text-muted-foreground">{p.category}</p>}
                        </td>
                        <td className="max-w-xs px-4 py-3 text-muted-foreground">
                          {p.justification ? <span className="line-clamp-2" title={p.justification}>{p.justification}</span> : "—"}
                        </td>
                        <td className="px-4 py-3">
                          <span className="text-xs text-muted-foreground">{PROCUREMENT_KIND_LABELS[p.kind]}</span>
                          {p.resubmitCount > 0 && <span className="ml-1 text-xs text-amber-600">· resubmitted ×{p.resubmitCount}</span>}
                        </td>
                        <td className="px-4 py-3 tabular-nums">{p.quantity}</td>
                        <td className="px-4 py-3 tabular-nums">{p.estimatedCost ? `${p.currency} ${p.estimatedCost.toLocaleString()}` : "—"}</td>
                        <td className="px-4 py-3">{p.vendor || "—"}</td>
                        <td className="px-4 py-3">{dept ?? "—"}</td>
                        <td className="px-4 py-3">{p.neededBy ? fmtDate(p.neededBy) : "—"}</td>
                        <td className="px-4 py-3">
                          <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium", procurementStatusStyles[p.status])}>
                            {PROCUREMENT_STATUS_LABELS[p.status]}
                          </span>
                          {/* Cancelled from finance after it was approved (2026-12-10): why, and the vendor's refund. */}
                          {p.status === "cancelled" && p.cancelledBy === "finance" && (
                            <p className="mt-1 max-w-[14rem] text-xs text-muted-foreground" title={p.cancelReason || undefined}>
                              By finance{p.financeExpenseRef ? ` · ${p.financeExpenseRef}` : ""}
                              {p.financeRefundStatus && PROCUREMENT_REFUND_LABELS[p.financeRefundStatus] ? ` · ${PROCUREMENT_REFUND_LABELS[p.financeRefundStatus]}` : ""}
                              {p.cancelReason && <span className="line-clamp-2 block">{p.cancelReason}</span>}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-1">
                            {/* HR's decision, only while it is actually theirs to make — both kinds (2026-10-23), and never
                                by the one who raised it: another member approves. */}
                            {canApproveProcurement && p.status === "requested" && raisedByMe(p) && (
                              <span className="self-center text-xs text-muted-foreground">Waiting for another member to approve</span>
                            )}
                            {canApproveProcurement && p.status === "requested" && !raisedByMe(p) && (
                              <>
                                <Button size="sm" variant="outline" className="h-7 gap-1 text-emerald-600" disabled={reviewing}
                                  onClick={() => review({ id: p._id, decision: "approve" })}>
                                  <CheckCircle2 className="h-3.5 w-3.5" />{p.kind === "new" ? "To finance" : "Approve"}
                                </Button>
                                <Button size="sm" variant="outline" className="h-7 gap-1 text-red-600" disabled={reviewing}
                                  onClick={() => review({ id: p._id, decision: "reject" })}>
                                  <X className="h-3.5 w-3.5" />Reject
                                </Button>
                              </>
                            )}
                            {/* The way out of "approved": until it is received it is not on the Ledger. */}
                            {canReceive && (p.status === "approved" || p.status === "ordered") && (
                              <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => setReceiveTarget(p)}>
                                <PackageCheck className="h-3.5 w-3.5" />Received
                              </Button>
                            )}
                            {canEditProcurement && p.status === "rejected" && (
                              <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => { setSelectedProc(p); setProcDialogOpen(true); }}>
                                <Undo2 className="h-3.5 w-3.5" />Revise
                              </Button>
                            )}
                            {canEditProcurement && p.status !== "rejected" && !(p.status === "cancelled" && p.cancelledBy === "finance") && (
                              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setSelectedProc(p); setProcDialogOpen(true); }}>
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            {canDeleteProcurement && (
                              <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => setProcDeleteTarget(p)}>
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
        </div>
      ))}

      <AssetDialog open={dialogOpen} onOpenChange={setDialogOpen} asset={selected} />
      <IssueAssetDialog open={!!issueTarget} onOpenChange={(o) => !o && setIssueTarget(null)} asset={issueTarget} />
      <ReturnAssetDialog open={!!returnTarget} onOpenChange={(o) => !o && setReturnTarget(null)} asset={returnTarget} />

      <IssueAssetDialog
        open={bulkOpen} onOpenChange={setBulkOpen} asset={null}
        assets={rows.filter((a) => checked.has(a._id) && a.status === "available")}
        onDone={() => setChecked(new Set())}
      />
      <AssetViewDialog asset={viewTarget} onOpenChange={(o) => !o && setViewTarget(null)} />

      <ProcurementDialog open={procDialogOpen} onOpenChange={setProcDialogOpen} procurement={selectedProc} />
      <ReceiveProcurementDialog procurement={receiveTarget} onClose={() => setReceiveTarget(null)} />
      <ConfirmDialog
        open={!!procDeleteTarget} onOpenChange={(o) => !o && setProcDeleteTarget(null)}
        title="Delete procurement" description="This request will be permanently removed." isPending={deletingProcurement}
        onConfirm={() => procDeleteTarget && removeProcurement(procDeleteTarget._id, { onSuccess: () => setProcDeleteTarget(null) })}
      />

      <ConfirmDialog
        open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete asset" description="This asset and its history will be permanently removed." isPending={deleting}
        onConfirm={() => deleteTarget && remove(deleteTarget._id, { onSuccess: () => setDeleteTarget(null) })}
      />
      <ConfirmDialog
        open={!!retireTarget} onOpenChange={(o) => !o && setRetireTarget(null)}
        title="Retire asset" description="This asset will be marked retired and can no longer be issued." confirmLabel="Retire" isPending={retiring}
        onConfirm={() => retireTarget && retire(retireTarget._id, { onSuccess: () => setRetireTarget(null) })}
      />
    </div>
  );
}
