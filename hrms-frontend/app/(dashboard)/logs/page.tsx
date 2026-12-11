"use client";
import { useState } from "react";
import { Activity, Eye, Loader2, Mail, ScrollText } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Tabs } from "@/components/shared/Tabs";
import { Pagination } from "@/components/shared/Pagination";
import { DateRangeFilter } from "@/components/shared/DateRangeFilter";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader, ResponsiveDialogTitle } from "@/components/ui/responsive-dialog";
import { useAuth } from "@/hooks/useAuth";
import { useActivityAreas, useActivityLog, useEmailLog, useEmailLogEntry, useViewAsLog } from "@/hooks/useLogs";
import { cn } from "@/lib/utils";

/* Logs (2026-12-10): every email HRMS sent, every change made, and "View as". logs:view. */

const ALL = "__all__";
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Dubai" });
const words = (s: string) => s.replace(/_/g, " ").replace(/-/g, " ");

export default function LogsPage() {
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState("activity");
  if (!hasPermission("logs", "view")) {
    return <Card className="p-10 text-center text-sm text-muted-foreground">You don&apos;t have access to the logs.</Card>;
  }
  return (
    <div>
      <PageHeader title="Logs" description="Every change made in HRMS, every email it sent, and every “View as”. Kept for a year." icon={ScrollText} />
      <Tabs tabs={[
        { key: "activity", label: "Activity", icon: Activity },
        { key: "emails", label: "Emails", icon: Mail },
        { key: "viewas", label: "View as", icon: Eye },
      ]} value={tab} onChange={setTab} />
      {tab === "activity" ? <ActivityTab /> : tab === "emails" ? <EmailsTab /> : <ViewAsTab />}
    </div>
  );
}

function usePaging() {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const base: Record<string, string> = { page: String(page), limit: String(limit), ...(range ? { from: range.from, to: range.to } : {}) };
  return { page, setPage, limit, setLimit: (n: number) => { setLimit(n); setPage(1); }, range, setRange: (r: { from: string; to: string } | null) => { setRange(r); setPage(1); }, base };
}

function Loading() {
  return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
}
function Empty({ text }: { text: string }) {
  return <p className="py-14 text-center text-sm text-muted-foreground">{text}</p>;
}

