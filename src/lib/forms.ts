import { desc, eq } from "drizzle-orm";
import { db, dbReady, schema } from "../db";
import { cleanRule, formatNumber, loadNumbering, parseNumber } from "./form-numbering";
import type { Locale } from "./types";

export type FieldType = "text" | "longtext" | "date" | "time" | "number" | "yesno" | "select" | "photo" | "signature";

/** A photo answer is a list of pictures kept inside the form (stored as JSON in the answer). */
export type FormPhoto = { name: string; data: string };
export function photosOf(value: string | undefined): FormPhoto[] {
  if (!value) return [];
  try {
    const list = JSON.parse(value) as FormPhoto[];
    return Array.isArray(list) ? list.filter((p) => p && typeof p.data === "string") : [];
  } catch {
    return [];
  }
}

export type FormField = {
  id: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** For "select": the choices. */
  options?: string[];
  /** Filled in by itself on a new form: "user" puts the name of the person signed in (the foreman of the daily log). */
  prefill?: "user";
  /** For "text": the answer is written in block capitals (a name next to a signature). */
  caps?: boolean;
  /** For "number": hours worked, worked out from the ids of a start and an end time field of the same row. */
  calcHours?: [string, string];
};

/** Reads hours typed as 7,5 or 7.5 or 7:30 or 7h30 or 7 1/2, rounded to the nearest quarter hour. Empty when unreadable. */
export function parseQuarterHours(raw: string): string {
  const s = raw.trim().toLowerCase().replace(",", ".");
  if (!s) return "";
  let n: number | null = null;
  const hm = s.match(/^(\d+)\s*[h:]\s*(\d{1,2})?$/);
  const frac = s.match(/^(?:(\d+)\s+)?(\d)\s*\/\s*(\d)$/);
  if (hm) n = Number(hm[1]) + Number(hm[2] ?? 0) / 60;
  else if (frac && Number(frac[3]) > 0) n = Number(frac[1] ?? 0) + Number(frac[2]) / Number(frac[3]);
  else if (/^\d*\.?\d+$/.test(s)) n = Number(s);
  if (n === null || !Number.isFinite(n) || n < 0) return "";
  return String(Math.round(n * 4) / 4);
}

/** Hours between two "HH:MM" times, as a number with up to two decimals ("" when either is missing or the end is not after the start). */
export function hoursBetween(start: string | undefined, end: string | undefined): string {
  const m = (v?: string) => {
    const x = /^(\d{1,2}):(\d{2})/.exec(v ?? "");
    return x ? Number(x[1]) * 60 + Number(x[2]) : null;
  };
  const a = m(start);
  const b = m(end);
  if (a === null || b === null || b <= a) return "";
  return String(Math.round(((b - a) / 60) * 100) / 100);
}

/** Recomputes the calculated fields of a row after one of its answers changed. */
export function withCalculated(section: { fields: FormField[] }, row: Record<string, string>): Record<string, string> {
  const next = { ...row };
  for (const fl of section.fields) if (fl.calcHours) next[fl.id] = hoursBetween(row[fl.calcHours[0]], row[fl.calcHours[1]]);
  return next;
}

export type FormSection = {
  id: string;
  title?: string;
  /** A section that can be filled several times (several visitors, several workers…). */
  repeat?: boolean;
  /** Wording of the "add another" button for a repeating section. */
  addLabel?: string;
  fields: FormField[];
};

export type FormDef = { sections: FormSection[] };

/** What was answered: for every section, one row of answers (several rows when the section repeats). */
export type FormData = Record<string, Record<string, string>[]>;

export type FormTemplate = {
  /** "builtin:<slug>" or "custom:<id>". */
  key: string;
  name: string;
  description: string;
  def: FormDef;
  builtin: boolean;
  id?: number;
  /** For a standard form that was edited: its key. */
  baseKey?: string;
};

const f = (id: string, label: string, type: FieldType = "text", extra: Partial<FormField> = {}): FormField => ({ id, label, type, ...extra });

