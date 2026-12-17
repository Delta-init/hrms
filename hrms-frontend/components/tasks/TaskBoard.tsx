"use client";
import { useMemo, useState } from "react";
import { CheckCircle2, CircleDashed, ClipboardCheck, GripVertical, Loader2, PlayCircle } from "lucide-react";
import { cn, getInitials } from "@/lib/utils";
import { toast } from "@/lib/toast";
import { useAuth } from "@/hooks/useAuth";
import { useTasks, useStartTask, useReviewTask } from "@/hooks/useTasks";
import { DueLine, PriorityText, Progress, StartedLine, wasSentBack } from "./shared";
import type { Task, TaskStatus } from "@/types";

/*
 * The board (2026-12-17): the same tasks as the lists, as columns — To do, In progress, Waiting for approval, Done.
 *
 * Dragging is a shortcut for the buttons in the task, never a way round them: a card only moves where its owner could
 * have moved it from inside. Your own To do card dragged to In progress starts it; one of yours dropped on Waiting or
 * Done opens it to finish (that needs a note or proof); a waiting card you may decide dropped on Done approves it, and
 * dropped back on In progress opens it to say what needs redoing. Anything else stays put. The server checks every
 * move again.
 */

type Scope = "mine" | "assigned_by_me" | "team" | "all";
const COLUMNS: Array<{ status: Exclude<TaskStatus, "cancelled">; label: string; icon: React.ElementType; tone: string }> = [
  { status: "todo", label: "To do", icon: CircleDashed, tone: "text-muted-foreground" },
  { status: "in_progress", label: "In progress", icon: PlayCircle, tone: "text-sky-600 dark:text-sky-400" },
  { status: "submitted", label: "Waiting for approval", icon: ClipboardCheck, tone: "text-amber-600 dark:text-amber-400" },
  { status: "done", label: "Done", icon: CheckCircle2, tone: "text-emerald-600 dark:text-emerald-400" },
];

