import { useCallback, useEffect, useRef, useState } from "react";
import { and, asc, desc, eq } from "drizzle-orm";
import { Plus, Trash2 } from "lucide-react";
import { db, schema } from "../../db";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/en";
import { formatDate, formatDateTime } from "@/lib/format";
import { notifyProjectEvent, readEventPref, resetEventSwitch } from "@/lib/notify-events";
import { NotifyToggle } from "@/components/project/NotifyToggle";
import { PRIORITIES, TASK_STATUSES } from "@/lib/constants";
import { projectColor } from "@/lib/project-colors";
import { wouldCycle, type Dep } from "@/lib/schedule-forecast";
import { dayCount, endAfter, wholeDays } from "@/lib/schedule-days";
import { phaseHasDatedKids, phaseHasTaskKids } from "@/lib/schedule-phases";
import { deleteTask } from "@/lib/schedules";
import { touchTask } from "@/lib/task-activity";
import { todayISO } from "@/lib/format";
import type { Project, User } from "@/lib/types";
import { Attachments } from "@/components/project/Attachments";
import { UserAvatar } from "@/components/UserAvatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

export type Task = typeof schema.project_tasks.$inferSelect;
type CheckItem = typeof schema.task_checklist.$inferSelect;
type TaskNote = typeof schema.task_notes.$inferSelect;

