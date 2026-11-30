import { postNotify, type NotifyChannel, type NotifyResult } from "./notify";

/** What can be told to the people of a project, each with its own switch and the way (email, text message). */
export type EventKind = "task" | "billing" | "qrt_answer" | "document" | "schedule";
export type EventPref = { on: boolean; email: boolean; sms: boolean };
const key = (kind: EventKind) => `frx.notify.${kind}`;

/**
 * The switch is a choice made for ONE action: it starts off every time and goes back to off once the notification is sent, so an
 * administrator decides again at each action. Only the way (email, text message) is remembered between actions.
 */
const live: Partial<Record<EventKind, boolean>> = {};
const RESET_EVENT = "frx:notify-reset";

export function readEventPref(kind: EventKind): EventPref {
  let channels = { email: true, sms: false };
  try {
    const raw = localStorage.getItem(key(kind));
    if (raw) channels = { ...channels, ...(JSON.parse(raw) as Partial<typeof channels>) };
  } catch {
    /* storage unavailable */
  }
  return { on: live[kind] === true, email: channels.email, sms: channels.sms };
}

export function writeEventPref(kind: EventKind, pref: EventPref) {
  live[kind] = pref.on;
  try {
    localStorage.setItem(key(kind), JSON.stringify({ email: pref.email, sms: pref.sms }));
  } catch {
    /* storage unavailable */
  }
}

/** Puts the switch back to off (and tells any switch on screen), so the next action starts without a notification. */
export function resetEventSwitch(kind: EventKind) {
  live[kind] = false;
  try {
    window.dispatchEvent(new CustomEvent(RESET_EVENT, { detail: kind }));
  } catch {
    /* no window */
  }
}

/** Calls `fn` when the switch of this kind was reset after a send. Returns the way to stop listening. */
export function onEventSwitchReset(kind: EventKind, fn: () => void) {
  const handler = (e: Event) => {
    if ((e as CustomEvent).detail === kind) fn();
  };
  window.addEventListener(RESET_EVENT, handler);
  return () => window.removeEventListener(RESET_EVENT, handler);
}

/**
 * Tells the project's clients and/or staff about something that just happened, when the administrator turned the switch on for
 * this action. Off by default, so nothing is sent unless it was asked for; the server finds who to tell. The switch goes back to
 * off after the send, unless `keepOn` (a drawer where several edits follow one another).
 * Returns null when the switch is off.
 */
export async function notifyProjectEvent(input: { kind: EventKind; projectId: number; audience: "clients" | "staff" | "both"; subject: string; text: string; keepOn?: boolean }): Promise<NotifyResult | null> {
  const pref = readEventPref(input.kind);
  if (!pref.on) return null;
  if (!input.keepOn) resetEventSwitch(input.kind);
  const channels: NotifyChannel[] = [...(pref.email ? (["email"] as const) : []), ...(pref.sms ? (["sms"] as const) : [])];
  if (channels.length === 0) return null;
  return postNotify({ project_id: input.projectId, audience: input.audience, channels, subject: input.subject, text: input.text });
}
