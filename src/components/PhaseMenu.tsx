import { useState, type ReactNode } from "react";
import { Check, ChevronDown, Minus, Plus } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { addPhase, hidePhase, usePhases } from "@/lib/phases";
import { followSchedule, setPhaseByHand } from "@/lib/phase-sync";
import { toneFor } from "@/components/StatusBadge";
import type { Project } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Click the phase to change it: a list of the phases on offer (a minus takes one off the list, projects that already use
 * it keep it) and a way to add one that is missing, which is then there for every project from now on.
 * Without the right to edit, the trigger is shown as it is and nothing opens.
 */
export function PhaseMenu({ project, canEdit, onChanged, children }: { project: Project; canEdit: boolean; onChanged: () => void; children: ReactNode }) {
  const { t } = useI18n();
  const { choices } = usePhases();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  if (!canEdit) return <>{children}</>;

  async function pick(value: string) {
    if (value === project.phase) return;
    await setPhaseByHand(project, value);
    onChanged();
  }

  async function auto() {
    await followSchedule(project, t as never);
    onChanged();
  }

  async function create() {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const value = await addPhase(name, project.phase, t as never);
      await pick(value);
      setAdding(false);
      setName("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuItem onSelect={() => void auto()} className="items-start">
            <Check className={cn("mt-0.5 size-4", project.phase_manual === 1 ? "opacity-0" : "opacity-100")} />
            <span className="flex flex-col">
              <span>{t("ph.auto")}</span>
              <span className="text-[11px] text-muted-foreground">{t("ph.autoHint")}</span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {choices(project.phase).map((p) => (
            <div key={p.value} className="flex items-center gap-1">
              <DropdownMenuItem className="flex-1" onSelect={() => void pick(p.value)}>
                <Check className={cn("size-4", project.phase_manual === 1 && p.value === project.phase ? "opacity-100" : "opacity-0")} />
                <span className="truncate">{p.label}</span>
              </DropdownMenuItem>
              {p.value !== project.phase ? (
                <button
                  type="button"
                  title={t("ph.hide")}
                  aria-label={`${t("ph.hide")}: ${p.label}`}
                  className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => void hidePhase(p.value)}
                >
                  <Minus className="size-4" />
                </button>
              ) : null}
            </div>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setAdding(true)}>
            <Plus className="size-4" />
            {t("ph.new")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("ph.newTitle")}</DialogTitle>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <Input autoFocus value={name} placeholder={t("ph.name")} maxLength={60} onChange={(e) => setName(e.target.value)} />
            <p className="text-xs text-muted-foreground">{t("ph.hint")}</p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>
                {t("clients.cancel")}
              </Button>
              <Button type="submit" disabled={!name.trim() || busy}>
                {t("ph.add")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The phase of a project as a badge; for someone who may edit it, clicking it opens the list. */
export function PhaseBadge({ project, canEdit, onChanged }: { project: Project; canEdit: boolean; onChanged: () => void }) {
  const { t } = useI18n();
  const { labelOf } = usePhases();
  const tone = cn("font-medium", toneFor(project.phase));
  if (!canEdit) {
    return (
      <Badge variant="outline" className={tone}>
        {labelOf(project.phase)}
      </Badge>
    );
  }
  return (
    <PhaseMenu project={project} canEdit onChanged={onChanged}>
      <button type="button" title={t("ph.change")} aria-label={t("ph.change")} className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Badge variant="outline" className={cn(tone, "cursor-pointer gap-1 transition-opacity hover:opacity-80")}>
          {labelOf(project.phase)}
          <ChevronDown className="size-3" />
        </Badge>
      </button>
    </PhaseMenu>
  );
}