/** Everything about one task: its fields, a checklist, a thread of notes and its files. */
export function TaskDrawer({
  project,
  task,
  people,
  phases = [],
  allTasks = [],
  deps = [],
  open,
  onClose,
  onChanged,
  notifyClients = true,
}: {
  project: Project;
  task: Task | null;
  people: User[];
  phases?: Task[];
  allTasks?: Task[];
  deps?: Dep[];
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
  /** False for a draft schedule: clients do not see it, so nobody is told about it. */
  notifyClients?: boolean;
}) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const color = projectColor(project);
  const [check, setCheck] = useState<CheckItem[]>([]);
  const [notes, setNotes] = useState<TaskNote[]>([]);
  const [newItem, setNewItem] = useState("");
  const [newNote, setNewNote] = useState("");
  const [depPick, setDepPick] = useState("");
  const [depError, setDepError] = useState<string | null>(null);
  const [guard, setGuard] = useState<string | null>(null);
  const taskId = task?.id ?? 0;

  // Edits made in a row are told once: the administrator's switch (off by default) decides, and the message comes 8 s after the last edit.
  const pendingEdit = useRef<{ timer: ReturnType<typeof setTimeout>; title: string; end: string | null; status: string; fields: Set<string> } | null>(null);
  function queueClientNotice(before: Task, values: Partial<Task>) {
    if (!notifyClients || !readEventPref("task").on) return;
    const prev = pendingEdit.current;
    if (prev) clearTimeout(prev.timer);
    const fields = prev?.fields ?? new Set<string>();
    for (const k of Object.keys(values)) if (k !== "updated_on") fields.add(k);
    const title = values.title ?? prev?.title ?? before.title;
    const end = values.end_date !== undefined ? values.end_date : prev ? prev.end : before.end_date;
    const status = values.status ?? prev?.status ?? before.status;
    const timer = setTimeout(() => {
      pendingEdit.current = null;
      void notifyProjectEvent({
        kind: "task",
        projectId: project.id,
        audience: "clients",
        keepOn: true,
        subject: `${t("nt.subject.taskUpdate")} · ${project.project_number} ${project.name}`,
        text: `${title}${end ? ` (${formatDate(end, locale)})` : ""}\n${t(`status.${status}` as MessageKey)}\n\n${window.location.origin}/projects/${project.id}/tasks`,
      }).catch(() => null);
    }, 8000);
    pendingEdit.current = { timer, title, end, status, fields };
  }
  useEffect(() => {
    // Opening another task starts clean: the switch is off and nothing is waiting to be sent.
    if (pendingEdit.current) clearTimeout(pendingEdit.current.timer);
    pendingEdit.current = null;
    resetEventSwitch("task");
  }, [taskId]);

  const load = useCallback(async () => {
    if (!taskId) return;
    const [c, n] = await Promise.all([
      db.select().from(schema.task_checklist).where(eq(schema.task_checklist.task_id, taskId)).orderBy(asc(schema.task_checklist.sort_order), asc(schema.task_checklist.id)),
      db.select().from(schema.task_notes).where(eq(schema.task_notes.task_id, taskId)).orderBy(desc(schema.task_notes.id)),
    ]);
    setCheck(c);
    setNotes(n);
  }, [taskId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!task) return null;
  const done = check.filter((c) => c.done === 1).length;
  const pct = check.length ? Math.round((done / check.length) * 100) : 0;

  /** Unfinished tasks this one waits for. */
  const waiting = task
    ? deps
        .filter((d) => d.task_id === task.id)
        .map((d) => allTasks.find((x) => x.id === d.depends_on_id))
        .filter((x): x is Task => Boolean(x) && x!.status !== "completed")
    : [];

  /** A phase takes its dates and its status from the tasks under it, so those fields are shown, not typed. */
  const autoDates = task.kind === "phase" && phaseHasDatedKids(task, allTasks);
  const autoStatus = task.kind === "phase" && phaseHasTaskKids(task, allTasks);
  const autoTag = <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium normal-case tracking-normal text-muted-foreground">{t("wbs.auto")}</span>;

  /** Moving the start keeps the duration: the end moves with it. */
  async function moveStart(raw: string) {
    if (!task) return;
    const start = raw || null;
    const days = dayCount(task.start_date, task.end_date);
    await patch({ start_date: start, end_date: start && days !== null ? endAfter(start, days) : task.end_date });
  }

  /** A duration typed in days: the end falls that many days after the start, the start day counting as the first. */
  async function setDuration(raw: string) {
    const n = wholeDays(raw);
    if (!task || n === null || !task.start_date) return;
    const end = endAfter(task.start_date, n);
    if (end !== task.end_date) await patch({ end_date: end });
  }

  async function patch(values: Partial<Task>) {
    if (!task) return;
    // Cannot be closed while something it waits for is still open.
    if ((values.status === "completed" || values.progress === 100) && waiting.length) {
      setGuard(t("sch.cannotClose", { names: waiting.map((b) => b.title).join(", ") }));
      onChanged();
      return;
    }
    setGuard(null);
    await db.update(schema.project_tasks).set({ ...values, updated_on: todayISO() }).where(eq(schema.project_tasks.id, task.id));
    queueClientNotice(task, values);
    onChanged();
  }

  async function addItem() {
    const label = newItem.trim();
    if (!label || !task) return;
    await db.insert(schema.task_checklist).values({ project_id: project.id, task_id: task.id, label, done: 0, sort_order: check.length });
    await touchTask(task.id);
    setNewItem("");
    await load();
    onChanged();
  }

  async function addNote() {
    const body = newNote.trim();
    if (!body || !task) return;
    await db.insert(schema.task_notes).values({ project_id: project.id, task_id: task.id, user_id: user?.id ?? null, body });
    await touchTask(task.id);
    setNewNote("");
    await load();
    onChanged();
  }

  async function addDep(dependsOn: number) {
    if (!task) return;
    if (wouldCycle(deps, task.id, dependsOn)) {
      setDepError(t("sch.depCycle"));
      return;
    }
    setDepError(null);
    await db.insert(schema.task_dependencies).values({ project_id: project.id, task_id: task.id, depends_on_id: dependsOn });
    setDepPick("");
    onChanged();
  }

  async function removeDep(dependsOn: number) {
    if (!task) return;
    await db.delete(schema.task_dependencies).where(and(eq(schema.task_dependencies.task_id, task.id), eq(schema.task_dependencies.depends_on_id, dependsOn)));
    onChanged();
  }

  async function remove() {
    if (!task || !window.confirm(t("sch.deleteConfirm"))) return;
    await deleteTask(project.id, task.id);
    onClose();
    onChanged();
  }

  const who = (id: number | null) => people.find((p) => p.id === id)?.name ?? "—";

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto p-0 sm:max-w-xl">
        <SheetHeader className="border-b px-6 py-5" style={{ boxShadow: `inset 0 3px 0 ${color}` }}>
          <SheetTitle className="sr-only">{task.title}</SheetTitle>
          <Input
            key={`t-${task.id}`}
            defaultValue={task.title}
            className="h-auto border-0 bg-transparent px-0 font-display text-2xl tracking-wide shadow-none focus-visible:ring-0"
            onBlur={(e) => e.target.value.trim() && e.target.value !== task.title && void patch({ title: e.target.value.trim() })}
          />
        </SheetHeader>

        <div className="space-y-7 px-6 py-5">
          {notifyClients && task.kind !== "break" ? <NotifyToggle kind="task" who="clients" /> : null}
          {guard ? (
            <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm">
              {guard}
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="flex items-center gap-2">
                {t("project.status")}
                {autoStatus ? autoTag : null}
              </Label>
              <Select value={task.status} disabled={autoStatus} onValueChange={(v) => void patch({ status: v })}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TASK_STATUSES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>{t(`status.${s.value}` as MessageKey)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t("sch.priority")}</Label>
              <Select value={task.priority} onValueChange={(v) => void patch({ priority: v })}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PRIORITIES.map((p) => (
                    <SelectItem key={p.value} value={p.value}>{t(`sch.priority.${p.value}` as MessageKey)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="flex items-center gap-2">
                {t("sch.start")}
                {autoDates ? autoTag : null}
              </Label>
              <Input type="date" disabled={autoDates} defaultValue={task.start_date ?? ""} key={`s-${task.id}-${task.start_date}`} onBlur={(e) => e.target.value !== (task.start_date ?? "") && void moveStart(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>{t("sch.end")}</Label>
              <Input type="date" disabled={autoDates} defaultValue={task.end_date ?? ""} key={`e-${task.id}-${task.end_date}`} onBlur={(e) => e.target.value !== (task.end_date ?? "") && void patch({ end_date: e.target.value || null })} />
            </div>
            <div className="space-y-1.5">
              <Label>{t("sch.durationDays")}</Label>
              <Input type="number" min={1} step={1} inputMode="numeric" disabled={autoDates} defaultValue={dayCount(task.start_date, task.end_date) ?? ""} key={`dd-${task.id}-${task.start_date}-${task.end_date}`} onBlur={(e) => void setDuration(e.target.value)} />
              <p className="text-[11px] text-muted-foreground">{t("sch.durationHint")}</p>
            </div>
            {task.kind !== "phase" ? (
              <div className="space-y-1.5 sm:col-span-2">
                <Label>{t("wbs.phase")}</Label>
                <Select value={task.parent_id ? String(task.parent_id) : "none"} onValueChange={(v) => void patch({ parent_id: v === "none" ? null : Number(v) })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("wbs.noPhase")}</SelectItem>
                    {phases.map((p) => (
                      <SelectItem key={p.id} value={String(p.id)}>{p.title}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label>{t("wbs.col.responsible")}</Label>
              <Input key={`r-${task.id}`} defaultValue={task.responsible ?? ""} onBlur={(e) => e.target.value.trim() !== (task.responsible ?? "") && void patch({ responsible: e.target.value.trim() || null })} />
            </div>
            <div className="space-y-1.5">
              <Label>{t("wbs.col.progress")} (%)</Label>
              <Input
                key={`p-${task.id}-${task.progress}`}
                type="number"
                min={0}
                max={100}
                placeholder={t("wbs.auto")}
                defaultValue={task.progress ?? ""}
                onBlur={(e) => {
                  const raw = e.target.value.trim();
                  const next = raw === "" ? null : Math.max(0, Math.min(100, Number(raw)));
                  if (next !== task.progress) void patch({ progress: next });
                }}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>{t("sch.assignee")}</Label>
              <Select value={task.assigned_to ? String(task.assigned_to) : "none"} onValueChange={(v) => void patch({ assigned_to: v === "none" ? null : Number(v) })}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("sch.unassigned")}</SelectItem>
                  {people.filter((p) => p.user_type === "internal").map((p) => (
                    <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {autoDates || autoStatus ? <p className="-mt-3 text-xs text-muted-foreground">{t("sch.autoPhaseHint")}</p> : null}

          <div className="space-y-1.5">
            <Label>{t("sch.description")}</Label>
            <Textarea
              key={`d-${task.id}`}
              rows={3}
              defaultValue={task.description ?? ""}
              onBlur={(e) => e.target.value !== (task.description ?? "") && void patch({ description: e.target.value.trim() || null })}
            />
          </div>

          {/* depends on */}
          {task.kind !== "phase" ? (
            <section className="space-y-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t("sch.dependsOn")}</h3>
              <ul className="space-y-1.5">
                {deps
                  .filter((d) => d.task_id === task.id)
                  .map((d) => {
                    const other = allTasks.find((x) => x.id === d.depends_on_id);
                    if (!other) return null;
                    const finished = other.status === "completed";
                    return (
                      <li key={d.depends_on_id} className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                        <span className={finished ? "size-2 rounded-full bg-emerald-500" : "size-2 rounded-full bg-red-500"} />
                        <span className="min-w-0 flex-1 truncate">{other.title}</span>
                        <span className="text-xs text-muted-foreground">{finished ? t("status.completed") : t("sch.notDone")}</span>
                        <button type="button" aria-label={t("exp.delete")} onClick={() => void removeDep(d.depends_on_id)}>
                          <Trash2 className="size-3.5 text-muted-foreground hover:text-destructive" />
                        </button>
                      </li>
                    );
                  })}
              </ul>
              <Select value={depPick} onValueChange={(v) => void addDep(Number(v))}>
                <SelectTrigger className="w-full"><SelectValue placeholder={t("sch.addDependency")} /></SelectTrigger>
                <SelectContent>
                  {allTasks
                    .filter((x) => x.kind !== "phase" && x.id !== task.id && !deps.some((d) => d.task_id === task.id && d.depends_on_id === x.id))
                    .map((x) => (
                      <SelectItem key={x.id} value={String(x.id)}>{x.title}</SelectItem>
                    ))}
                </SelectContent>
              </Select>
              {depError ? <p className="text-xs text-destructive">{depError}</p> : null}
            </section>
          ) : null}

          {/* checklist */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t("sch.checklist")}</h3>
              {check.length ? <span className="text-xs tabular-nums text-muted-foreground">{done}/{check.length}</span> : null}
            </div>
            {check.length ? (
              <div className="h-1.5 overflow-hidden rounded-full" style={{ background: `color-mix(in srgb, ${color} 16%, transparent)` }}>
                <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, background: color }} />
              </div>
            ) : null}
            <ul className="space-y-1">
              {check.map((c) => (
                <li key={c.id} className="group flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-muted/50">
                  <Checkbox
                    checked={c.done === 1}
                    onCheckedChange={async (v) => {
                      await db.update(schema.task_checklist).set({ done: v === true ? 1 : 0 }).where(eq(schema.task_checklist.id, c.id));
                      await touchTask(task.id);
                      await load();
                      onChanged();
                    }}
                  />
                  <span className={c.done === 1 ? "flex-1 text-sm text-muted-foreground line-through" : "flex-1 text-sm"}>{c.label}</span>
                  <button
                    type="button"
                    aria-label={t("exp.delete")}
                    className="opacity-0 transition-opacity group-hover:opacity-100"
                    onClick={async () => {
                      await db.delete(schema.task_checklist).where(eq(schema.task_checklist.id, c.id));
                      await load();
                      onChanged();
                    }}
                  >
                    <Trash2 className="size-3.5 text-muted-foreground hover:text-destructive" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Input value={newItem} placeholder={t("sch.addItem")} onChange={(e) => setNewItem(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void addItem()} />
              <Button type="button" variant="outline" size="icon" onClick={() => void addItem()} aria-label={t("sch.addItem")}>
                <Plus className="size-4" />
              </Button>
            </div>
          </section>

          {/* notes */}
          <section className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t("sch.notes")}</h3>
            <div className="space-y-2">
              <Textarea rows={2} value={newNote} placeholder={t("sch.notePlaceholder")} onChange={(e) => setNewNote(e.target.value)} />
              <div className="flex justify-end">
                <Button type="button" size="sm" disabled={!newNote.trim()} onClick={() => void addNote()}>
                  {t("sch.addNote")}
                </Button>
              </div>
            </div>
            <ul className="space-y-3">
              {notes.map((n) => (
                <li key={n.id} className="flex gap-3">
                  <UserAvatar name={who(n.user_id)} size="sm" />
                  <div className="min-w-0 flex-1 rounded-xl border bg-muted/30 px-3 py-2">
                    <p className="text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{who(n.user_id)}</span> · {formatDateTime(n.created_at, locale)}
                    </p>
                    <p className="mt-0.5 whitespace-pre-wrap text-sm">{n.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          {/* files */}
          <section className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t("sch.files")}</h3>
            <Attachments
              projectId={project.id}
              owner="task"
              ownerId={task.id}
              onChange={() => {
                void touchTask(task.id);
                onChanged();
              }}
            />
          </section>

          <div className="flex justify-end border-t pt-4">
            <Button type="button" variant="outline" onClick={() => void remove()}>
              <Trash2 className="size-4" />
              {t("sch.delete")}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
