import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { desc, eq } from "drizzle-orm";
import { ArrowDownUp, Check, Filter, Loader2, Lock, Mic, NotebookPen, Plus, Search, Send, Square, Trash2 } from "lucide-react";
import { db, dbReady, schema } from "../db";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/en";
import { useWorkspace } from "@/lib/workspace";
import { formatDateTime } from "@/lib/format";
import { projectColor } from "@/lib/project-colors";
import { copyAttachments, removeAttachmentsOf } from "@/lib/project-files";
import { NOTES_EVENT, deletePersonalNote, deleteProjectNote, notifyNotesChanged, projectNoteText, pushToProjectNote, reconcileNotebook } from "@/lib/notes-sync";
import { Attachments } from "@/components/project/Attachments";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

type Note = typeof schema.personal_notes.$inferSelect;
type Visibility = "internal" | "everyone" | "admin";
type Draft = { title: string; body: string; project_id: string };
const VISIBILITIES: Visibility[] = ["internal", "everyone", "admin"];
/** The notebook's own files hang on the note and belong to no project. */
const NO_PROJECT = 0;
const SAVE_DELAY = 700;

const stamp = () => new Date().toISOString();
const draftValues = (d: Draft) => ({ title: d.title, body: d.body, project_id: d.project_id === "none" ? null : Number(d.project_id), updated_on: stamp() });

/** Says at a glance whether a page stays in the notebook (private) or has been sent to its project. */
function ShareBadge({ shared, visibility }: { shared: boolean; visibility: string | null }) {
  const { t } = useI18n();
  return shared ? (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-100 px-1.5 py-px text-[10px] font-medium text-emerald-800"
      title={t(`nb.vis.${visibility || "internal"}` as MessageKey)}
    >
      <Send className="size-2.5" />
      {t("nb.badge.shared")}
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#e6e1d1] px-1.5 py-px text-[10px] font-medium text-[#6b665a]">
      <Lock className="size-2.5" />
      {t("nb.badge.private")}
    </span>
  );
}
/**
 * Each employee's private notebook: notes with photos and files, optionally tied to a project. A note tied to a
 * project can be sent to that project's notes and shown there as internal, site (visible to the client) or admin only.
 */