function ActivityTab() {
  const p = usePaging();
  const [search, setSearch] = useState("");
  const [area, setArea] = useState(ALL);
  const [result, setResult] = useState(ALL);
  const { data: areas = [] } = useActivityAreas();
  const params = { ...p.base, ...(search.trim() ? { search: search.trim() } : {}), ...(area !== ALL ? { area } : {}), ...(result !== ALL ? { result } : {}) };
  const { data, isLoading } = useActivityLog(params);
  const rows = data?.data ?? [];
  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <Input placeholder="Search person, action or record…" value={search} onChange={(e) => { setSearch(e.target.value); p.setPage(1); }} className="h-9 min-w-[220px] flex-1" />
        <Select value={area} onValueChange={(v) => { setArea(v); p.setPage(1); }}>
          <SelectTrigger className="h-9 w-[170px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Every area</SelectItem>
            {areas.map((a) => <SelectItem key={a} value={a}>{words(a)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={result} onValueChange={(v) => { setResult(v); p.setPage(1); }}>
          <SelectTrigger className="h-9 w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any result</SelectItem>
            <SelectItem value="ok">Worked</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
          </SelectContent>
        </Select>
        <DateRangeFilter from={p.range?.from} to={p.range?.to} onChange={p.setRange} onClear={() => p.setRange(null)} />
      </Card>
      <Card className="overflow-hidden">
        {isLoading ? <Loading /> : !rows.length ? <Empty text="Nothing logged for these filters." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3 font-medium">When</th>
                  <th className="px-4 py-3 font-medium">Who</th>
                  <th className="px-4 py-3 font-medium">Area</th>
                  <th className="px-4 py-3 font-medium">What</th>
                  <th className="px-4 py-3 font-medium">Result</th>
                  <th className="px-4 py-3 font-medium">From</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r._id} className="border-b border-border/60 last:border-0 align-top">
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">{when(r.createdAt)}</td>
                    <td className="px-4 py-2.5"><p className="font-medium">{r.user?.name ?? "—"}</p><p className="text-[11px] text-muted-foreground">{r.email}</p></td>
                    <td className="px-4 py-2.5 capitalize">{words(r.area)}</td>
                    <td className="px-4 py-2.5">
                      <p className="capitalize">{words(r.action)}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">{r.method} {r.path}</p>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", r.ok ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-red-500/10 text-red-700 dark:text-red-400")}>
                        {r.ok ? "Worked" : `Failed (${r.status})`}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-muted-foreground" title={r.device}>{r.ip || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination pagination={data?.pagination} page={p.page} limit={p.limit} onPageChange={p.setPage} onLimitChange={p.setLimit} label="entries" />
      </Card>
    </div>
  );
}

const EMAIL_STATUS: Record<string, { label: string; cls: string }> = {
  sent: { label: "Sent", cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" },
  failed: { label: "Failed", cls: "bg-red-500/10 text-red-700 dark:text-red-400" },
  not_sent: { label: "Not sent", cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400" },
};

function EmailsTab() {
  const p = usePaging();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(ALL);
  const [openId, setOpenId] = useState<string | null>(null);
  const params = { ...p.base, ...(search.trim() ? { search: search.trim() } : {}), ...(status !== ALL ? { status } : {}) };
  const { data, isLoading } = useEmailLog(params);
  const rows = data?.data ?? [];
  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <Input placeholder="Search recipient or subject…" value={search} onChange={(e) => { setSearch(e.target.value); p.setPage(1); }} className="h-9 min-w-[220px] flex-1" />
        <Select value={status} onValueChange={(v) => { setStatus(v); p.setPage(1); }}>
          <SelectTrigger className="h-9 w-[150px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any status</SelectItem>
            <SelectItem value="sent">Sent</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
            <SelectItem value="not_sent">Not sent</SelectItem>
          </SelectContent>
        </Select>
        <DateRangeFilter from={p.range?.from} to={p.range?.to} onChange={p.setRange} onClear={() => p.setRange(null)} />
      </Card>
      <Card className="overflow-hidden">
        {isLoading ? <Loading /> : !rows.length ? <Empty text="No emails for these filters." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3 font-medium">When</th>
                  <th className="px-4 py-3 font-medium">To</th>
                  <th className="px-4 py-3 font-medium">Subject</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r._id} onClick={() => setOpenId(r._id)} className="cursor-pointer border-b border-border/60 last:border-0 align-top hover:bg-muted/30">
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">{when(r.createdAt)}</td>
                    <td className="px-4 py-2.5">{r.to.join(", ")}</td>
                    <td className="px-4 py-2.5">{r.subject}{r.attachments?.length ? <span className="ml-1 text-[11px] text-muted-foreground">· {r.attachments.length} attachment{r.attachments.length === 1 ? "" : "s"}</span> : null}</td>
                    <td className="px-4 py-2.5">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", EMAIL_STATUS[r.status]?.cls)}>{EMAIL_STATUS[r.status]?.label ?? r.status}</span>
                      {r.reason && r.status !== "sent" && <p className="mt-1 max-w-[260px] text-[11px] text-muted-foreground">{r.reason}</p>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination pagination={data?.pagination} page={p.page} limit={p.limit} onPageChange={p.setPage} onLimitChange={p.setLimit} label="emails" />
      </Card>
      <EmailDialog id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function EmailDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data: e, isLoading } = useEmailLogEntry(id);
  return (
    <ResponsiveDialog open={!!id} onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent desktopClassName="max-w-2xl max-h-[90vh] overflow-y-auto">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>{e?.subject ?? "Email"}</ResponsiveDialogTitle></ResponsiveDialogHeader>
        {isLoading || !e ? <Loading /> : (
          <div className="space-y-3 px-4 pb-4 text-sm sm:px-0">
            <div className="grid grid-cols-[80px_1fr] gap-x-3 gap-y-1 text-xs">
              <span className="text-muted-foreground">To</span><span>{e.to.join(", ")}</span>
              {e.from && <><span className="text-muted-foreground">From</span><span>{e.from}</span></>}
              <span className="text-muted-foreground">When</span><span>{when(e.createdAt)}</span>
              <span className="text-muted-foreground">Status</span><span>{EMAIL_STATUS[e.status]?.label}{e.reason ? ` — ${e.reason}` : ""}</span>
              {!!e.attachments?.length && <><span className="text-muted-foreground">Attached</span><span>{e.attachments.join(", ")}</span></>}
            </div>
            {e.private
              ? <p className="rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground">The text of this email isn&apos;t kept — it held a live link (a password reset).</p>
              : <pre className="whitespace-pre-wrap rounded-xl border border-border bg-muted/30 p-3 font-sans text-sm">{e.text || "(no text)"}</pre>}
          </div>
        )}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

const VIEW_AS: Record<string, string> = { "impersonation.start": "Started viewing as", "impersonation.end": "Stopped viewing as" };

function ViewAsTab() {
  const p = usePaging();
  const { data, isLoading } = useViewAsLog(p.base);
  const rows = data?.data ?? [];
  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <DateRangeFilter from={p.range?.from} to={p.range?.to} onChange={p.setRange} onClear={() => p.setRange(null)} />
      </Card>
      <Card className="overflow-hidden">
        {isLoading ? <Loading /> : !rows.length ? <Empty text="Nobody has used “View as” in this period." /> : (
          <table className="w-full text-sm">
            <tbody>
              {rows.map((r) => (
                <tr key={r._id} className="border-b border-border/60 last:border-0">
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">{when(r.createdAt)}</td>
                  <td className="px-4 py-2.5"><span className="font-medium">{r.actorName}</span> {VIEW_AS[r.action] ?? words(r.action)} <span className="font-medium">{r.targetName ?? ""}</span>{r.detail ? <span className="text-muted-foreground"> · {r.detail}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pagination pagination={data?.pagination} page={p.page} limit={p.limit} onPageChange={p.setPage} onLimitChange={p.setLimit} label="entries" />
      </Card>
    </div>
  );
}
