const DAY = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const isWeekend = (ms: number) => {
  const d = new Date(ms).getUTCDay();
  return d === 0 || d === 6;
};

/**
 * Working days (Monday to Friday) from the start to the end, both days counted: a task that starts and ends the same
 * weekday lasts 1 day. At least 1 once the dates are valid. Null when a date is missing or the end comes before the start.
 */
export function dayCount(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const a = utc(start);
  const b = utc(end);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  let n = 0;
  for (let t = a; t <= b; t += DAY) if (!isWeekend(t)) n++;
  return Math.max(1, n);
}

/** The end date of a task that starts on `start` and lasts `days` working days (the start day counts; weekends are skipped). */
export function endAfter(start: string, days: number): string {
  let t = utc(start);
  while (isWeekend(t)) t += DAY;
  let left = Math.max(1, days) - 1;
  while (left > 0) {
    t += DAY;
    if (!isWeekend(t)) left--;
  }
  return new Date(t).toISOString().slice(0, 10);
}

/** A whole number of days typed in a field, or null when it is not one (blank, 0, 2.5...). */
export function wholeDays(raw: string): number | null {
  const n = Number(raw);
  return raw.trim() !== "" && Number.isInteger(n) && n >= 1 ? n : null;
}
