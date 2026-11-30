import { Fragment, useCallback, useEffect, useState } from "react";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../db";
import { AUTO_NOTES_EVENT } from "@/lib/task-activity";
import { Link, NavLink, useLocation } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { visibleProjectModules } from "@/lib/permissions";
import { PROJECT_NAV_GROUPS, projectSectionPath } from "@/lib/project-nav";
import { projectColor } from "@/lib/project-colors";
import { cn } from "@/lib/utils";
import type { Project } from "@/lib/types";

/**
 * The project's own menu, across the top of its page. The main sidebar never changes: this bar carries
 * every section of the project (overview, plan, field, controls) as pills, in the project's color.
 */
export function ProjectTopNav({ project, backLabel }: { project: Project; backLabel: string }) {
  const { t } = useI18n();
  const { user, permissions } = useAuth();
  const color = projectColor(project);
  // Administrators see how many automatic notes (late or stalled tasks) are waiting on the Notes tab.
  const isAdmin = Boolean(user?.is_admin) && user?.view_as !== "client";
  const [autoCount, setAutoCount] = useState(0);
  const countAuto = useCallback(async () => {
    if (!isAdmin) return;
    const rows = await db.select({ id: schema.project_notes.id }).from(schema.project_notes).where(and(eq(schema.project_notes.project_id, project.id), eq(schema.project_notes.auto, 1), eq(schema.project_notes.dismissed, 0)));
    setAutoCount(rows.length);
  }, [isAdmin, project.id]);
  useEffect(() => {
    void countAuto();
    window.addEventListener(AUTO_NOTES_EVENT, countAuto);
    return () => window.removeEventListener(AUTO_NOTES_EVENT, countAuto);
  }, [countAuto]);
  const { pathname } = useLocation();
  useEffect(() => {
    // Phone: the tabs scroll sideways, so the open one is brought into view.
    document.querySelector("[data-project-nav] [aria-current='page']")?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [pathname]);
  const allowed = visibleProjectModules(user, permissions, project.id);
  const groups = PROJECT_NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((n) => allowed.includes(n.id)) })).filter((g) => g.items.length > 0);

  return (
    <div className="sticky top-[3.75rem] z-20 mb-5">
      <div
        className="frx-glass flex items-center gap-1 border border-[color:var(--glass-edge)] p-1.5"
        style={{ boxShadow: `var(--glass-shadow), 0 10px 30px -18px ${color}` }}
      >
        <Link
          to="/documents/projects"
          title={backLabel}
          aria-label={backLabel}
          className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          <span className="hidden xl:inline">{backLabel}</span>
        </Link>
        <span className="h-6 w-px shrink-0 bg-border" aria-hidden />

        {/* Phone: one scrolling row (the active tab is brought into view); from sm up the tabs wrap as before. */}
        <div data-project-nav className="flex min-w-0 flex-1 flex-nowrap items-center gap-x-1 gap-y-2 overflow-x-auto px-1 pb-2 [scrollbar-width:none] sm:flex-wrap sm:pb-0 sm:overflow-visible [&::-webkit-scrollbar]:hidden">
          {groups.map((group, gi) => (
            <Fragment key={group.id}>
              {gi > 0 ? <span className="mx-1 hidden h-5 w-px shrink-0 bg-border sm:block" aria-hidden /> : null}
              {group.items.map((item) => (
                <NavLink
                  key={item.id}
                  to={projectSectionPath(project.id, item.id)}
                  end={item.id === "dashboard"}
                  className={({ isActive }) =>
                    cn(
                      "group relative flex h-10 shrink-0 items-center gap-2 rounded-xl px-3.5 text-[13.5px] font-medium whitespace-nowrap transition-all duration-200",
                      isActive ? "text-foreground" : "text-muted-foreground hover:-translate-y-px hover:bg-foreground/5 hover:text-foreground",
                    )
                  }
                  style={({ isActive }) =>
                    isActive
                      ? {
                          background: `linear-gradient(180deg, color-mix(in srgb, ${color} 24%, transparent), color-mix(in srgb, ${color} 10%, transparent))`,
                          boxShadow: `inset 0 1px 0 rgba(255,255,255,0.35), inset 0 0 0 1px color-mix(in srgb, ${color} 40%, transparent), 0 6px 14px -8px ${color}`,
                        }
                      : undefined
                  }
                >
                  {({ isActive }) => (
                    <>
                      <item.icon className="size-[17px] shrink-0 transition-colors" style={isActive ? { color } : undefined} />
                      {t(item.labelKey)}
                      {item.id === "notes" && autoCount > 0 ? <span className="ml-0.5 rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-black tabular-nums">{autoCount}</span> : null}
                      {isActive ? <span className="absolute inset-x-3 -bottom-1.5 h-[3px] rounded-full" style={{ background: color, boxShadow: `0 0 10px ${color}` }} /> : null}
                    </>
                  )}
                </NavLink>
              ))}
            </Fragment>
          ))}
        </div>

        {/* who we are in */}
        <div className="hidden shrink-0 items-center gap-2 border-l pl-3 pr-2 lg:flex">
          <span className="size-2.5 rounded-full" style={{ background: color, boxShadow: `0 0 0 3px color-mix(in srgb, ${color} 28%, transparent)` }} />
          <span className="font-display text-sm tracking-wide text-muted-foreground">{project.project_number}</span>
        </div>
      </div>
    </div>
  );
}
