import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { db, dbReady, schema } from "../db";
import { en } from "@/lib/i18n/en";
import { fr } from "@/lib/i18n/fr";
import type { MessageKey } from "@/lib/i18n/en";
import { PROJECT_PHASES } from "@/lib/constants";
import { todayISO } from "@/lib/format";
import { addPhase, loadPhases } from "@/lib/phases";
import { phaseFields, type ScheduleTask } from "@/lib/schedule-phases";
import type { Project } from "@/lib/types";

/**
 * A project's phase follows the schedule (échéancier): it is the phase of the schedule that has started last. An
 * administrator may set it by hand; that holds until the next phase of the schedule starts, then it follows the schedule again.
 */
type Translate = (key: MessageKey) => string;
export type SchedulePhase = { id: number; title: string };

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** The schedule phase in progress today: the one that started last (a phase not yet started is not it). Null when there is none. */
export function pickCurrent(phases: ScheduleTask[], all: ScheduleTask[], today: string): SchedulePhase | null {
  const started = phases
    .map((p) => ({ p, start: phaseFields(p, all).start_date }))
    .filter((x): x is { p: ScheduleTask; start: string } => !!x.start && x.start <= today)
    .sort((a, b) => a.start.localeCompare(b.start) || a.p.sort_order - b.p.sort_order || a.p.id - b.p.id);
  const last = started[started.length - 1]?.p;
  return last ? { id: last.id, title: last.title } : null;
}

async function tasksOf(projectIds: number[]) {
  await dbReady;
  if (!projectIds.length) return { tasks: [] as ScheduleTask[], schedules: [] as (typeof schema.project_schedules.$inferSelect)[] };
  const [tasks, schedules] = await Promise.all([
    db.select().from(schema.project_tasks).where(inArray(schema.project_tasks.project_id, projectIds)),
    db.select().from(schema.project_schedules).where(inArray(schema.project_schedules.project_id, projectIds)).orderBy(asc(schema.project_schedules.sort_order), asc(schema.project_schedules.id)),
  ]);
  return { tasks, schedules };
}

/** The tasks of the schedules a client could see as running: not a draft, not finished. A project with no schedule rows uses all its tasks. */
function runningTasks(projectId: number, tasks: ScheduleTask[], schedules: { id: number; project_id: number; status: string }[]) {
  const mine = tasks.filter((x) => x.project_id === projectId);
  const own = schedules.filter((s) => s.project_id === projectId);
  if (!own.length) return mine;
  const first = own[0].id;
  const live = new Set(own.filter((s) => s.status === "active").map((s) => s.id));
  return mine.filter((x) => live.has(x.schedule_id ?? first));
}

export async function currentSchedulePhase(projectId: number): Promise<SchedulePhase | null> {
  const { tasks, schedules } = await tasksOf([projectId]);
  const rows = runningTasks(projectId, tasks, schedules);
  return pickCurrent(rows.filter((x) => x.kind === "phase"), rows, todayISO());
}

/** The phase of the list that a schedule phase stands for: same name in either language, or a new phase made from its title. */
async function phaseForTitle(title: string, after: string, t: Translate): Promise<string> {
  const wanted = plain(title);
  const { phases } = await loadPhases(t);
  const named = phases.find((p) => plain(p.label) === wanted);
  if (named) return named.value;
  const builtIn = PROJECT_PHASES.find((p) => plain((en as Record<string, string>)[`phase.${p.value}`] ?? "") === wanted || plain((fr as Record<string, string>)[`phase.${p.value}`] ?? "") === wanted);
  if (builtIn) return builtIn.value;
  return addPhase(title, after, t);
}

/** Brings one project's phase in line with its schedule. Returns the new phase when it changed. */
export async function syncProjectPhase(project: Project, t: Translate, current?: SchedulePhase | null): Promise<string | null> {
  if (project.status === "completed") return null;
  const cur = current === undefined ? await currentSchedulePhase(project.id) : current;
  if (!cur) return null;
  // set by hand and the schedule has not moved on since: leave it
  if (project.phase_manual === 1 && project.phase_manual_key === String(cur.id)) return null;
  const value = await phaseForTitle(cur.title, project.phase, t);
  if (value === project.phase && project.phase_manual !== 1) return null;
  await db.update(schema.projects).set({ phase: value, phase_manual: 0, phase_manual_key: null }).where(eq(schema.projects.id, project.id));
  return value;
}

/** An administrator picks the phase by hand: it stays until the schedule reaches its next phase. */
export async function setPhaseByHand(project: Project, value: string) {
  const cur = await currentSchedulePhase(project.id);
  await db.update(schema.projects).set({ phase: value, phase_manual: 1, phase_manual_key: cur ? String(cur.id) : null }).where(eq(schema.projects.id, project.id));
}

/** Goes back to following the schedule at once. */
export async function followSchedule(project: Project, t: Translate) {
  await db.update(schema.projects).set({ phase_manual: 0, phase_manual_key: null }).where(eq(schema.projects.id, project.id));
  await syncProjectPhase({ ...project, phase_manual: 0, phase_manual_key: null }, t);
}

/** Every running project at once (staff, when the app opens). Returns how many changed. */
export async function syncAllPhases(t: Translate): Promise<number> {
  await dbReady;
  const projects = (await db.select().from(schema.projects).where(and(ne(schema.projects.status, "completed")))) as Project[];
  const { tasks, schedules } = await tasksOf(projects.map((p) => p.id));
  const today = todayISO();
  let changed = 0;
  for (const p of projects) {
    const rows = runningTasks(p.id, tasks, schedules);
    const cur = pickCurrent(rows.filter((x) => x.kind === "phase"), rows, today);
    if (await syncProjectPhase(p, t, cur).catch(() => null)) changed++;
  }
  return changed;
}
