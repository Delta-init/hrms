"use client";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, Building2, CalendarPlus, Camera, CheckCircle2, Download, FileCode2, FileText, GitCompare, Laptop, ListChecks, Loader2, MapPin, Monitor, Paperclip, ShieldCheck, Trash2, Users, Wifi, X } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Tabs } from "@/components/shared/Tabs";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogFooter, ResponsiveDialogHeader, ResponsiveDialogTitle,
} from "@/components/ui/responsive-dialog";
import { useAuth } from "@/hooks/useAuth";
import {
  useAuditMachines, useAuditPeople, useAuditRound, useAuditRounds, useDeleteRound, useFixIssue, useMissAudit, useMoveAudit,
  useOpenAuditIssues, usePlanRound, useRecordAudit, useAuditCompare, useAttachAuditFiles, useRemoveAuditFile,
  useMyOnsite, useRecordOnsite, useSetCheckers, useScanAudit,
} from "@/hooks/useSecurityAudits";
import { AUDIT_CHECKS, type AuditCheckResult, type AuditCompareLine, type AuditFile, type AuditHeadline, type AuditPart, type SecurityAuditRound, type SecurityAuditRow } from "@/types";
import { cn } from "@/lib/utils";

/* Monthly security audits (2026-12-12): plan a month, audit each machine against the checklist, follow up the failures. */

const ALL = "__all__";
const LABEL = Object.fromEntries(AUDIT_CHECKS.map((c) => [c.key, c.label])) as Record<string, string>;
const PART_CHECKS = (part: AuditPart) => AUDIT_CHECKS.filter((c) => c.part === part);
const checkerName = (u: unknown) => (u && typeof u === "object" ? (u as { name?: string }).name : "") || "";
const checkerId = (u: unknown) => (u && typeof u === "object" ? (u as { _id?: string })._id : typeof u === "string" ? u : "") || "";
const dayLong = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const monthLong = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const todayDubai = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dubai" });

export default function SecurityAuditsPage() {
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState("plan");
  if (!hasPermission("securityAudits", "view")) {
    return <Card className="p-10 text-center text-sm text-muted-foreground">You don&apos;t have access to security audits.</Card>;
  }
  return (
    <div>
      <PageHeader title="Security Audits" description="Every ticked computer checked once a month — the timetable, the checklist and what still needs fixing." icon={ShieldCheck} />
      <Tabs tabs={[
        { key: "plan", label: "Timetable", icon: ListChecks },
        { key: "issues", label: "Open issues", icon: AlertTriangle },
        { key: "machines", label: "Machines", icon: Monitor },
        { key: "onsite", label: "My on-site checks", icon: MapPin },
      ]} value={tab} onChange={setTab} />
      {tab === "plan" ? <TimetableTab /> : tab === "issues" ? <IssuesTab /> : tab === "onsite" ? <MyOnsiteTab /> : <MachinesTab />}
    </div>
  );
}

/* ─────────────────────────── Timetable ─────────────────────────── */