export function TaskBoard({ onOpen }: { onOpen: (id: string) => void }) {
  const { user, hasPermission } = useAuth();
  const isHead = !!user?.isDepartmentHead;
  const canCreate = hasPermission("tasks", "create");
  const canView = hasPermission("tasks", "view");
  const canApprove = hasPermission("tasks", "approve");

  const scopes = ([
    { key: "mine", label: "My tasks" },
    (canCreate || isHead) && { key: "assigned_by_me", label: "Given by me" },
    isHead && { key: "team", label: "My team" },
    canView && { key: "all", label: "Everyone" },
  ].filter(Boolean) as Array<{ key: Scope; label: string }>);
  const [scope, setScope] = useState<Scope>("mine");

  // Everything still open, and the last few finished — a Done column of every task ever helps nobody.
  const open = useTasks({ scope, open: "true", limit: "200" });
  const done = useTasks({ scope, status: "done", limit: "30" });
  const columns = useMemo(() => {
    const rows = [...(open.data?.data ?? []), ...(done.data?.data ?? [])];
    return COLUMNS.map((c) => ({
      ...c,
      rows: rows
        .filter((t) => t.status === c.status)
        .sort((a, b) => (c.status === "done" ? +new Date(b.doneAt ?? 0) - +new Date(a.doneAt ?? 0) : +new Date(a.dueAt) - +new Date(b.dueAt))),
    }));
  }, [open.data, done.data]);

  const { mutate: start } = useStartTask();
  const { mutate: review } = useReviewTask();
  const [dragging, setDragging] = useState<Task | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);

  const isMine = (t: Task) => !!user?._id && t.assigneeUser === user._id;
  /** May this person decide a waiting task? HR's permission, or a head for someone else's — the server says finally. */
  const mayDecide = (t: Task) => !isMine(t) && (canApprove || isHead);

  /** Where a card may go, so the columns it can't reach don't light up as if it could. */
  const allowed = (t: Task, to: TaskStatus) => {
    if (t.status === to) return false;
    if (isMine(t) && (t.status === "todo" || t.status === "in_progress")) {
      return (t.status === "todo" && to === "in_progress") || to === "submitted" || to === "done";
    }
    if (t.status === "submitted" && mayDecide(t)) return to === "done" || to === "in_progress";
    return false;
  };

  const drop = (t: Task, to: TaskStatus) => {
    if (!allowed(t, to)) {
      toast.error(isMine(t) ? "That move isn't open from here — open the task" : "Only the person it's for can move this one");
      return;
    }
    if (t.status === "todo" && to === "in_progress") { start(t._id); return; }
    if (t.status === "submitted" && to === "done") { review({ id: t._id, decision: "approve" }); return; }
    // Finishing needs a note or proof, and sending back needs a reason — both are asked for in the task itself.
    toast.info(to === "in_progress" ? "Say what needs redoing, then send it back" : "Add a note or proof, then mark it done");
    onOpen(t._id);
  };

  const loading = open.isLoading || done.isLoading;

  return (
    <div className="space-y-4">
      {scopes.length > 1 && (
        <div className="inline-flex flex-wrap rounded-xl border border-border bg-muted/40 p-1 text-sm">
          {scopes.map((s) => (
            <button key={s.key} type="button" onClick={() => setScope(s.key)}
              className={cn("rounded-lg px-3 py-1.5 font-medium transition-colors", scope === s.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {s.label}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <div className="-mx-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
          <div className="grid min-w-[880px] grid-cols-4 gap-3">
            {columns.map((c) => {
              const canLand = !!dragging && allowed(dragging, c.status);
              return (
                <section
                  key={c.status}
                  aria-label={c.label}
                  onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(c.status); } }}
                  onDragLeave={() => setOver((o) => (o === c.status ? null : o))}
                  onDrop={(e) => { e.preventDefault(); setOver(null); if (dragging) drop(dragging, c.status); setDragging(null); }}
                  className={cn(
                    "flex min-h-[420px] flex-col rounded-2xl border bg-muted/30 p-2 transition-colors",
                    dragging && canLand ? "border-dashed border-primary/50" : "border-border",
                    over === c.status && canLand && "bg-primary/5",
                    dragging && !canLand && dragging.status !== c.status && "opacity-60",
                  )}
                >
                  <h3 className={cn("flex items-center justify-between px-2 py-1.5 text-xs font-bold uppercase tracking-wider", c.tone)}>
                    <span className="inline-flex items-center gap-1.5"><c.icon className="h-3.5 w-3.5" />{c.label}</span>
                    <span className="tabular-nums text-muted-foreground">{c.rows.length}</span>
                  </h3>
                  <div className="flex flex-1 flex-col gap-2">
                    {c.rows.map((t) => (
                      <BoardCard key={t._id} task={t} showPerson={scope !== "mine"} movable={COLUMNS.some((x) => allowed(t, x.status))}
                        onOpen={onOpen} onDragStart={() => setDragging(t)} onDragEnd={() => { setDragging(null); setOver(null); }} />
                    ))}
                    {!c.rows.length && (
                      <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                        {c.status === "done" ? "Nothing finished yet" : "Nothing here"}
                      </p>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Drag your own card to <span className="font-medium">In progress</span> to start it. Done shows the last 30 finished.
      </p>
    </div>
  );
}

function BoardCard({ task, showPerson, movable, onOpen, onDragStart, onDragEnd }: {
  task: Task; showPerson: boolean; movable: boolean; onOpen: (id: string) => void; onDragStart: () => void; onDragEnd: () => void;
}) {
  const back = wasSentBack(task);
  return (
    <div
      role="button"
      tabIndex={0}
      draggable={movable}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", task._id); onDragStart(); }}
      onDragEnd={onDragEnd}
      onClick={() => onOpen(task._id)}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(task._id); } }}
      className={cn(
        "group rounded-xl border bg-card p-3 text-left text-sm shadow-sm transition-colors hover:border-primary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
        back ? "border-red-500/40" : task.overdue ? "border-red-500/25" : "border-border",
        movable && "cursor-grab active:cursor-grabbing",
      )}
    >
      <div className="flex items-start gap-1.5">
        {movable && <GripVertical className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/50 group-hover:text-muted-foreground" />}
        <p className="min-w-0 flex-1 font-medium leading-snug">{task.title}</p>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        {back && <span className="text-[11px] font-medium text-red-600 dark:text-red-400">Sent back</span>}
        {task.category && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">{task.category.name}</span>}
        <DueLine task={task} />
        <PriorityText p={task.priority} />
      </div>
      <StartedLine task={task} className="mt-1.5" />
      {task.progress.total > 0 && task.status !== "done" && <div className="mt-2"><Progress task={task} /></div>}
      {showPerson && (
        <div className="mt-2 flex items-center gap-1.5 border-t border-border/60 pt-2 text-xs text-muted-foreground">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[9px] font-bold text-primary-foreground">{getInitials(task.assignee?.name ?? "?")}</span>
          <span className="truncate">{task.assignee?.name ?? "—"}</span>
        </div>
      )}
    </div>
  );
}
