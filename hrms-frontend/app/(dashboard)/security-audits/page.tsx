"use client";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarPlus, CheckCircle2, Download, Laptop, ListChecks, Loader2, Monitor, ShieldCheck, Trash2 } from "lucide-react";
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
  useOpenAuditIssues, usePlanRound, useRecordAudit,
} from "@/hooks/useSecurityAudits";
import { AUDIT_CHECKS, type AuditCheckResult, type SecurityAuditRound, type SecurityAuditRow } from "@/types";
import { cn } from "@/lib/utils";

/* Monthly security audits (2026-12-12): plan a month, audit each machine against the checklist, follow up the failures. */

const ALL = "__all__";
const LABEL = Object.fromEntries(AUDIT_CHECKS.map((c) => [c.key, c.label])) as Record<string, string>;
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
      ]} value={tab} onChange={setTab} />
      {tab === "plan" ? <TimetableTab /> : tab === "issues" ? <IssuesTab /> : <MachinesTab />}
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
  const [auditing, setAuditing] = useState<SecurityAuditRow | null>(null);
  const [missing, setMissing] = useState<SecurityAuditRow | null>(null);
  const [moving, setMoving] = useState<SecurityAuditRow | null>(null);

  const audits = data?.audits ?? [];
  const offices = useMemo(() => Array.from(new Set(audits.map((a) => a.office))), [audits]);
  const today = todayDubai();
  const shown = audits.filter((a) =>
    (status === ALL || (status === "todo" ? a.status === "scheduled" : status === "late" ? a.status === "scheduled" && a.date < today : status === "issues" ? a.result === "issues" : a.status === "done"))
    && (office === ALL || a.office === office)
    && (!search.trim() || `${a.assetTag} ${a.assetName} ${a.holderName} ${a.department}`.toLowerCase().includes(search.trim().toLowerCase())));
  const days = useMemo(() => {
    const m = new Map<string, SecurityAuditRow[]>();
    for (const a of shown) m.set(a.date, [...(m.get(a.date) ?? []), a]);
    return Array.from(m.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [shown]);

  const done = audits.filter((a) => a.status === "done").length;
  const issues = audits.filter((a) => a.result === "issues").length;
  const late = audits.filter((a) => a.status === "scheduled" && a.date < today).length;
  const pct = audits.length ? Math.round((done / audits.length) * 100) : 0;

  const exportCsv = () => {
    const head = ["Date", "Time", "Asset tag", "Machine", "Type", "Office", "Room", "Department", "User", "Status", "Result", "Failed items", "Auditor", "Notes"];
    const rows = audits.map((a) => [a.date, a.time, a.assetTag, a.assetName, a.kind === "pc" ? "PC" : "Laptop", a.office, a.location, a.department, a.holderName,
      a.status === "done" ? "Done" : "To do", a.result === "pass" ? "Pass" : a.result === "issues" ? "Issues" : "",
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
          {data && <Button variant="outline" size="sm" onClick={exportCsv}><Download className="h-4 w-4" />Export</Button>}
          {data && canDelete && done === 0 && <Button variant="outline" size="sm" onClick={() => setDeleting(true)}><Trash2 className="h-4 w-4" />Delete plan</Button>}
          {canPlan && <Button size="sm" onClick={() => setPlanning(true)}><CalendarPlus className="h-4 w-4" />Plan month</Button>}
        </div>
      </Card>

      {roundId && (loadingRound || !data ? <Spinner /> : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Stat label="Machines" value={audits.length} />
            <Stat label="Done" value={`${done} · ${pct}%`} tone="good" />
            <Stat label="To do" value={audits.length - done} />
            <Stat label="Overdue" value={late} tone={late ? "bad" : undefined} />
            <Stat label="With issues" value={issues} tone={issues ? "bad" : undefined} />
          </div>
          <p className="text-xs text-muted-foreground">
            {data.round.minutesPerMachine} min a machine · {data.round.perDay} a day at {data.round.slots.slice(0, data.round.perDay).join(", ")} · Auditors:{" "}
            {(data.round.auditors as Array<{ name?: string }>).map((a) => a?.name).filter(Boolean).join(", ") || "—"} · Planned by {data.round.createdByName || "—"}.
            {" "}Whoever uses a machine is told the day before.
          </p>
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
                        <td className="px-2 py-2.5"><StatusBadge a={a} today={today} />{a.moves.length > 0 && <p className="mt-1 text-[11px] text-muted-foreground">Was {a.moves[a.moves.length - 1]!.from} — {a.moves[a.moves.length - 1]!.why}</p>}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right">
                          {canAudit && (
                            <div className="flex justify-end gap-1.5">
                              <Button size="sm" variant={a.status === "done" ? "outline" : "default"} onClick={() => setAuditing(a)}>{a.status === "done" ? "View / redo" : "Audit"}</Button>
                              {a.status !== "done" && <Button size="sm" variant="outline" onClick={() => setMissing(a)}>Missed</Button>}
                              {a.status !== "done" && <Button size="sm" variant="ghost" onClick={() => setMoving(a)}>Move</Button>}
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
      <AuditDialog audit={auditing} onClose={() => setAuditing(null)} />
      <MissDialog audit={missing} onClose={() => setMissing(null)} />
      {data && <MoveDialog audit={moving} round={data.round} onClose={() => setMoving(null)} />}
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
  return a.date < today ? <Pill cls="bg-amber-500/10 text-amber-700 dark:text-amber-400">Overdue</Pill> : <Pill cls="bg-muted text-muted-foreground">To do</Pill>;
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
  const slotList = slots.split(/[,\s]+/).filter(Boolean);
  const days = useMemo(() => {
    if (!m || perDay < 1) return 0;
    const live = m.machines.filter((x) => !x.inRepair);
    const offices = Array.from(new Set(live.map((x) => x.office)));
    return offices.reduce((s, o) => s + Math.ceil(live.filter((x) => x.office === o).length / perDay), 0) + Math.ceil(m.inRepair / perDay);
  }, [m, perDay]);
  const submit = () => plan.mutate(
    { startDate, minutesPerMachine: minutes, perDay, slots: slotList, holidays: holidays.split(/[,\s]+/).filter(Boolean), auditors },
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
  const record = useRecordAudit();
  const [checks, setChecks] = useState<Record<string, { result?: AuditCheckResult; note: string }>>({});
  const [notes, setNotes] = useState("");
  useEffect(() => {
    if (!audit) return;
    setChecks(Object.fromEntries(AUDIT_CHECKS.map((c) => {
      const old = audit.checks.find((x) => x.key === c.key);
      return [c.key, { result: old?.result, note: old?.note ?? "" }];
    })));
    setNotes(audit.notes ?? "");
  }, [audit]);
  if (!audit) return null;
  const open = AUDIT_CHECKS.filter((c) => !checks[c.key]?.result).length;
  const fails = AUDIT_CHECKS.filter((c) => checks[c.key]?.result === "fail").length;
  const set = (key: string, v: Partial<{ result: AuditCheckResult; note: string }>) => setChecks((s) => ({ ...s, [key]: { ...s[key]!, ...v } }));
  const save = () => record.mutate({ id: audit._id, notes, checks: AUDIT_CHECKS.map((c) => ({ key: c.key, result: checks[c.key]!.result!, note: checks[c.key]!.note })) }, { onSuccess: onClose });
  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent desktopClassName="max-w-2xl max-h-[92vh] overflow-y-auto">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{audit.assetTag} · {audit.assetName}</ResponsiveDialogTitle>
          <p className="text-sm text-muted-foreground">{audit.office}{audit.location ? ` · ${audit.location}` : ""} · {audit.holderName || "no named user"} · {dayLong(audit.date)} {audit.time}</p>
        </ResponsiveDialogHeader>
        <div className="space-y-2 px-4 sm:px-0">
          <div className="flex justify-end">
            <Button size="sm" variant="outline" onClick={() => AUDIT_CHECKS.forEach((c) => !checks[c.key]?.result && set(c.key, { result: "pass" }))}><CheckCircle2 className="h-4 w-4" />Rest all pass</Button>
          </div>
          {AUDIT_CHECKS.map((c) => {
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
                {(v?.result === "fail" || v?.note) && <Input className="mt-2 h-8 text-sm" placeholder={v?.result === "fail" ? "What's wrong?" : "Note"} value={v?.note ?? ""} onChange={(e) => set(c.key, { note: e.target.value })} />}
                {old?.fixedAt && <p className="mt-1 text-[11px] text-emerald-700">Fixed by {old.fixedByName}{old.fixedNote ? ` — ${old.fixedNote}` : ""}</p>}
              </div>
            );
          })}
          <div className="space-y-1.5 pt-1"><Label>Notes</Label><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything else seen" /></div>
          {audit.status === "done" && <p className="text-xs text-muted-foreground">Audited by {audit.auditorName} — saving again replaces this audit.</p>}
        </div>
        <ResponsiveDialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={open > 0 || record.isPending} onClick={save}>
            {record.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            {open > 0 ? `${open} item${open === 1 ? "" : "s"} left` : fails ? `Save — ${fails} issue${fails === 1 ? "" : "s"}` : "Save — passed"}
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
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
