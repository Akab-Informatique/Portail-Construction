import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { formatDate, formatMonth, todayISO } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatusBadge } from "@/components/StatusBadge";
import { projectColor } from "@/lib/project-colors";
import { cn } from "@/lib/utils";
import type { Project } from "@/lib/types";

export type CalendarMark = {
  id: string;
  date: string;
  title: string;
  kind: string;
  projectId: number;
  projectName: string;
  color: string;
};

export function marksFromPortfolio(
  projects: Project[],
  events: { id: number; event_date: string; title: string; event_type: string; project_id: number }[],
  tasks: { id: number; end_date: string | null; title: string; project_id: number }[],
  rfis: { id: number; due_date: string | null; number: string; title: string; project_id: number }[],
  punch: { id: number; due_date: string | null; title: string; project_id: number }[],
): CalendarMark[] {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const info = (id: number) => ({ projectName: byId.get(id)?.name ?? "", color: byId.get(id) ? projectColor(byId.get(id)!) : projectColor({}) });
  const list: CalendarMark[] = [];
  events.forEach((e) => {
    list.push({ id: `e-${e.id}`, date: e.event_date, title: e.title, kind: e.event_type, projectId: e.project_id, ...info(e.project_id) });
  });
  tasks.forEach((task) => {
    if (!task.end_date) return;
    list.push({ id: `t-${task.id}`, date: task.end_date, title: task.title, kind: "task", projectId: task.project_id, ...info(task.project_id) });
  });
  rfis.forEach((r) => {
    if (!r.due_date) return;
    list.push({ id: `r-${r.id}`, date: r.due_date, title: `${r.number} · ${r.title}`, kind: "rfi", projectId: r.project_id, ...info(r.project_id) });
  });
  punch.forEach((p) => {
    if (!p.due_date) return;
    list.push({ id: `p-${p.id}`, date: p.due_date, title: p.title, kind: "punch", projectId: p.project_id, ...info(p.project_id) });
  });
  projects.forEach((p) => {
    if (p.start_date) list.push({ id: `ps-${p.id}`, date: p.start_date, title: p.name, kind: "start", projectId: p.id, ...info(p.id) });
    if (p.end_date) list.push({ id: `pe-${p.id}`, date: p.end_date, title: p.name, kind: "milestone", projectId: p.id, ...info(p.id) });
  });
  return list.sort((a, b) => a.date.localeCompare(b.date));
}

const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const LANE = 20;
const BAR_TOP = 22;

type Segment = { project: Project; s: number; e: number; lane: number; startsHere: boolean; endsHere: boolean };

/** One continuous bar per project per week, stacked in lanes so they never overlap. */
function weekSegments(projects: Project[], days: string[]): { segments: Segment[]; lanes: number } {
  const first = days[0];
  const last = days[days.length - 1];
  const raw: Omit<Segment, "lane">[] = [];
  for (const project of projects) {
    let a = project.start_date || project.end_date;
    let b = project.end_date || project.start_date;
    if (!a || !b) continue;
    if (b < a) [a, b] = [b, a];
    if (b < first || a > last) continue;
    // With weekends left out, a date that falls on one lands on the nearest shown day.
    const s = days.findIndex((d) => d >= a);
    const e = days.length - 1 - [...days].reverse().findIndex((d) => d <= b);
    if (s < 0 || e < s || e > days.length - 1) continue;
    raw.push({ project, s, e, startsHere: a >= first, endsHere: b <= last });
  }
  raw.sort((x, y) => x.s - y.s || y.e - x.e || x.project.id - y.project.id);
  const laneEnds: number[] = [];
  const segments = raw.map((seg) => {
    let lane = laneEnds.findIndex((end) => end < seg.s);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = seg.e;
    return { ...seg, lane };
  });
  return { segments, lanes: laneEnds.length };
}