/** The three forms the company starts with. Wording follows the paper versions. */
export function builtinForms(locale: Locale): FormTemplate[] {
  const fr = locale === "fr";
  const yes = fr ? ["Oui", "Non"] : ["Yes", "No"];
  void yes;
  return [
    {
      key: "builtin:daily-log",
      builtin: true,
      name: fr ? "Journal quotidien du chantier de construction" : "Daily construction site log",
      description: fr ? "Contremaître, travail effectué par chaque travailleur ou sous-traitant et sommaire de la journée." : "Foreman, work done by each worker or subcontractor, and summary of the day.",
      def: {
        sections: [
          {
            id: "general",
            fields: [
              f("foreman", fr ? "Contremaître" : "Foreman", "text", { required: true, prefill: "user" }),
              f("date", "Date", "date", { required: true }),
            ],
          },
          {
            id: "workers",
            title: fr ? "Travail effectué par" : "Work done by",
            repeat: true,
            addLabel: fr ? "Ajouter un travailleur" : "Add a worker",
            fields: [
              f("name", fr ? "Nom du travailleur" : "Worker name"),
              f("supplier", fr ? "Sous-traitant / Fournisseur" : "Subcontractor / Supplier"),
              f("arrival", fr ? "Heure d’arrivée" : "Arrival time", "time"),
              f("departure", fr ? "Heure de départ" : "Departure time", "time"),
              f("hours", fr ? "Nombre d’heures effectuées" : "Hours worked", "number", { calcHours: ["arrival", "departure"] }),
            ],
          },
          {
            id: "summary",
            fields: [f("summary", fr ? "Sommaire du travail effectué aujourd’hui" : "Summary of today’s work", "longtext", { required: true })],
          },
          { id: "photos", title: "Photos", fields: [f("photos", "Photos", "photo")] },
        ],
      },
    },
    {
      key: "builtin:work-order",
      builtin: true,
      name: fr ? "Bon de travail" : "Work order",
      description: fr ? "Exécutant, temps alloué, description des travaux, matériel acheté et autorisation." : "Who did it, time spent, description of the work, material bought and authorisation.",
      def: {
        sections: [
          {
            id: "executant",
            title: fr ? "Exécutant" : "Performed by",
            fields: [
              f("employee", fr ? "Nom de l’employé" : "Employee name", "text", { required: true }),
              f("date", "Date", "date", { required: true }),
              f("site", fr ? "Chantier / Lieu des travaux (adresse)" : "Job site / Work address", "text", { required: true }),
            ],
          },
          {
            id: "time",
            title: fr ? "Temps alloué et d’exécution" : "Time allowed and spent",
            fields: [
              f("arrival", fr ? "Heure d’arrivée" : "Arrival time", "time", { required: true }),
              f("departure", fr ? "Heure de départ" : "Departure time", "time", { required: true }),
              f("hours", fr ? "Nombre d’heures effectuées" : "Hours worked", "number", { calcHours: ["arrival", "departure"] }),
            ],
          },
          {
            id: "description",
            title: "Description",
            fields: [
              f("report", fr ? "Compte-rendu / travaux effectués" : "Report / work done", "longtext", { required: true }),
              f("material", fr ? "Matériel acheté" : "Material bought", "yesno", { required: true }),
              f("remarks", fr ? "Remarque(s)" : "Remarks", "longtext"),
              f("photos", "Photos", "photo"),
            ],
          },
          {
            id: "authorized",
            title: fr ? "Autorisé par" : "Authorised by",
            fields: [
              f("signature", fr ? "Signature (client ou sous-traitant)" : "Signature (client or subcontractor)", "signature"),
              f("name", fr ? "Nom en lettres carrées" : "Name in block letters", "text", { caps: true }),
              f("date", "Date", "date"),
            ],
          },
        ],
      },
    },
    {
      key: "builtin:accident",
      builtin: true,
      name: fr ? "Formulaire d’accident de travail" : "Work accident form",
      description: fr ? "Employeur, victime et informations relatives à l’accident." : "Employer, victim and details of the accident.",
      def: {
        sections: [
          {
            id: "employer",
            title: fr ? "Employeur" : "Employer",
            fields: [
              f("supervisor", fr ? "Nom du superviseur sur les lieux lors de l’accident" : "Name of the supervisor on site at the time", "text", { required: true }),
              f("victim", fr ? "Nom de la victime de l’accident" : "Name of the victim", "text", { required: true }),
            ],
          },
          {
            id: "accident",
            title: fr ? "Les informations relatives à l’accident" : "Details of the accident",
            fields: [
              f("date", fr ? "Date de l’accident" : "Date of the accident", "date", { required: true }),
              f("time", fr ? "Heure de l’accident" : "Time of the accident", "time", { required: true }),
              f("place", fr ? "Lieu de l’accident" : "Place of the accident", "text", { required: true }),
              f("activity", fr ? "Activité de la victime lors de l’accident" : "Victim’s activity at the time", "text"),
              f("nature", fr ? "Nature de l’accident" : "Nature of the accident", "text"),
              f("damage", fr ? "Dommages à la victime suite à l’accident" : "Injuries to the victim", "longtext"),
              f("care", fr ? "Suite à l’accident, est-ce que la victime est allée à l’hôpital ou autre endroit pour recevoir des soins?" : "Did the victim go to a hospital or elsewhere for care?", "yesno", { required: true }),
              f("careWhere", fr ? "Si répondu oui à la question précédente, où est allée la victime?" : "If yes, where did the victim go?", "text"),
              f("careHow", fr ? "Si la victime est allée à un endroit pour recevoir des soins, comment y est-elle allée?" : "If the victim went somewhere for care, how did they get there?", "text"),
              f("returned", fr ? "Suite à l’accident de travail, est-ce que la victime est retournée au travail?" : "Did the victim return to work after the accident?", "yesno"),
              f("photos", "Photos", "photo"),
            ],
          },
        ],
      },
    },
  ];
}

