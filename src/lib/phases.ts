import { useEffect, useMemo, useState } from "react";
import { asc, eq } from "drizzle-orm";
import { db, dbReady, schema } from "../db";
import { PROJECT_PHASES } from "@/lib/constants";
import { labelize } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/en";

/**
 * A project's phase is one of the built-in phases or one a staff member added later (kept in project_phases so it is
 * offered everywhere from then on). A phase can be taken off the quick list (hidden): projects that already use it keep
 * it and it still has its name everywhere, it is just no longer offered when choosing. Every screen that shows or picks
 * a phase goes through here.
 */
export type PhaseOption = { value: string; label: string; custom: boolean; hidden: boolean; order: number; id: number };
type Translate = (key: MessageKey) => string;
type Row = { id: number; value: string; label: string; sort_order: number; hidden: number };

const EVENT = "frx-phases-changed";

async function readRows(): Promise<Row[]> {
  await dbReady;
  return db.select().from(schema.project_phases).orderBy(asc(schema.project_phases.sort_order), asc(schema.project_phases.id));
}

/** Built-in phases first (10, 20, 30…), the added ones slotted in by their own order. */
function merge(rows: Row[], t: Translate): PhaseOption[] {
  const builtIn = new Set<string>(PROJECT_PHASES.map((p) => p.value));
  const base: PhaseOption[] = PROJECT_PHASES.map((p, i) => ({
    value: p.value,
    label: t(`phase.${p.value}` as MessageKey),
    custom: false,
    // a row with a built-in value only records that it was hidden
    hidden: rows.some((r) => r.value === p.value && r.hidden === 1),
    order: (i + 1) * 10,
    id: 0,
  }));
  const extra: PhaseOption[] = rows.filter((r) => !builtIn.has(r.value)).map((r) => ({ value: r.value, label: r.label, custom: true, hidden: r.hidden === 1, order: r.sort_order, id: r.id }));
  return [...base, ...extra].sort((a, b) => a.order - b.order || a.id - b.id);
}

const labeller = (phases: PhaseOption[]) => (value: string | null | undefined) => (value ? phases.find((p) => p.value === value)?.label ?? labelize(value) : "—");

export function usePhases() {
  const { t } = useI18n();
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    let on = true;
    const run = () => void readRows().then((r) => on && setRows(r)).catch(() => undefined);
    run();
    window.addEventListener(EVENT, run);
    return () => {
      on = false;
      window.removeEventListener(EVENT, run);
    };
  }, []);
  /** `phases` is every phase there is (to name them and to filter by); `quick` leaves out the hidden ones. */
  const phases = useMemo(() => merge(rows, t as Translate), [rows, t]);
  return {
    phases,
    labelOf: useMemo(() => labeller(phases), [phases]),
    /** What to offer when choosing: the visible phases, plus the one already in use even if it was hidden. */
    choices: (current?: string | null) => phases.filter((p) => !p.hidden || p.value === current),
  };
}

/** Every phase there is (hidden ones included), for code that is not a component. */
export async function loadPhases(t: Translate) {
  return { phases: merge(await readRows().catch(() => []), t) };
}

/** For code that is not a component (reports): the label of any phase, added ones included. */
export async function phaseLabeler(t: Translate) {
  return labeller(merge(await readRows().catch(() => []), t));
}

const slug = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "phase";

const changed = () => window.dispatchEvent(new Event(EVENT));

/**
 * Adds a phase to the quick list. It is slotted right after `after` (the project's current phase), so the progress bar
 * stays in a sensible order. A name that already exists is reused, never duplicated; if it had been hidden it comes back.
 */
export async function addPhase(rawLabel: string, after: string | null, t: Translate): Promise<string> {
  const label = rawLabel.trim().replace(/\s+/g, " ");
  const rows = await readRows();
  const phases = merge(rows, t);
  const same = phases.find((p) => p.label.toLowerCase() === label.toLowerCase());
  if (same) {
    if (same.hidden) {
      await db.update(schema.project_phases).set({ hidden: 0 }).where(eq(schema.project_phases.value, same.value));
      changed();
    }
    return same.value;
  }
  let value = `x_${slug(label)}`;
  for (let n = 2; phases.some((p) => p.value === value); n++) value = `x_${slug(label)}_${n}`;
  const anchor = phases.find((p) => p.value === after);
  const sort_order = anchor ? anchor.order + 5 : (phases[phases.length - 1]?.order ?? 0) + 10;
  await db.insert(schema.project_phases).values({ value, label, sort_order, hidden: 0 });
  changed();
  return value;
}

/** Takes a phase off the quick list. Projects keep it; its name is still known everywhere. */
export async function hidePhase(value: string) {
  const rows = await readRows();
  if (rows.some((r) => r.value === value)) await db.update(schema.project_phases).set({ hidden: 1 }).where(eq(schema.project_phases.value, value));
  else await db.insert(schema.project_phases).values({ value, label: "", sort_order: 0, hidden: 1 });
  changed();
}