export function PortfolioCalendar({
  marks,
  projects = [],
  title,
  weekdaysOnly = false,
}: {
  marks: CalendarMark[];
  projects?: Project[];
  title?: string;
  /** Monday to Friday only: no Saturday and Sunday columns; a task due on a weekend shows on the Friday before. */
  weekdaysOnly?: boolean;
}) {
  const { t, locale } = useI18n();
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [selected, setSelected] = useState(todayISO());
  /** Phone only: the list of every project's color is folded away until asked for. */
  const [legendOpen, setLegendOpen] = useState(false);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const today = todayISO();

  // Whole weeks, so a bar can run straight through the month edges.
  const weeks = useMemo(() => {
    const lead = new Date(year, month, 1).getDay();
    const count = Math.ceil((lead + new Date(year, month + 1, 0).getDate()) / 7);
    return Array.from({ length: count }, (_, w) => {
      const week = Array.from({ length: 7 }, (_, d) => isoOf(new Date(year, month, 1 - lead + w * 7 + d)));
      return weekdaysOnly ? week.slice(1, 6) : week;
    });
  }, [year, month, weekdaysOnly]);

  const shownMarks = useMemo(() => {
    if (!weekdaysOnly) return marks;
    // A task due on a Saturday or Sunday is shown on the Friday before.
    return marks.map((m) => {
      if (m.kind !== "task") return m;
      const d = new Date(`${m.date}T00:00:00`);
      const dow = d.getDay();
      if (dow !== 0 && dow !== 6) return m;
      d.setDate(d.getDate() - (dow === 0 ? 2 : 1));
      return { ...m, date: isoOf(d) };
    });
  }, [marks, weekdaysOnly]);
  const chipMarks = useMemo(() => shownMarks.filter((m) => m.kind !== "start" && m.kind !== "milestone"), [shownMarks]);
  const dayItems = shownMarks.filter((item) => item.date === selected);
  const upcoming = shownMarks.filter((item) => item.date >= today).slice(0, 8);
  const legend = projects.filter((p) => p.start_date || p.end_date);
  const activeOnDay = legend.filter((p) => {
    const a = p.start_date || p.end_date!;
    const b = p.end_date || p.start_date!;
    return (a <= b ? a : b) <= selected && selected <= (a <= b ? b : a);
  });

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold tracking-tight">{title ?? t("dash.calendar")}</h2>
          <p className="text-sm text-muted-foreground">{formatMonth(cursor, locale)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon-sm" aria-label={t("project.cal.prev")} onClick={() => setCursor(new Date(year, month - 1, 1))}>
            <ChevronLeft className="size-4" />
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const n = new Date();
              setCursor(new Date(n.getFullYear(), n.getMonth(), 1));
              setSelected(todayISO());
            }}
          >
            {t("project.cal.today")}
          </Button>
          <Button variant="outline" size="icon-sm" aria-label={t("project.cal.next")} onClick={() => setCursor(new Date(year, month + 1, 1))}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>

      {legend.length > 1 ? (
        <button type="button" aria-expanded={legendOpen} onClick={() => setLegendOpen((v) => !v)} className="mb-3 flex items-center gap-1.5 text-xs font-medium text-muted-foreground sm:hidden">
          <ChevronDown className={cn("size-3.5 transition-transform", legendOpen && "rotate-180")} />
          {t("nav.projects")} ({legend.length})
        </button>
      ) : null}
      {legend.length > 0 ? (
        <div className={cn("mb-3 flex-wrap gap-x-4 gap-y-1.5 sm:flex", legendOpen ? "flex" : "hidden")}>
          {legend.map((p) => (
            <Link key={p.id} to={`/projects/${p.id}`} className="flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground">
              <span className="size-2.5 rounded-full shadow-[0_0_0_2px_rgba(255,255,255,0.5)]" style={{ background: projectColor(p) }} />
              {p.name}
            </Link>
          ))}
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(240px,0.8fr)]">
        <div>
          <div className={cn("mb-1 grid gap-1 text-center text-[11px] font-medium text-muted-foreground", weekdaysOnly ? "grid-cols-5" : "grid-cols-7")}>
            {(weekdaysOnly ? (["Mon", "Tue", "Wed", "Thu", "Fri"] as const) : (["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const)).map((d) => (
              <div key={d} className="py-1">
                {t(`cal.${d}`)}
              </div>
            ))}
          </div>
          <div className="space-y-1">
            {weeks.map((days) => {
              const { segments, lanes } = weekSegments(projects, days);
              return (
                <div key={days[0]} className="relative">
                  <div className={cn("grid gap-1", weekdaysOnly ? "grid-cols-5" : "grid-cols-7")}>
                    {days.map((key) => {
                      const dayMarks = chipMarks.filter((item) => item.date === key);
                      const inMonth = Number(key.slice(5, 7)) - 1 === month;
                      const isSel = key === selected;
                      const isToday = key === today;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setSelected(key)}
                          style={{ "--cell-h": `${BAR_TOP + lanes * LANE + 40}px`, "--lane-gap": `${lanes * LANE + 2}px` } as React.CSSProperties}
                          className={cn(
                            "frx-cell flex min-h-[52px] flex-col items-stretch justify-start rounded-md border p-0.5 text-left transition-all sm:min-h-[var(--cell-h)] sm:p-1",
                            isSel ? "border-primary bg-primary/10 shadow-[0_6px_18px_-8px_var(--primary)]" : "hover:-translate-y-px",
                            isToday && !isSel && "border-primary/50",
                            !inMonth && "opacity-45",
                          )}
                        >
                          <div className={cn("text-[11px] tabular-nums", isToday ? "font-bold text-primary" : "text-muted-foreground")}>{Number(key.slice(8))}</div>
                          {/* Phone: colored dots (projects running that day, then the day's events) instead of bars and labels. */}
                          <div className="mt-1 flex flex-wrap items-center justify-center gap-0.5 sm:hidden">
                            {[...segments.filter((s) => s.s <= days.indexOf(key) && s.e >= days.indexOf(key)).map((s) => ({ id: `p${s.project.id}`, color: projectColor(s.project) })), ...dayMarks.map((e) => ({ id: e.id, color: e.color }))]
                              .slice(0, 4)
                              .map((d) => (
                                <span key={d.id} className="size-1.5 rounded-full" style={{ background: d.color }} />
                              ))}
                          </div>
                          <div className="hidden sm:mt-[var(--lane-gap)] sm:block">
                            {dayMarks.slice(0, 2).map((e) => (
                              <div
                                key={e.id}
                                className="truncate rounded px-1 text-[10px] font-medium"
                                style={{ background: `color-mix(in srgb, ${e.color} 18%, transparent)`, color: e.color, boxShadow: `inset 2px 0 0 ${e.color}` }}
                              >
                                {e.title}
                              </div>
                            ))}
                            {dayMarks.length > 2 ? <div className="mt-0.5 rounded bg-foreground/10 px-1 text-[10px] font-semibold text-muted-foreground" title={dayMarks.slice(2).map((e) => e.title).join(", ")}>+{dayMarks.length - 2}</div> : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {segments.length > 0 ? (
                    <div className={cn("pointer-events-none absolute inset-x-0 hidden gap-x-1 sm:grid", weekdaysOnly ? "grid-cols-5" : "grid-cols-7")} style={{ top: BAR_TOP, gridAutoRows: `${LANE - 3}px`, rowGap: 3 }}>
                      {segments.map((seg) => {
                        const c = projectColor(seg.project);
                        return (
                          <Link
                            key={seg.project.id}
                            to={`/projects/${seg.project.id}`}
                            title={`${seg.project.name} · ${formatDate(seg.project.start_date || seg.project.end_date!, locale)} → ${formatDate(seg.project.end_date || seg.project.start_date!, locale)}`}
                            className={cn(
                              "pointer-events-auto flex items-center truncate px-2 text-[10px] font-semibold text-white transition-[filter,transform] hover:z-10 hover:brightness-110",
                              seg.startsHere ? "rounded-l-full" : "rounded-l-none",
                              seg.endsHere ? "rounded-r-full" : "rounded-r-none",
                            )}
                            style={{
                              gridColumn: `${seg.s + 1} / ${seg.e + 2}`,
                              gridRow: seg.lane + 1,
                              background: `linear-gradient(180deg, color-mix(in srgb, ${c} 78%, white), ${c} 55%, color-mix(in srgb, ${c} 85%, black))`,
                              boxShadow: `inset 0 1px 0 rgba(255,255,255,0.45), 0 3px 8px -3px ${c}`,
                              textShadow: "0 1px 1px rgba(0,0,0,0.35)",
                            }}
                          >
                            <span className="truncate">{seg.project.name}</span>
                          </Link>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
        <div className="space-y-4">
          <Card className="gap-2 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{formatDate(selected, locale)}</p>
            {/* Phone: the projects running on that day (the bars are not drawn on a small screen). */}
            {activeOnDay.length > 0 ? (
              <ul className="space-y-1.5 border-b pb-2 sm:hidden">
                {activeOnDay.slice(0, 5).map((p) => (
                  <li key={p.id}>
                    <Link to={`/projects/${p.id}`} className="flex items-center gap-2 text-sm">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: projectColor(p) }} />
                      <span className="min-w-0 truncate">{p.name}</span>
                    </Link>
                  </li>
                ))}
                {activeOnDay.length > 5 ? <li className="text-xs text-muted-foreground">+{activeOnDay.length - 5}</li> : null}
              </ul>
            ) : null}
            {dayItems.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("project.cal.emptyDay")}</p>
            ) : (
              <ul className="space-y-2">
                {dayItems.map((item) => (
                  <li key={item.id}>
                    <Link to={`/projects/${item.projectId}`} className="flex items-start justify-between gap-2 text-sm hover:text-primary">
                      <span className="flex min-w-0 items-start gap-2">
                        <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: item.color }} />
                        <span className="min-w-0">
                          <span className="block font-medium">{item.title}</span>
                          <span className="block text-xs text-muted-foreground">{item.projectName}</span>
                        </span>
                      </span>
                      <StatusBadge value={item.kind} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="gap-2 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{t("project.cal.upcoming")}</p>
            <ul className="space-y-2">
              {upcoming.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2 text-sm">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="size-2 shrink-0 rounded-full" style={{ background: item.color }} />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{item.title}</p>
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {formatDate(item.date, locale)} · {item.projectName}
                      </p>
                    </div>
                  </div>
                  <StatusBadge value={item.kind} />
                </li>
              ))}
              {upcoming.length === 0 ? <li className="text-sm text-muted-foreground">{t("project.cal.emptyDay")}</li> : null}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