/**
 * Forms whose every filled copy gets a running number (BT-0001, BT-0002…), kept with the filled form. The number is given when
 * the form is first saved and never changes; the binder lists the forms by it, then the date and who filled it.
 */
export const NUMBERED_FORMS: Record<string, { prefix: string; fr: string; en: string }> = {
  "builtin:work-order": { prefix: "BT", fr: "Numéro de bon travail", en: "Work order number" },
};

/** The number kept with a filled form, if it has one. */
export const numberOf = (data: FormData): string | null => data._meta?.[0]?.number || null;

/** The next free number for a numbered form: one more than the highest already used, across every project. */
export async function nextFormNumber(templateKey: string): Promise<string | null> {
  const rule = NUMBERED_FORMS[templateKey];
  if (!rule) return null;
  // The server numbers over every project; without a server (local development) the browser's database does it.
  try {
    const res = await fetch("/api/db", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "next_form_number", template_key: templateKey, prefix: rule.prefix }) });
    const out = (await res.json().catch(() => ({}))) as { number?: string; local?: boolean };
    if (res.ok && out.number) return out.number;
  } catch {
    /* fall back to the local count */
  }
  await dbReady;
  const cfg = cleanRule((await loadNumbering())[templateKey] ?? { prefix: rule.prefix });
  const rows = await db.select({ data: schema.form_entries.data }).from(schema.form_entries).where(eq(schema.form_entries.template_key, templateKey));
  let max = cfg.start - 1;
  for (const r of rows) {
    const n = parseNumber(cfg, numberOf(parseData(r.data)));
    if (n !== null) max = Math.max(max, n);
  }
  return formatNumber(cfg, max + 1);
}

/**
 * Gives a number to the numbered forms filled in before numbering existed, oldest first, continuing after the highest number
 * in use. Run by an administrator, who sees every project; nothing happens once every form has its number.
 */