export function NotebookPage() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const { projects } = useWorkspace();
  const [notes, setNotes] = useState<Note[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  // "administrators only" is offered to administrators alone (not while they view the portal as a client)
  const isAdminUser = Boolean(user?.is_admin) && user?.view_as !== "client";
  const [filter, setFilter] = useState("all");
  const [newestFirst, setNewestFirst] = useState(true);
  const [draft, setDraft] = useState<Draft>({ title: "", body: "", project_id: "none" });
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [visibilityState, setVisibility] = useState<Visibility>("internal");
  const [shareError, setShareError] = useState("");
  const [sending, setSending] = useState(false);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(draft);
  latest.current = draft;
  const notesRef = useRef<Note[]>([]);
  notesRef.current = notes;
  const selectedRef = useRef<number | null>(null);
  selectedRef.current = selected;
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const recognition = useRef<{ stop: () => void } | null>(null);
  const changeRef = useRef<(patch: Partial<Draft>) => void>(() => undefined);

  const load = useCallback(async () => {
    await dbReady;
    if (!user) return;
    const read = () => db.select().from(schema.personal_notes).where(eq(schema.personal_notes.user_id, user.id)).orderBy(desc(schema.personal_notes.updated_on), desc(schema.personal_notes.id));
    let rows = await read();
    // a page whose project note was edited or deleted in the project catches up with it
    if (await reconcileNotebook(rows).catch(() => false)) rows = await read();
    setNotes(rows);
    // the open page shows what the project changed, unless there are keystrokes still waiting to be saved
    const open = rows.find((n) => n.id === selectedRef.current);
    if (open && !dirty.current) {
      setDraft({ title: open.title, body: open.body, project_id: open.project_id ? String(open.project_id) : "none" });
      setVisibility((open.shared_visibility as Visibility) || "internal");
    }
    return rows;
  }, [user]);

  useEffect(() => {
    void load().then((rows) => rows?.length && setSelected((cur) => cur ?? rows[0].id));
    const on = () => void load();
    window.addEventListener(NOTES_EVENT, on);
    return () => window.removeEventListener(NOTES_EVENT, on);
  }, [load]);

  const note = notes.find((n) => n.id === selected) ?? null;
  const projectOf = (id: number | null) => projects.find((p) => p.id === id);

  // open a note: load it into the editor
  useEffect(() => {
    window.clearTimeout(timer.current);
    dirty.current = false;
    setState("idle");
    const opened = notes.find((n) => n.id === selected);
    if (opened) {
      setDraft({ title: opened.title, body: opened.body, project_id: opened.project_id ? String(opened.project_id) : "none" });
      setVisibility((opened.shared_visibility as Visibility) || "internal");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const save = useCallback(
    async (id: number, value: Draft) => {
      setState("saving");
      await db.update(schema.personal_notes).set(draftValues(value)).where(eq(schema.personal_notes.id, id));
      dirty.current = false;
      // a page already sent to its project keeps that project note in step, as it is edited
      const page = notesRef.current.find((n) => n.id === id);
      if (page?.shared_note_id && page.project_id === (value.project_id === "none" ? null : Number(value.project_id))) await pushToProjectNote(page, value);
      setState("saved");
      await load();
    },
    [load],
  );

  const change = (patch: Partial<Draft>) => {
    if (!selected) return;
    const next = { ...draft, ...patch };
    setDraft(next);
    dirty.current = true;
    setState("saving");
    window.clearTimeout(timer.current);
    const id = selected;
    timer.current = window.setTimeout(() => void save(id, next), SAVE_DELAY);
  };

  changeRef.current = change;

  // dictation: the browser's speech recognition types what is said at the end of the page
  function stopVoice() {
    recognition.current?.stop();
    recognition.current = null;
    setListening(false);
  }
  function toggleVoice() {
    if (listening) return stopVoice();
    const Ctor = (window as unknown as { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => any }).webkitSpeechRecognition;
    if (!Ctor) return setVoiceError(t("nb.voiceUnsupported"));
    setVoiceError("");
    const rec = new Ctor();
    rec.lang = locale === "fr" ? "fr-CA" : "en-CA";
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => {
      let said = "";
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) said += e.results[i][0].transcript;
      said = said.trim();
      if (!said) return;
      const body = latest.current.body;
      changeRef.current({ body: body && !/\s$/.test(body) ? `${body} ${said}` : `${body}${said}` });
    };
    rec.onerror = (e: { error: string }) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") setVoiceError(t("nb.voiceDenied"));
      else if (e.error === "audio-capture") setVoiceError(t("nb.voiceNoMic"));
      else if (e.error === "network") setVoiceError(t("nb.voiceNetwork"));
    };
    rec.onend = () => {
      recognition.current = null;
      setListening(false);
    };
    recognition.current = rec;
    setListening(true);
    rec.start();
  }
  // leaving the page or switching notes ends the dictation
  useEffect(() => stopVoice, [selected]);

  // switching notes or leaving the page must not lose the last keystrokes
  useEffect(() => {
    const id = selected;
    return () => {
      if (dirty.current && id) {
        window.clearTimeout(timer.current);
        const page = notesRef.current.find((n) => n.id === id);
        void db
          .update(schema.personal_notes)
          .set(draftValues(latest.current))
          .where(eq(schema.personal_notes.id, id))
          .then(() => (page?.shared_note_id ? pushToProjectNote(page, latest.current) : undefined));
      }
    };
  }, [selected]);

  async function create() {
    if (!user) return;
    const [row] = await db.insert(schema.personal_notes).values({ user_id: user.id, title: "", body: "", created_on: stamp(), updated_on: stamp() }).returning();
    await load();
    setSelected(row.id);
  }

  async function remove(n: Note) {
    if (!window.confirm(n.shared_note_id ? t("nb.confirmDeleteShared") : t("nb.confirmDelete"))) return;
    window.clearTimeout(timer.current);
    dirty.current = false;
    // the copy sent to the project goes too, with its files and comments
    await deletePersonalNote(n);
    const rows = await load();
    setSelected(rows?.[0]?.id ?? null);
  }

  async function sendToProject(visibility: Visibility = visibilityState) {
    if (!note || !user || draft.project_id === "none") return;
    if (!projectNoteText(draft)) return setShareError(t("nb.shareEmpty"));
    setShareError("");
    setSending(true);
    try {
      const projectId = Number(draft.project_id);
      await save(note.id, draft);
      const text = projectNoteText(draft);
      if (note.shared_note_id) {
        await db.update(schema.project_notes).set({ body: text, visibility, updated_at: new Date() }).where(eq(schema.project_notes.id, note.shared_note_id));
        await removeAttachmentsOf(projectId, "note", note.shared_note_id);
        await copyAttachments({ projectId: NO_PROJECT, owner: "pnote", ownerId: note.id }, { projectId, owner: "note", ownerId: note.shared_note_id }, user.id);
        await db.update(schema.personal_notes).set({ shared_visibility: visibility }).where(eq(schema.personal_notes.id, note.id));
      } else {
        const [created] = await db.insert(schema.project_notes).values({ project_id: projectId, user_id: user.id, body: text, visibility, created_at: new Date() }).returning();
        await copyAttachments({ projectId: NO_PROJECT, owner: "pnote", ownerId: note.id }, { projectId, owner: "note", ownerId: created.id }, user.id);
        await db.update(schema.personal_notes).set({ shared_note_id: created.id, shared_visibility: visibility }).where(eq(schema.personal_notes.id, note.id));
      }
      notifyNotesChanged();
      await load();
    } finally {
      setSending(false);
    }
  }

  async function unlink() {
    if (!note?.shared_note_id || !note.project_id) return;
    await deleteProjectNote({ id: note.shared_note_id, project_id: note.project_id, auto: 0 });
    await load();
  }

  // the projects that have notes, for the filter
  const sections = useMemo(() => {
    const ids = [...new Set(notes.map((n) => n.project_id).filter((id): id is number => id !== null))];
    return ids.flatMap((id) => {
      const p = projectOf(id);
      return p ? [{ key: String(id), label: p.name }] : [];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, projects]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = (n: Note) => {
      if (filter === "all") return true;
      if (filter === "none") return n.project_id === null;
      if (filter === "private") return !n.shared_note_id;
      if (filter.startsWith("p:")) return String(n.project_id) === filter.slice(2);
      return Boolean(n.shared_note_id) && (n.shared_visibility || "internal") === filter;
    };
    const rows = notes.filter(matches).filter((n) => !q || `${n.title} ${n.body}`.toLowerCase().includes(q));
    // by last change, newest first unless the order is flipped
    return rows.sort((a, b) => (newestFirst ? 1 : -1) * (b.updated_on < a.updated_on ? -1 : b.updated_on > a.updated_on ? 1 : b.id - a.id));
  }, [notes, query, filter, newestFirst]);

  const project = projectOf(draft.project_id === "none" ? null : Number(draft.project_id));
  const color = project ? projectColor(project) : "#e4002b";
  const stampLabel = note ? new Intl.DateTimeFormat(locale === "fr" ? "fr-CA" : "en-CA", { dateStyle: "full", timeStyle: "short" }).format(new Date(note.created_on)) : "";

  return (
    <div>
      <PageHeader
        eyebrow={t("nav.section.client")}
        title={t("nav.notebook")}
        actions={
          <>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Lock className="size-3.5" />
              {t("nb.private")}
            </span>
            <Button onClick={() => void create()}>
              <Plus className="size-4" />
              {t("nb.new")}
            </Button>
          </>
        }
      />

      {/* a single tab; the filter and the order sit beside it */}
      <div className="flex flex-wrap items-end gap-2 px-2">
        <div className="flex items-center gap-2 rounded-t-lg border border-b-0 bg-[#fbfaf5] px-4 py-2 text-sm font-medium text-[#1f2a44] shadow-sm" style={{ boxShadow: "inset 0 3px 0 #8a8577" }}>
          <span>{t("nav.notebook")}</span>
          <span className="text-[10px] tabular-nums opacity-70">{shown.length}</span>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 pb-1.5">
          <Select value={filter} onValueChange={setFilter}>
            <SelectTrigger className="h-9 w-56 gap-2" aria-label={t("nb.filter")}>
              <Filter className="size-4 shrink-0" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("nb.filter.all")}</SelectItem>
              <SelectItem value="none">{t("nb.noProject")}</SelectItem>
              <SelectGroup>
                <SelectLabel>{t("nb.sharing")}</SelectLabel>
                <SelectItem value="private">{t("nb.badge.private")}</SelectItem>
                <SelectItem value="internal">{t("nb.vis.internal")}</SelectItem>
                <SelectItem value="everyone">{t("nb.vis.everyone")}</SelectItem>
                {isAdminUser ? <SelectItem value="admin">{t("nb.vis.admin")}</SelectItem> : null}
              </SelectGroup>
              {sections.length > 0 ? (
                <SelectGroup>
                  <SelectLabel>{t("nb.project")}</SelectLabel>
                  {sections.map((s) => (
                    <SelectItem key={s.key} value={`p:${s.key}`}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ) : null}
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" className="h-9 gap-1.5" onClick={() => setNewestFirst((v) => !v)}>
            <ArrowDownUp className="size-4" />
            {newestFirst ? t("nb.sort.newest") : t("nb.sort.oldest")}
          </Button>
        </div>
      </div>

      <div className="grid overflow-hidden rounded-2xl rounded-tl-none border bg-[#fbfaf5] text-[#1f2a44] shadow-lg lg:grid-cols-[250px_minmax(0,1fr)]">
        {/* the pages of the section */}
        <aside className="border-b bg-[#f1eee3] lg:border-r lg:border-b-0">
          <div className="relative border-b border-[#ddd6c2] p-3">
            <Search className="pointer-events-none absolute top-5.5 left-6 size-4 text-[#8a8577]" />
            <Input className="h-9 border-[#d6cfba] bg-white/70 pl-9 dark:bg-white/70 text-[#1f2a44] placeholder:text-[#8a8577]" value={query} placeholder={t("nb.search")} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {shown.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-[#6b665a]">{t("nb.empty")}</p>
          ) : (
            <ul className="max-h-[72vh] overflow-y-auto">
              {shown.map((n) => {
                const p = projectOf(n.project_id);
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(n.id)}
                      className={cn("block w-full border-b border-[#e3ddc9] px-4 py-2.5 text-left transition-colors hover:bg-white/60", selected === n.id && "bg-white shadow-[inset_3px_0_0_#e4002b]")}
                    >
                      <span className="block truncate text-sm font-semibold">{n.title.trim() || t("nb.untitled")}</span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#6b665a]">
                        <span>{formatDateTime(n.updated_on, locale)}</span>
                        {p ? <span className="size-2 shrink-0 rounded-full" style={{ background: projectColor(p) }} title={p.name} /> : null}
                        <ShareBadge shared={Boolean(n.shared_note_id)} visibility={n.shared_visibility} />

                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        {/* the page: lined paper with a red margin and punched holes */}
        {note ? (
          <section className="relative min-w-0">
            {[14, 50, 86].map((top) => (
              <span key={top} aria-hidden className="absolute left-3 hidden size-3.5 rounded-full bg-[#2a2a28]/85 shadow-[inset_0_2px_3px_rgba(0,0,0,0.6)] sm:block" style={{ top: `${top}%` }} />
            ))}
            <span aria-hidden className="absolute inset-y-0 left-14 w-px bg-[#e57373]/70" />
            <span aria-hidden className="absolute inset-y-0 left-[58px] w-px bg-[#e57373]/40" />

            <div className="flex items-start gap-3 py-4 pr-4 pl-20">
              <div className="min-w-0 flex-1">
                <Input
                  correct
                  className="h-11 border-0 bg-transparent px-0 font-display text-3xl font-semibold tracking-wide md:text-3xl text-[#1f2a44] shadow-none placeholder:text-[#9a9585] focus-visible:ring-0 dark:bg-transparent"
                  value={draft.title}
                  placeholder={t("nb.titlePh")}
                  onChange={(e) => change({ title: e.target.value })}
                />
                <p className="mt-1 flex items-center gap-2 text-xs text-[#6b665a]">
                  <span className="capitalize">{stampLabel}</span>
                  <ShareBadge shared={Boolean(note.shared_note_id)} visibility={note.shared_visibility} />
                  <span className="flex items-center gap-1">
                    {state === "saving" ? <Loader2 className="size-3 animate-spin" /> : state === "saved" ? <Check className="size-3" /> : null}
                    {state === "saving" ? t("nb.saving") : state === "saved" ? t("nb.saved") : null}
                  </span>
                </p>
              </div>
              <Button
                size="sm"
                variant={listening ? "default" : "outline"}
                className={cn("shrink-0 gap-1.5", listening ? "animate-pulse bg-[#e4002b] text-white hover:bg-[#c40026]" : "border-[#d6cfba] bg-white/70 text-[#1f2a44] hover:bg-white")}
                aria-pressed={listening}
                onClick={toggleVoice}
              >
                {listening ? <Square className="size-3.5 fill-current" /> : <Mic className="size-4" />}
                {listening ? t("nb.voiceStop") : t("nb.voice")}
              </Button>
              <Button size="icon-sm" variant="ghost" className="text-[#6b665a] hover:bg-black/5 hover:text-[#b3261e]" aria-label={t("exp.delete")} onClick={() => void remove(note)}>
                <Trash2 className="size-4" />
              </Button>
            </div>
            {voiceError ? <p className="pr-4 pb-2 pl-20 text-xs text-[#b3261e]">{voiceError}</p> : null}
            <div className="mx-4 mb-2 h-0.5 rounded-full bg-[#1f2a44]/15 sm:ml-0" style={{ background: `linear-gradient(90deg, ${color}, transparent)` }} />

            <Textarea
              className="min-h-[440px] resize-none rounded-none border-0 bg-transparent py-0 pr-6 pl-20 text-[16px] leading-8 text-[#1f2a44] shadow-none placeholder:text-[#9a9585] focus-visible:ring-0 dark:bg-transparent"
              style={{ backgroundImage: "repeating-linear-gradient(transparent 0 31px, #b8d0e8 31px 32px)", backgroundAttachment: "local" }}
              value={draft.body}
              placeholder={t("nb.bodyPh")}
              onChange={(e) => change({ body: e.target.value })}
            />

            <div className="space-y-4 border-t border-[#ddd6c2] bg-[#f6f3e8] py-4 pr-6 pl-20">
              <div className="space-y-2">
                <Label className="text-[11px] uppercase tracking-wider text-[#6b665a]">{t("nb.files")}</Label>
                <Attachments projectId={NO_PROJECT} owner="pnote" ownerId={note.id} />
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <div className="w-full max-w-xs space-y-1.5">
                  <Label className="text-[11px] uppercase tracking-wider text-[#6b665a]">{t("nb.project")}</Label>
                  <Select value={draft.project_id} disabled={Boolean(note.shared_note_id)} onValueChange={(v) => change({ project_id: v })}>
                    <SelectTrigger className="w-full bg-white/80 dark:bg-white/80 dark:hover:bg-white/90">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t("nb.noProject")}</SelectItem>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={String(p.id)}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {draft.project_id !== "none" ? (
                  <div className="w-full max-w-xs space-y-1.5">
                    <Label className="text-[11px] uppercase tracking-wider text-[#6b665a]">{t("nb.sharing")}</Label>
                    <Select value={note.shared_note_id ? visibilityState : "private"} disabled={sending} onValueChange={(v) => {
                      setShareError("");
                      if (v === "private") return void unlink();
                      setVisibility(v as Visibility);
                      // not shared yet: sharing sends it to the project; already shared: who can read it changes at once
                      if (!note.shared_note_id) return void sendToProject(v as Visibility);
                      void pushToProjectNote(note, draft, v).then(() => db.update(schema.personal_notes).set({ shared_visibility: v }).where(eq(schema.personal_notes.id, note.id)));
                    }}>
                      <SelectTrigger className="w-full bg-white/80 dark:bg-white/80 dark:hover:bg-white/90">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="private">{t("nb.vis.private")}</SelectItem>
                        {VISIBILITIES.filter((v) => v !== "admin" || isAdminUser || visibilityState === "admin").map((v) => (
                          <SelectItem key={v} value={v}>
                            {t(`nb.vis.${v}` as MessageKey)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}

                {note.shared_note_id ? (
                  <Button onClick={() => void sendToProject()} disabled={sending || !projectNoteText(draft)}>
                    {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                    {t("nb.update")}
                  </Button>
                ) : null}
              </div>
              <p className="text-xs text-[#6b665a]">{shareError ? <span className="text-[#b3261e]">{shareError}</span> : draft.project_id === "none" ? t("nb.shareNeedsProject") : note.shared_note_id ? t("nb.shareHintShared") : t("nb.shareHintPrivate")}</p>
            </div>
          </section>
        ) : (
          <div className="flex min-h-80 items-center justify-center gap-3 p-8 text-sm text-[#6b665a]">
            <NotebookPen className="size-5" />
            {t("nb.pickSelect")}
          </div>
        )}
      </div>
    </div>
  );
}