function TimetableTab() {
  const { hasPermission } = useAuth();
  const canPlan = hasPermission("securityAudits", "create");
  const canAudit = hasPermission("securityAudits", "edit");
  const canDelete = hasPermission("securityAudits", "delete");
  const { data: rounds = [], isLoading } = useAuditRounds();
  const [roundId, setRoundId] = useState<string | null>(null);
  useEffect(() => { if (!roundId && rounds.length) setRoundId(rounds[0]!._id); }, [rounds, roundId]);
  const { data, isLoading: loadingRound } = useAuditRound(roundId);
  const [planning, setPlanning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const del = useDeleteRound();
  const [status, setStatus] = useState(ALL);
  const [office, setOffice] = useState(ALL);
  const [search, setSearch] = useState("");
  const [auditingId, setAuditingId] = useState<string | null>(null);
  const [missing, setMissing] = useState<SecurityAuditRow | null>(null);
  const [moving, setMoving] = useState<SecurityAuditRow | null>(null);
  const [editingCheckers, setEditingCheckers] = useState(false);

  const audits = data?.audits ?? [];
  // Looked up from the live list, so a file attached in the dialog shows at once.
  const auditing = auditingId ? audits.find((a) => a._id === auditingId) ?? null : null;
  const offices = useMemo(() => Array.from(new Set(audits.map((a) => a.office))), [audits]);
  const today = todayDubai();
  const shown = audits.filter((a) =>
    (status === ALL || (status === "todo" ? a.status === "scheduled" : status === "late" ? !a.remoteDoneAt && a.date < today : status === "issues" ? a.result === "issues" : a.status === "done"))
    && (office === ALL || a.office === office)
    && (!search.trim() || `${a.assetTag} ${a.assetName} ${a.holderName} ${a.department}`.toLowerCase().includes(search.trim().toLowerCase())));
  const days = useMemo(() => {
    const m = new Map<string, SecurityAuditRow[]>();
    for (const a of shown) m.set(a.date, [...(m.get(a.date) ?? []), a]);
    return Array.from(m.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [shown]);

  const done = audits.filter((a) => a.status === "done").length;
  const issues = audits.filter((a) => a.result === "issues").length;
  const late = audits.filter((a) => !a.remoteDoneAt && a.date < today).length;
  const pct = audits.length ? Math.round((done / audits.length) * 100) : 0;

  const remoteLeft = audits.filter((a) => !a.remoteDoneAt).length;
  const onsiteLeft = audits.filter((a) => !a.onsiteDoneAt).length;
  const exportCsv = () => {
    const head = ["Date", "Time", "Asset tag", "Machine", "Type", "Office", "Room", "Department", "User", "Status", "Remote by", "On site by", "Result", "Failed items", "Auditor", "Notes"];
    const rows = audits.map((a) => [a.date, a.time, a.assetTag, a.assetName, a.kind === "pc" ? "PC" : "Laptop", a.office, a.location, a.department, a.holderName,
      a.status === "done" ? "Done" : "To do", a.remoteByName ?? "", a.onsiteByName ?? "", a.result === "pass" ? "Pass" : a.result === "issues" ? "Issues" : "",
      a.checks.filter((c) => c.result === "fail").map((c) => LABEL[c.key]).join("; "), a.auditorName ?? "", a.notes ?? ""]);
    const csv = [head, ...rows].map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url; link.download = `security-audits-${data?.round.month ?? ""}.csv`; link.click(); URL.revokeObjectURL(url);
  };

  if (isLoading) return <Spinner />;
  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center gap-3 p-4">
        {rounds.length ? (
          <Select value={roundId ?? ""} onValueChange={setRoundId}>
            <SelectTrigger className="h-9 w-[200px]"><SelectValue placeholder="Pick a month" /></SelectTrigger>
            <SelectContent>{rounds.map((r) => <SelectItem key={r._id} value={r._id}>{monthLong(r.month)} · {r.done}/{r.total}</SelectItem>)}</SelectContent>
          </Select>
        ) : <p className="text-sm text-muted-foreground">No month planned yet.</p>}
        <div className="ml-auto flex flex-wrap gap-2">
          <a href="/security-check.ps1" download className="inline-flex h-9 items-center gap-1.5 rounded-md border border-input px-3 text-sm hover:bg-muted"><FileCode2 className="h-4 w-4" />Download check script</a>
          {data && <Button variant="outline" size="sm" onClick={exportCsv}><Download className="h-4 w-4" />Export</Button>}
          {data && canDelete && done === 0 && <Button variant="outline" size="sm" onClick={() => setDeleting(true)}><Trash2 className="h-4 w-4" />Delete plan</Button>}
          {canPlan && <Button size="sm" onClick={() => setPlanning(true)}><CalendarPlus className="h-4 w-4" />Plan month</Button>}
        </div>
      </Card>

      {roundId && (loadingRound || !data ? <Spinner /> : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            <Stat label="Machines" value={audits.length} />
            <Stat label="Done (both parts)" value={`${done} · ${pct}%`} tone="good" />
            <Stat label="Remote left" value={remoteLeft} />
            <Stat label="On-site left" value={onsiteLeft} />
            <Stat label="Overdue" value={late} tone={late ? "bad" : undefined} />
            <Stat label="With issues" value={issues} tone={issues ? "bad" : undefined} />
          </div>
          <p className="text-xs text-muted-foreground">
            {data.round.minutesPerMachine} min a machine · {data.round.perDay} a day at {data.round.slots.slice(0, data.round.perDay).join(", ")} · Auditors:{" "}
            {(data.round.auditors as Array<{ name?: string }>).map((a) => a?.name).filter(Boolean).join(", ") || "—"} · Planned by {data.round.createdByName || "—"}.
            {" "}Whoever uses a machine is told the day before; for a shared one, the office&apos;s on-site checker.
          </p>
          <Card className="flex flex-wrap items-center gap-x-4 gap-y-1.5 p-3 text-xs">
            <span className="flex items-center gap-1.5 font-semibold"><Users className="h-3.5 w-3.5" />On-site checkers</span>
            {offices.map((o) => {
              const c = (data.round.onsiteCheckers ?? []).find((x) => x.office === o);
              return <span key={o}><span className="text-muted-foreground">{o}:</span> {checkerName(c?.user) || <span className="text-amber-600">nobody yet</span>}</span>;
            })}
            {canAudit && <Button size="sm" variant="outline" className="ml-auto h-7" onClick={() => setEditingCheckers(true)}>Change</Button>}
          </Card>
          <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
            <Card className="p-4">
              <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><FileText className="h-4 w-4" />Month report</p>
              <FilesBox kind="round" id={data.round._id} files={data.round.files ?? []} canEdit={canAudit} empty="No report attached for this month." />
            </Card>
            <ComparePanel roundId={data.round._id} />
          </div>
          <Card className="flex flex-wrap items-center gap-3 p-4">
            <Input placeholder="Search tag, machine or person…" value={search} onChange={(e) => setSearch(e.target.value)} className="h-9 min-w-[200px] flex-1" />
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-9 w-[150px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Everything</SelectItem>
                <SelectItem value="todo">To do</SelectItem>
                <SelectItem value="late">Overdue</SelectItem>
                <SelectItem value="done">Done</SelectItem>
                <SelectItem value="issues">With issues</SelectItem>
              </SelectContent>
            </Select>
            <Select value={office} onValueChange={setOffice}>
              <SelectTrigger className="h-9 w-[170px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Every office</SelectItem>
                {offices.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
              </SelectContent>
            </Select>
          </Card>
          {!days.length ? <Card className="py-12 text-center text-sm text-muted-foreground">Nothing for these filters.</Card> : days.map(([day, list]) => (
            <Card key={day} className="overflow-hidden">
              <div className={cn("flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5", day === today && "bg-primary/5")}>
                <p className="font-semibold">{dayLong(day)}{day === today && <span className="ml-2 text-xs font-medium text-primary">Today</span>}</p>
                <p className="text-xs text-muted-foreground">{list.length} machine{list.length === 1 ? "" : "s"} · {Array.from(new Set(list.map((a) => a.office))).join(", ")} · {list.filter((a) => a.status === "done").length} done</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <tbody>
                    {list.map((a) => (
                      <tr key={a._id} className="border-b border-border/60 last:border-0 align-top">
                        <td className="w-16 px-4 py-2.5 font-medium tabular-nums">{a.time}</td>
                        <td className="px-2 py-2.5">
                          <p className="flex items-center gap-1.5 font-medium">{a.kind === "pc" ? <Monitor className="h-3.5 w-3.5 text-muted-foreground" /> : <Laptop className="h-3.5 w-3.5 text-muted-foreground" />}{a.assetTag}{a.inRepair && <span className="text-[11px] font-normal text-amber-600">in repair when planned</span>}</p>
                          <p className="text-xs text-muted-foreground">{a.assetName}</p>
                        </td>
                        <td className="px-2 py-2.5 text-xs"><p>{a.office}{a.location ? ` · ${a.location}` : ""}</p><p className="text-muted-foreground">{a.department || "—"}</p></td>
                        <td className="px-2 py-2.5 text-xs">{a.holderName || "—"}</td>
                        <td className="px-2 py-2.5"><StatusBadge a={a} today={today} />{liveFiles(a.files).length > 0 && <span className="ml-1.5 inline-flex items-center gap-0.5 text-[11px] text-muted-foreground"><Paperclip className="h-3 w-3" />{liveFiles(a.files).length}</span>}{a.moves.length > 0 && <p className="mt-1 text-[11px] text-muted-foreground">Was {a.moves[a.moves.length - 1]!.from} — {a.moves[a.moves.length - 1]!.why}</p>}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right">
                          {canAudit && (
                            <div className="flex justify-end gap-1.5">
                              <Button size="sm" variant={a.remoteDoneAt ? "outline" : "default"} onClick={() => setAuditingId(a._id)}>{a.status === "done" ? "View / redo" : a.remoteDoneAt ? "Open" : "Audit"}</Button>
                              {!a.remoteDoneAt && <Button size="sm" variant="outline" onClick={() => setMissing(a)}>Missed</Button>}
                              {!a.remoteDoneAt && <Button size="sm" variant="ghost" onClick={() => setMoving(a)}>Move</Button>}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ))}
        </>
      ))}

      {planning && <PlanDialog onClose={(id) => { setPlanning(false); if (id) setRoundId(id); }} taken={rounds.map((r) => r.month)} />}
      <AuditDialog audit={auditing} onClose={() => setAuditingId(null)} />
      <MissDialog audit={missing} onClose={() => setMissing(null)} />
      {data && <MoveDialog audit={moving} round={data.round} onClose={() => setMoving(null)} />}
      {data && editingCheckers && <CheckersDialog round={data.round} offices={offices} onClose={() => setEditingCheckers(false)} />}
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title="Delete this plan?" confirmLabel="Delete plan"
        description="Nothing in it has been audited yet. The whole month's timetable goes; you can plan the month again."
        isPending={del.isPending} onConfirm={() => del.mutate(roundId!, { onSuccess: () => { setDeleting(false); setRoundId(null); } })} />
    </div>
  );
}

function StatusBadge({ a, today }: { a: SecurityAuditRow; today: string }) {
  if (a.status === "done") {
    const open = a.checks.filter((c) => c.result === "fail" && !c.fixedAt).length;
    return a.result === "pass"
      ? <Pill cls="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">Passed</Pill>
      : <Pill cls="bg-red-500/10 text-red-700 dark:text-red-400">{open ? `Issues · ${open} open` : "Issues · all fixed"}</Pill>;
  }
  const parts = (
    <span className="mt-1 flex gap-1.5 text-[11px] text-muted-foreground">
      <span className={a.remoteDoneAt ? "text-emerald-700" : ""}><Wifi className="mr-0.5 inline h-3 w-3" />Remote {a.remoteDoneAt ? "✓" : "–"}</span>
      <span className={a.onsiteDoneAt ? "text-emerald-700" : ""}><MapPin className="mr-0.5 inline h-3 w-3" />On site {a.onsiteDoneAt ? "✓" : "–"}</span>
    </span>
  );
  const open = a.checks.filter((c) => c.result === "fail" && !c.fixedAt).length;
  return (
    <span className="inline-flex flex-col items-start">
      {open ? <Pill cls="bg-red-500/10 text-red-700 dark:text-red-400">Issues · {open} open</Pill>
        : a.date < today && !a.remoteDoneAt ? <Pill cls="bg-amber-500/10 text-amber-700 dark:text-amber-400">Overdue</Pill>
        : <Pill cls="bg-muted text-muted-foreground">{a.remoteDoneAt || a.onsiteDoneAt ? "Part done" : "To do"}</Pill>}
      {parts}
    </span>
  );
}
const Pill = ({ cls, children }: { cls: string; children: React.ReactNode }) => <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", cls)}>{children}</span>;
const Stat = ({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "good" | "bad" }) => (
  <Card className="p-3"><p className="text-xs text-muted-foreground">{label}</p><p className={cn("text-lg font-semibold", tone === "good" && "text-emerald-600", tone === "bad" && "text-red-600")}>{value}</p></Card>
);
const Spinner = () => <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

/* ─────────────────────────── Plan a month ─────────────────────────── */

function firstWorkingDayOfNextFreeMonth(taken: string[]) {
  const d = new Date(); d.setUTCDate(1);
  for (let i = 0; i < 24; i++) {
    d.setUTCMonth(d.getUTCMonth() + (i === 0 && new Date().getUTCDate() > 1 ? 1 : i === 0 ? 0 : 1));
    const m = d.toISOString().slice(0, 7);
    if (taken.includes(m)) continue;
    const x = new Date(`${m}-01T00:00:00Z`);
    while (x.getUTCDay() === 0 || x.getUTCDay() === 6) x.setUTCDate(x.getUTCDate() + 1);
    return x.toISOString().slice(0, 10);
  }
  return "";
}

function PlanDialog({ onClose, taken }: { onClose: (roundId?: string) => void; taken: string[] }) {
  const { data: m, isLoading } = useAuditMachines();
  const { data: people = [] } = useAuditPeople(true);
  const plan = usePlanRound();
  const [startDate, setStartDate] = useState(() => firstWorkingDayOfNextFreeMonth(taken));
  const [minutes, setMinutes] = useState(30);
  const [perDay, setPerDay] = useState(8);
  const [slots, setSlots] = useState("10:00, 10:30, 11:00, 11:30, 14:00, 14:30, 15:00, 15:30");
  const [holidays, setHolidays] = useState("");
  const [auditors, setAuditors] = useState<string[]>([]);
  const [who, setWho] = useState("");
  const [checkers, setCheckers] = useState<Record<string, string>>({});
  const planOffices = useMemo(() => Array.from(new Set((m?.machines ?? []).map((x) => x.office))).sort(), [m]);
  const slotList = slots.split(/[,\s]+/).filter(Boolean);
  const days = useMemo(() => {
    if (!m || perDay < 1) return 0;
    const live = m.machines.filter((x) => !x.inRepair);
    const offices = Array.from(new Set(live.map((x) => x.office)));
    return offices.reduce((s, o) => s + Math.ceil(live.filter((x) => x.office === o).length / perDay), 0) + Math.ceil(m.inRepair / perDay);
  }, [m, perDay]);
  const submit = () => plan.mutate(
    { startDate, minutesPerMachine: minutes, perDay, slots: slotList, holidays: holidays.split(/[,\s]+/).filter(Boolean), auditors,
      onsiteCheckers: Object.entries(checkers).filter(([, u]) => u).map(([office, user]) => ({ office, user })) },
    { onSuccess: (r) => onClose((r as { round?: { _id: string } } | undefined)?.round?._id) });
  const shownPeople = people.filter((p) => !who.trim() || `${p.name} ${p.email}`.toLowerCase().includes(who.trim().toLowerCase())).slice(0, 40);
  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent desktopClassName="max-w-xl max-h-[92vh] overflow-y-auto">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>Plan a month of security audits</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <div className="space-y-4 px-4 sm:px-0">
          <div className="rounded-xl bg-muted/50 p-3 text-sm">
            {isLoading || !m ? <Loader2 className="h-4 w-4 animate-spin" /> : m.machines.length === 0
              ? <p>No machines are ticked yet. Open an asset and switch on <b>Include in monthly security audit</b>.</p>
              : <p><b>{m.machines.length}</b> machines — {m.pcs} PCs, {m.laptops} laptops{m.inRepair ? `, ${m.inRepair} in repair (planned last)` : ""}. About <b>{days}</b> working days, {(m.machines.length * minutes / 60).toLocaleString("en-GB", { maximumFractionDigits: 1 })} hours. PCs go first, office by office.</p>}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5"><Label>First day</Label><Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>Minutes a machine</Label><Input type="number" min={5} max={240} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} /></div>
            <div className="space-y-1.5"><Label>Machines a day</Label><Input type="number" min={1} max={slotList.length} value={perDay} onChange={(e) => setPerDay(Number(e.target.value))} /></div>
          </div>
          <div className="space-y-1.5"><Label>Start times</Label><Input value={slots} onChange={(e) => setSlots(e.target.value)} /><p className="text-xs text-muted-foreground">The first {perDay} are used each day. Weekends are skipped.</p></div>
          <div className="space-y-1.5"><Label>Holidays to skip</Label><Input placeholder="e.g. 2027-03-20, 2027-03-21" value={holidays} onChange={(e) => setHolidays(e.target.value)} /></div>
          <div className="space-y-1.5">
            <Label>Who audits (gets the morning list)</Label>
            <Input placeholder="Search people…" value={who} onChange={(e) => setWho(e.target.value)} />
            <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
              {shownPeople.map((p) => (
                <label key={p._id} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={auditors.includes(p._id)} onCheckedChange={(c) => setAuditors((xs) => c ? [...xs, p._id] : xs.filter((x) => x !== p._id))} />
                  {p.name} <span className="text-xs text-muted-foreground">{p.email}</span>
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{auditors.length ? `${auditors.length} picked.` : "None picked — you'll be the auditor."}</p>
          </div>
          <div className="space-y-1.5">
            <Label>On-site checker for each office</Label>
            <p className="text-xs text-muted-foreground">Someone in the office who checks each machine&apos;s sticker and condition with a photo, any day that month, and switches shared PCs on for the remote check. Can be set later.</p>
            <CheckerPickers offices={planOffices} people={people} value={checkers} onChange={setCheckers} />
          </div>
        </div>
        <ResponsiveDialogFooter>
          <Button variant="outline" onClick={() => onClose()}>Cancel</Button>
          <Button disabled={plan.isPending || !startDate || !m?.machines.length} onClick={submit}>{plan.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Plan the month</Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/* ─────────────────────────── The audit itself ─────────────────────────── */

function AuditDialog({ audit, onClose }: { audit: SecurityAuditRow | null; onClose: () => void }) {
  const [part, setPart] = useState<AuditPart>("remote");
  useEffect(() => { if (audit) setPart(audit.remoteDoneAt && !audit.onsiteDoneAt ? "onsite" : "remote"); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [audit?._id]);
  if (!audit) return null;
  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent desktopClassName="max-w-2xl max-h-[92vh] overflow-y-auto">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{audit.assetTag} · {audit.assetName}</ResponsiveDialogTitle>
          <p className="text-sm text-muted-foreground">{audit.office}{audit.location ? ` · ${audit.location}` : ""} · {audit.holderName || "no named user"} · {dayLong(audit.date)} {audit.time}</p>
        </ResponsiveDialogHeader>
        <div className="space-y-3 px-4 sm:px-0">
          <div className="flex gap-1.5">
            {(["remote", "onsite"] as const).map((p) => {
              const doneBy = p === "remote" ? audit.remoteByName : audit.onsiteByName;
              const isDone = p === "remote" ? audit.remoteDoneAt : audit.onsiteDoneAt;
              return (
                <button key={p} type="button" onClick={() => setPart(p)}
                  className={cn("flex-1 rounded-lg border px-3 py-2 text-left text-sm", part === p ? "border-primary bg-primary/5" : "border-border hover:bg-muted")}>
                  <p className="flex items-center gap-1.5 font-medium">{p === "remote" ? <Wifi className="h-4 w-4" /> : <MapPin className="h-4 w-4" />}{p === "remote" ? "Remote checks (8)" : "On-site checks (2)"}</p>
                  <p className="text-[11px] text-muted-foreground">{isDone ? `Done by ${doneBy}` : p === "remote" ? "Over a remote session, at the booked time" : "In the office, any day this month"}</p>
                </button>
              );
            })}
          </div>
          {part === "remote" ? <RemoteForm key={audit._id} audit={audit} onDone={onClose} /> : <OnsiteForm key={audit._id} audit={audit} onDone={onClose} />}
          <div className="space-y-1.5 border-t border-border pt-3">
            <Label>Documents</Label>
            <FilesBox kind="audit" id={audit._id} files={audit.files ?? []} canEdit empty="Nothing attached — add the audit report or screenshots." />
          </div>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

type CheckState = Record<string, { result?: AuditCheckResult; note: string }>;
const initChecks = (audit: SecurityAuditRow, part: AuditPart): CheckState =>
  Object.fromEntries(PART_CHECKS(part).map((c) => {
    const old = audit.checks.find((x) => x.key === c.key);
    return [c.key, { result: old?.result, note: old?.note ?? "" }];
  }));

function CheckRows({ part, checks, set, audit, hints }: { part: AuditPart; checks: CheckState; set: (k: string, v: Partial<{ result: AuditCheckResult; note: string }>) => void; audit: SecurityAuditRow; hints?: Record<string, string> }) {
  return (
    <>
      {PART_CHECKS(part).map((c) => {
        const v = checks[c.key];
        const old = audit.checks.find((x) => x.key === c.key);
        return (
          <div key={c.key} className={cn("rounded-xl border border-border p-3", v?.result === "fail" && "border-red-500/40 bg-red-500/5")}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">{c.label}</p>
              <div className="flex gap-1">
                {(["pass", "fail", "na"] as const).map((r) => (
                  <button key={r} type="button" onClick={() => set(c.key, { result: r })}
                    className={cn("rounded-lg border px-3 py-1 text-xs font-medium", v?.result === r
                      ? r === "pass" ? "border-emerald-600 bg-emerald-600 text-white" : r === "fail" ? "border-red-600 bg-red-600 text-white" : "border-foreground bg-foreground text-background"
                      : "border-border text-muted-foreground hover:bg-muted")}>
                    {r === "pass" ? "Pass" : r === "fail" ? "Fail" : "N/A"}
                  </button>
                ))}
              </div>
            </div>
            {hints?.[c.key] && <p className="mt-1 text-[11px] text-muted-foreground">Script: {hints[c.key]}</p>}
            {(v?.result === "fail" || v?.note) && <Input className="mt-2 h-8 text-sm" placeholder={v?.result === "fail" ? "What's wrong?" : "Note"} value={v?.note ?? ""} onChange={(e) => set(c.key, { note: e.target.value })} />}
            {old?.fixedAt && <p className="mt-1 text-[11px] text-emerald-700">Fixed by {old.fixedByName}{old.fixedNote ? ` — ${old.fixedNote}` : ""}</p>}
          </div>
        );
      })}
    </>
  );
}

function RemoteForm({ audit, onDone }: { audit: SecurityAuditRow; onDone: () => void }) {
  const record = useRecordAudit();
  const scan = useScanAudit();
  const [checks, setChecks] = useState<CheckState>(() => initChecks(audit, "remote"));
  const [notes, setNotes] = useState(audit.notes ?? "");
  const [showSoftware, setShowSoftware] = useState(false);
  const set = (key: string, v: Partial<{ result: AuditCheckResult; note: string }>) => setChecks((s) => ({ ...s, [key]: { ...s[key]!, ...v } }));
  const sc = audit.scan;
  const hints = Object.fromEntries((sc?.suggestions ?? []).map((x) => [x.key, x.why]));
  const readFile = async (f: File) => {
    let report: unknown;
    try { report = JSON.parse((await f.text()).replace(/^﻿/, "")); } catch { alert("That file isn't a check-script report (.json)."); return; }
    scan.mutate({ id: audit._id, report, fileName: f.name }, {
      onSuccess: (row) => {
        // Fill in what the script could decide, where nothing is marked yet; the auditor still looks it over.
        setChecks((s) => {
          const next = { ...s };
          for (const x of (row as SecurityAuditRow | undefined)?.scan?.suggestions ?? []) if (x.result && next[x.key] && !next[x.key]!.result) next[x.key] = { result: x.result, note: x.result === "fail" ? x.why : next[x.key]!.note };
          return next;
        });
      },
    });
  };
  const open = PART_CHECKS("remote").filter((c) => !checks[c.key]?.result).length;
  const fails = PART_CHECKS("remote").filter((c) => checks[c.key]?.result === "fail").length;
  const save = () => record.mutate({ id: audit._id, part: "remote", notes, checks: PART_CHECKS("remote").map((c) => ({ key: c.key, result: checks[c.key]!.result!, note: checks[c.key]!.note })) }, { onSuccess: onDone });
  return (
    <div className="space-y-2">
      <div className="rounded-xl border border-dashed border-border p-3 text-sm">
        <p className="flex items-center gap-1.5 font-medium"><FileCode2 className="h-4 w-4" />Check script report</p>
        <p className="mt-0.5 text-xs text-muted-foreground">In the remote session run <a href="/security-check.ps1" download className="text-primary underline">security-check.ps1</a> on the PC (right-click → Run with PowerShell; as administrator if you can). Attach the <b>HRMS-security-check-….json</b> it leaves on the Desktop — the checks it can decide are filled in for you to look over.</p>
        <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-muted">
          {scan.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}Attach report
          <input type="file" accept=".json,application/json" className="hidden" disabled={scan.isPending} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void readFile(f); }} />
        </label>
        {sc?.at && (
          <div className="mt-2 space-y-1 text-xs">
            <p>Read {new Date(sc.at).toLocaleString("en-GB", { timeZone: "Asia/Dubai", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} from <b>{sc.computerName || "?"}</b>.</p>
            <p>Serial on the PC: <b>{sc.serial || "—"}</b> · in HRMS: <b>{sc.serialOnRecord || "not recorded"}</b>{" "}
              {sc.serialMatches === true ? <span className="text-emerald-700">match</span> : sc.serialMatches === false ? <span className="font-medium text-red-600">don&apos;t match — check the asset</span> : null}</p>
            {!!sc.lists?.admins?.length && <p>Admin accounts: {sc.lists.admins.join(", ")}</p>}
            {!!sc.lists?.software?.length && (
              <div>
                <button type="button" className="text-primary underline" onClick={() => setShowSoftware((x) => !x)}>{showSoftware ? "Hide" : "Show"} {sc.lists.software.length} installed programs</button>
                {showSoftware && <div className="mt-1 max-h-40 overflow-y-auto rounded border border-border p-2 text-[11px] leading-5">{sc.lists.software.join(" · ")}</div>}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="flex justify-end">
        <Button size="sm" variant="outline" onClick={() => PART_CHECKS("remote").forEach((c) => !checks[c.key]?.result && set(c.key, { result: "pass" }))}><CheckCircle2 className="h-4 w-4" />Rest all pass</Button>
      </div>
      <CheckRows part="remote" checks={checks} set={set} audit={audit} hints={hints} />
      <div className="space-y-1.5 pt-1"><Label>Notes</Label><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything else seen" /></div>
      {audit.remoteDoneAt && <p className="text-xs text-muted-foreground">Remote part done by {audit.remoteByName} — saving again replaces it; documents stay.</p>}
      <div className="flex justify-end">
        <Button disabled={open > 0 || record.isPending} onClick={save}>
          {record.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          {open > 0 ? `${open} item${open === 1 ? "" : "s"} left` : fails ? `Save remote — ${fails} issue${fails === 1 ? "" : "s"}` : "Save remote — passed"}
        </Button>
      </div>
    </div>
  );
}

/** The on-site part: sticker, condition and a photo. Used in the audit window and on "My on-site checks". */
function OnsiteForm({ audit, onDone }: { audit: SecurityAuditRow; onDone?: () => void }) {
  const save = useRecordOnsite();
  const [checks, setChecks] = useState<CheckState>(() => initChecks(audit, "onsite"));
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const set = (key: string, v: Partial<{ result: AuditCheckResult; note: string }>) => setChecks((s) => ({ ...s, [key]: { ...s[key]!, ...v } }));
  const hasPhoto = photos.length > 0 || liveFiles(audit.files).length > 0;
  const open = PART_CHECKS("onsite").filter((c) => !checks[c.key]?.result).length;
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">Asset tag on the machine: <b>{audit.assetTag}</b>. Check the sticker is there and matches, look the machine over, and take a photo.</p>
      <CheckRows part="onsite" checks={checks} set={set} audit={audit} />
      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted">
        <Camera className="h-3.5 w-3.5" />{photos.length ? `${photos.length} photo${photos.length === 1 ? "" : "s"} picked` : "Add photo(s)"}
        <input type="file" multiple accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={(e) => { setPhotos(Array.from(e.target.files ?? []).slice(0, 5)); e.target.value = ""; }} />
      </label>
      <Input className="h-8 text-sm" placeholder="Note (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
      {audit.onsiteDoneAt && <p className="text-xs text-muted-foreground">On-site part done by {audit.onsiteByName} — saving again replaces it.</p>}
      <div className="flex justify-end">
        <Button size="sm" disabled={open > 0 || !hasPhoto || save.isPending}
          onClick={() => save.mutate({ id: audit._id, notes, photos, checks: PART_CHECKS("onsite").map((c) => ({ key: c.key, result: checks[c.key]!.result!, note: checks[c.key]!.note })) }, { onSuccess: () => { setPhotos([]); onDone?.(); } })}>
          {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          {open > 0 ? `${open} item${open === 1 ? "" : "s"} left` : !hasPhoto ? "Add a photo" : "Save on-site check"}
        </Button>
      </div>
    </div>
  );
}

/* ─────────────────────────── On-site checkers ─────────────────────────── */

function CheckerPickers({ offices, people, value, onChange }: { offices: string[]; people: Array<{ _id: string; name: string; email: string }>; value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const NONE = "__none__";
  return (
    <div className="space-y-1.5">
      {offices.map((o) => (
        <div key={o} className="flex items-center gap-2">
          <span className="flex w-36 shrink-0 items-center gap-1.5 truncate text-sm"><Building2 className="h-3.5 w-3.5 text-muted-foreground" />{o}</span>
          <Select value={value[o] || NONE} onValueChange={(u) => onChange({ ...value, [o]: u === NONE ? "" : u })}>
            <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Nobody yet</SelectItem>
              {people.map((p) => <SelectItem key={p._id} value={p._id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      ))}
    </div>
  );
}

function CheckersDialog({ round, offices, onClose }: { round: SecurityAuditRound; offices: string[]; onClose: () => void }) {
  const { data: people = [] } = useAuditPeople(true);
  const saveCheckers = useSetCheckers();
  const [value, setValue] = useState<Record<string, string>>(() => Object.fromEntries((round.onsiteCheckers ?? []).map((c) => [c.office, checkerId(c.user)])));
  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent desktopClassName="max-w-lg">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>On-site checkers — {monthLong(round.month)}</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <div className="space-y-2 px-4 sm:px-0">
          <p className="text-xs text-muted-foreground">Each one gets their office&apos;s list on the first day and every Monday while anything is left, does the sticker/condition/photo check from <b>My on-site checks</b>, and is asked to switch shared PCs on the day before their remote check. They need view access to Security Audits.</p>
          <CheckerPickers offices={[...offices].sort()} people={people} value={value} onChange={setValue} />
        </div>
        <ResponsiveDialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={saveCheckers.isPending} onClick={() => saveCheckers.mutate({ roundId: round._id, onsiteCheckers: Object.entries(value).filter(([, u]) => u).map(([office, user]) => ({ office, user })) }, { onSuccess: onClose })}>
            {saveCheckers.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/* ─────────────────────────── My on-site checks ─────────────────────────── */

function MyOnsiteTab() {
  const { data = [], isLoading } = useMyOnsite();
  const [openId, setOpenId] = useState<string | null>(null);
  if (isLoading) return <Spinner />;
  if (!data.length) return <Card className="py-14 text-center text-sm text-muted-foreground">You aren&apos;t an on-site checker for any office.</Card>;
  return (
    <div className="space-y-4">
      {data.map((r) => {
        const left = r.audits.filter((a) => !a.onsiteDoneAt);
        const doneList = r.audits.filter((a) => a.onsiteDoneAt);
        return (
          <Card key={r.roundId} className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
              <p className="font-semibold">{monthLong(r.month)} · {r.offices.join(", ")}</p>
              <p className="text-xs text-muted-foreground">{left.length} left · {doneList.length} done</p>
            </div>
            <div className="divide-y divide-border/60">
              {[...left, ...doneList].map((a) => (
                <div key={a._id} className="px-4 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="flex items-center gap-1.5 text-sm font-medium">{a.kind === "pc" ? <Monitor className="h-3.5 w-3.5 text-muted-foreground" /> : <Laptop className="h-3.5 w-3.5 text-muted-foreground" />}{a.assetTag}
                        {a.onsiteDoneAt && <span className="text-[11px] font-normal text-emerald-700">done by {a.onsiteByName}</span>}</p>
                      <p className="text-xs text-muted-foreground">{a.assetName} · {a.office}{a.location ? ` · ${a.location}` : ""} · {a.holderName || "shared"} · remote check {dayLong(a.date)} {a.time}</p>
                    </div>
                    <Button size="sm" variant={a.onsiteDoneAt ? "outline" : "default"} onClick={() => setOpenId(openId === a._id ? null : a._id)}>{openId === a._id ? "Close" : a.onsiteDoneAt ? "Redo" : "Check"}</Button>
                  </div>
                  {openId === a._id && <div className="mt-2 rounded-xl bg-muted/30 p-3"><OnsiteForm audit={a} onDone={() => setOpenId(null)} /></div>}
                </div>
              ))}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function MissDialog({ audit, onClose }: { audit: SecurityAuditRow | null; onClose: () => void }) {
  const miss = useMissAudit();
  const [why, setWhy] = useState("");
  useEffect(() => setWhy(""), [audit]);
  if (!audit) return null;
  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent desktopClassName="max-w-md">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>Couldn&apos;t audit {audit.assetTag}</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <div className="space-y-2 px-4 sm:px-0">
          <p className="text-sm text-muted-foreground">It moves to the first free slot from tomorrow, and its user is told again the day before.</p>
          <Textarea rows={3} placeholder="Why — e.g. user on leave, machine off" value={why} onChange={(e) => setWhy(e.target.value)} />
        </div>
        <ResponsiveDialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!why.trim() || miss.isPending} onClick={() => miss.mutate({ id: audit._id, why }, { onSuccess: onClose })}>{miss.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Rebook</Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function MoveDialog({ audit, round, onClose }: { audit: SecurityAuditRow | null; round: SecurityAuditRound; onClose: () => void }) {
  const move = useMoveAudit();
  const [date, setDate] = useState(""); const [time, setTime] = useState(""); const [why, setWhy] = useState("");
  useEffect(() => { if (audit) { setDate(audit.date); setTime(audit.time); setWhy(""); } }, [audit]);
  if (!audit) return null;
  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent desktopClassName="max-w-md">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>Move {audit.assetTag}</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <div className="grid gap-3 px-4 sm:grid-cols-2 sm:px-0">
          <div className="space-y-1.5"><Label>Date</Label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="space-y-1.5"><Label>Time</Label>
            <Select value={time} onValueChange={setTime}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{round.slots.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2"><Label>Why</Label><Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Optional" /></div>
        </div>
        <ResponsiveDialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={move.isPending || !date || !time} onClick={() => move.mutate({ id: audit._id, date, time, why }, { onSuccess: onClose })}>{move.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Move</Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/* ─────────────────────────── Open issues ─────────────────────────── */

function IssuesTab() {
  const { hasPermission } = useAuth();
  const canFix = hasPermission("securityAudits", "edit");
  const { data = [], isLoading } = useOpenAuditIssues();
  const fix = useFixIssue();
  const [fixing, setFixing] = useState<{ id: string; key: string; tag: string } | null>(null);
  const [note, setNote] = useState("");
  const rows = data.flatMap((a) => a.checks.filter((c) => c.result === "fail" && !c.fixedAt).map((c) => ({ a, c })));
  if (isLoading) return <Spinner />;
  return (
    <Card className="overflow-hidden">
      {!rows.length ? <p className="py-14 text-center text-sm text-muted-foreground">Nothing open — every failed item has been fixed.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead><tr className="border-b border-border bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-3 font-medium">Machine</th><th className="px-4 py-3 font-medium">Problem</th><th className="px-4 py-3 font-medium">Found</th><th className="px-4 py-3" />
            </tr></thead>
            <tbody>
              {rows.map(({ a, c }) => (
                <tr key={`${a._id}-${c.key}`} className="border-b border-border/60 last:border-0 align-top">
                  <td className="px-4 py-2.5"><p className="font-medium">{a.assetTag}</p><p className="text-xs text-muted-foreground">{a.office} · {a.holderName || a.department || "—"}</p></td>
                  <td className="px-4 py-2.5"><p>{LABEL[c.key]}</p>{c.note && <p className="text-xs text-muted-foreground">{c.note}</p>}</td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground">{dayLong(a.date)} · {a.auditorName}</td>
                  <td className="px-4 py-2.5 text-right">{canFix && <Button size="sm" variant="outline" onClick={() => { setFixing({ id: a._id, key: c.key, tag: a.assetTag }); setNote(""); }}>Mark fixed</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {fixing && (
        <ResponsiveDialog open onOpenChange={(o) => !o && setFixing(null)}>
          <ResponsiveDialogContent desktopClassName="max-w-md">
            <ResponsiveDialogHeader><ResponsiveDialogTitle>{fixing.tag}: {LABEL[fixing.key]}</ResponsiveDialogTitle></ResponsiveDialogHeader>
            <div className="px-4 sm:px-0"><Textarea rows={3} placeholder="What was done" value={note} onChange={(e) => setNote(e.target.value)} /></div>
            <ResponsiveDialogFooter>
              <Button variant="outline" onClick={() => setFixing(null)}>Cancel</Button>
              <Button disabled={fix.isPending} onClick={() => fix.mutate({ id: fixing.id, key: fixing.key, note }, { onSuccess: () => setFixing(null) })}>{fix.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Mark fixed</Button>
            </ResponsiveDialogFooter>
          </ResponsiveDialogContent>
        </ResponsiveDialog>
      )}
    </Card>
  );
}

/* ─────────────────────────── Machines ─────────────────────────── */

function MachinesTab() {
  const { data, isLoading } = useAuditMachines();
  if (isLoading || !data) return <Spinner />;
  return (
    <Card className="overflow-hidden">
      <p className="border-b border-border px-4 py-3 text-sm text-muted-foreground">
        {data.machines.length} machines in the audit — {data.pcs} PCs, {data.laptops} laptops. Add or take one out with <b>Include in monthly security audit</b> on the asset.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <tbody>
            {[...data.machines].sort((a, b) => a.office.localeCompare(b.office) || a.assetTag.localeCompare(b.assetTag, undefined, { numeric: true })).map((m) => (
              <tr key={m.assetTag} className="border-b border-border/60 last:border-0">
                <td className="px-4 py-2"><span className="font-medium">{m.assetTag}</span> <span className="text-xs text-muted-foreground">{m.assetName}</span></td>
                <td className="px-4 py-2 text-xs">{m.kind === "pc" ? "PC" : "Laptop"}{m.inRepair ? " · in repair" : ""}</td>
                <td className="px-4 py-2 text-xs">{m.office}</td>
                <td className="px-4 py-2 text-xs">{m.department || "—"}</td>
                <td className="px-4 py-2 text-xs">{m.holderName || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ─────────────────────────── Documents (2026-12-12) ─────────────────────────── */

const liveFiles = (files?: AuditFile[]) => (files ?? []).filter((f) => !f.removedAt);
const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

function FilesBox({ kind, id, files, canEdit, empty }: { kind: "audit" | "round"; id: string; files: AuditFile[]; canEdit: boolean; empty: string }) {
  const attach = useAttachAuditFiles();
  const remove = useRemoveAuditFile();
  const live = liveFiles(files);
  const gone = files.filter((f) => f.removedAt);
  const fmt = (d?: string | null) => d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Dubai" }) : "";
  return (
    <div className="space-y-2">
      {!live.length ? <p className="text-xs text-muted-foreground">{empty}</p> : (
        <ul className="space-y-1">
          {live.map((f) => (
            <li key={f.key} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-1.5 text-sm">
              <a href={f.url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1.5 text-primary hover:underline"><FileText className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{f.name}</span></a>
              <span className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
                {f.byName} · {fmt(f.at)}
                {canEdit && <button type="button" title="Remove" disabled={remove.isPending} onClick={() => remove.mutate({ kind, id, key: f.key })} className="rounded p-0.5 hover:bg-muted"><X className="h-3.5 w-3.5" /></button>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {gone.length > 0 && <p className="text-[11px] text-muted-foreground">Removed: {gone.map((f) => `${f.name} (${f.removedByName}, ${fmt(f.removedAt)})`).join(" · ")}</p>}
      {canEdit && live.length < 10 && (
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted">
          {attach.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}
          Attach PDF or photos (max {10 - live.length}, 10 MB each)
          <input type="file" multiple accept={ACCEPT} className="hidden" disabled={attach.isPending}
            onChange={(e) => { const picked = Array.from(e.target.files ?? []); e.target.value = ""; if (picked.length) attach.mutate({ kind, id, files: picked.slice(0, 10 - live.length) }); }} />
        </label>
      )}
    </div>
  );
}

/* ─────────────────────────── This month against last (2026-12-12) ─────────────────────────── */

function Delta({ now, before, goodWhenUp }: { now: number; before: number; goodWhenUp: boolean }) {
  const d = now - before;
  if (!d) return <span className="text-[11px] text-muted-foreground">same</span>;
  const good = goodWhenUp ? d > 0 : d < 0;
  return <span className={cn("inline-flex items-center text-[11px] font-medium", good ? "text-emerald-600" : "text-red-600")}>{d > 0 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}{Math.abs(d)}</span>;
}
const pctOf = (h?: AuditHeadline | null) => h && h.done ? Math.round((h.passed / h.done) * 100) : 0;

function ComparePanel({ roundId }: { roundId: string }) {
  const { data: c, isLoading } = useAuditCompare(roundId);
  const [open, setOpen] = useState<string | null>(null);
  if (isLoading || !c) return <Card className="p-4"><Spinner /></Card>;
  if (!c.previousMonth || !c.headline.before) {
    return <Card className="p-4"><p className="mb-1 flex items-center gap-1.5 text-sm font-semibold"><GitCompare className="h-4 w-4" />Compared with last month</p><p className="text-sm text-muted-foreground">This is the first month planned — next month is compared with this one.</p></Card>;
  }
  const n = c.headline.now, b = c.headline.before;
  const groups: Array<[string, string, AuditCompareLine[], string]> = [
    ["new", "New problems", c.machines.newProblems, "Passed last month, issues now"],
    ["fixed", "Fixed since last month", c.machines.fixed, "Issues last month, passed now"],
    ["still", "Still failing", c.machines.stillFailing, "The same item failed both months"],
    ["todo", "Not audited yet", c.machines.notAuditedYet, "Planned this month, not done"],
    ["added", "New this month", c.machines.newThisMonth, "Not in last month's plan"],
    ["gone", "Gone since last month", c.machines.goneSinceLastMonth, "In last month's plan, not in this one"],
  ];
  const exportCsv = () => {
    const rows: string[][] = [["Section", "Item", monthLong(c.month), monthLong(c.previousMonth!), "Change"]];
    const hl: Array<[string, number, number]> = [["Machines", n.total, b.total], ["Audited", n.done, b.done], ["Passed", n.passed, b.passed], ["With issues", n.issues, b.issues], ["Pass rate %", pctOf(n), pctOf(b)]];
    hl.forEach(([k, x, y]) => rows.push(["Headline", k, String(x), String(y), String(x - y)]));
    c.perCheck.forEach((p) => rows.push(["Machines failing", p.label, String(p.now), String(p.before), String(p.now - p.before)]));
    c.perOffice.forEach((o) => rows.push(["Pass rate % by office", o.office, String(pctOf(o.now)), String(pctOf(o.before)), String(pctOf(o.now) - pctOf(o.before))]));
    groups.forEach(([, label, list]) => list.forEach((m) => rows.push([label, `${m.assetTag} ${m.assetName}`, m.items.join("; "), m.office, m.holderName])));
    const csv = rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const link = document.createElement("a"); link.href = url; link.download = `security-audits-${c.month}-vs-${c.previousMonth}.csv`; link.click(); URL.revokeObjectURL(url);
  };
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold"><GitCompare className="h-4 w-4" />{monthLong(c.month)} against {monthLong(c.previousMonth)}</p>
        <Button size="sm" variant="outline" onClick={exportCsv}><Download className="h-4 w-4" />Export</Button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {([["Audited", n.done, b.done, true], ["Passed", n.passed, b.passed, true], ["With issues", n.issues, b.issues, false], ["Pass rate %", pctOf(n), pctOf(b), true]] as Array<[string, number, number, boolean]>).map(([k, x, y, up]) => (
          <div key={k} className="rounded-lg bg-muted/40 p-2">
            <p className="text-[11px] text-muted-foreground">{k}</p>
            <p className="flex items-baseline gap-1.5"><span className="text-base font-semibold">{x}</span><span className="text-[11px] text-muted-foreground">was {y}</span><Delta now={x} before={y} goodWhenUp={up} /></p>
          </div>
        ))}
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">Machines failing each item</p>
          <table className="w-full text-xs"><tbody>
            {c.perCheck.map((p) => (
              <tr key={p.key} className="border-b border-border/50 last:border-0">
                <td className="py-1 pr-2">{p.label}</td>
                <td className="py-1 text-right tabular-nums">{p.before} → <b>{p.now}</b></td>
                <td className="w-10 py-1 text-right"><Delta now={p.now} before={p.before} goodWhenUp={false} /></td>
              </tr>
            ))}
          </tbody></table>
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">Pass rate by office</p>
          <table className="w-full text-xs"><tbody>
            {c.perOffice.map((o) => (
              <tr key={o.office} className="border-b border-border/50 last:border-0">
                <td className="py-1 pr-2">{o.office}</td>
                <td className="py-1 text-right tabular-nums">{pctOf(o.before)}% → <b>{pctOf(o.now)}%</b></td>
                <td className="w-10 py-1 text-right"><Delta now={pctOf(o.now)} before={pctOf(o.before)} goodWhenUp /></td>
              </tr>
            ))}
          </tbody></table>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {groups.map(([key, label, list]) => (
          <button key={key} type="button" onClick={() => setOpen(open === key ? null : key)}
            className={cn("rounded-full border px-2.5 py-1 text-xs", open === key ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted")}>
            {label} · {list.length}
          </button>
        ))}
      </div>
      {open && (() => {
        const g = groups.find((x) => x[0] === open)!;
        return (
          <div className="mt-2 rounded-lg border border-border p-2">
            <p className="mb-1 text-[11px] text-muted-foreground">{g[3]}</p>
            {!g[2].length ? <p className="text-xs text-muted-foreground">None.</p> : (
              <ul className="space-y-1 text-xs">
                {g[2].map((m) => <li key={m.assetTag}><b>{m.assetTag}</b> <span className="text-muted-foreground">{m.office}{m.holderName ? ` · ${m.holderName}` : ""}</span>{m.items.length > 0 && <span> — {m.items.join(", ")}</span>}</li>)}
              </ul>
            )}
          </div>
        );
      })()}
    </Card>
  );
}