export async function backfillFormNumbers(): Promise<number> {
  await dbReady;
  let done = 0;
  for (const [key, rule] of Object.entries(NUMBERED_FORMS)) {
    const rows = await db.select().from(schema.form_entries).where(eq(schema.form_entries.template_key, key));
    const missing = rows.filter((r) => !numberOf(parseData(r.data))).sort((a, b) => a.id - b.id);
    if (missing.length === 0) continue;
    const cfg = cleanRule((await loadNumbering())[key] ?? { prefix: rule.prefix });
    let max = cfg.start - 1;
    for (const r of rows) {
      const n = parseNumber(cfg, numberOf(parseData(r.data)));
      if (n !== null) max = Math.max(max, n);
    }
    for (const r of missing) {
      max += 1;
      const data = parseData(r.data);
      data._meta = [{ number: formatNumber(cfg, max) }];
      await db.update(schema.form_entries).set({ data: JSON.stringify(data) }).where(eq(schema.form_entries.id, r.id));
      done += 1;
    }
  }
  return done;
}

export const FIELD_TYPES: FieldType[] = ["text", "longtext", "date", "time", "number", "yesno", "select", "photo", "signature"];

/** One empty row of answers for a section. */
export const blankRow = (section: FormSection, today: string): Record<string, string> =>
  Object.fromEntries(section.fields.map((fl) => [fl.id, fl.type === "date" && fl.id === "date" ? today : ""]));

export const blankData = (def: FormDef, today: string): FormData => Object.fromEntries(def.sections.map((s) => [s.id, [blankRow(s, today)]]));

/** Labels of the required answers that are still empty. */
export function missingRequired(def: FormDef, data: FormData): string[] {
  const out: string[] = [];
  for (const s of def.sections) {
    (data[s.id] ?? []).forEach((row, i) => {
      for (const fl of s.fields) {
        const empty = fl.type === "photo" ? photosOf(row[fl.id]).length === 0 : !(row[fl.id] ?? "").trim();
        if (fl.required && empty) out.push(s.repeat && (data[s.id]?.length ?? 0) > 1 ? `${fl.label} (${i + 1})` : fl.label);
      }
    });
  }
  return out;
}

/** Answer shown for a field: Yes/No and similar are kept as typed. */
export const answerOf = (row: Record<string, string> | undefined, fl: FormField) => (row?.[fl.id] ?? "").trim();

export const parseDef = (raw: string): FormDef => {
  try {
    const parsed = JSON.parse(raw) as FormDef;
    return parsed && Array.isArray(parsed.sections) ? parsed : { sections: [] };
  } catch {
    return { sections: [] };
  }
};

export const parseData = (raw: string): FormData => {
  try {
    return JSON.parse(raw) as FormData;
  } catch {
    return {};
  }
};

export async function loadCustomTemplates(): Promise<FormTemplate[]> {
  await dbReady;
  const rows = await db.select().from(schema.form_templates).orderBy(desc(schema.form_templates.id));
  // An edited standard form keeps the standard form's key, so the forms already filled stay in the same binder divider.
  return rows.map((r) => ({ key: r.base_key || `custom:${r.id}`, baseKey: r.base_key ?? undefined, id: r.id, name: r.name, description: r.description ?? "", def: parseDef(r.definition), builtin: false }));
}

export async function saveCustomTemplate(input: { id?: number; name: string; description: string; def: FormDef; userId: number | null; baseKey?: string }) {
  await dbReady;
  const values = { name: input.name.trim(), description: input.description.trim() || null, definition: JSON.stringify(input.def) };
  if (input.id) await db.update(schema.form_templates).set(values).where(eq(schema.form_templates.id, input.id));
  else await db.insert(schema.form_templates).values({ ...values, base_key: input.baseKey ?? null, created_by: input.userId });
}

export async function deleteCustomTemplate(id: number) {
  await db.delete(schema.form_templates).where(eq(schema.form_templates.id, id));
}
