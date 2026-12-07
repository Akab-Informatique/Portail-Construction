import { useCallback, useEffect, useState } from "react";
import { and, eq } from "drizzle-orm";
import { FlaskConical, Loader2, Trash2 } from "lucide-react";
import { db, schema } from "../../db";
import { useI18n } from "@/lib/i18n";
import { initials } from "@/lib/format";
import { hashPassword } from "@/lib/password";
import { createUser, removeTestAccount, updateUser } from "@/lib/users-api";
import type { Client, User } from "@/lib/types";
import { Block } from "@/components/admin/StaffProfile";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** jane.doe@frx.ca → jane.doe.test@frx.ca: a login that is not the person's real address. */
function suggestedLogin(email: string) {
  const [local = "user", domain = "frxconstruction.ca"] = email.split("@");
  return `${local}.test@${domain}`;
}

/**
 * A separate client login for a staff member or an administrator, to test the portal exactly as a client of the chosen companies
 * sees it. It has its own login and password, opens every published project of those companies, is never listed to the clients
 * (team, contacts) and is deleted with the person. Turn the switch off to delete it.
 */
export function TestClientAccount({ owner, clients, onChanged }: { owner: User; clients: Client[]; onChanged?: () => Promise<void> | void }) {
  const { t, tr } = useI18n();
  const [account, setAccount] = useState<User | null>(null);
  const [linked, setLinked] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [form, setForm] = useState({ name: `${owner.name} (test)`, email: suggestedLogin(owner.email), password: "", companies: [] as number[] });
  const [newPassword, setNewPassword] = useState("");

  const load = useCallback(async () => {
    const rows = (await db.select().from(schema.users).where(eq(schema.users.test_of, owner.id))) as User[];
    const found = rows[0] ?? null;
    setAccount(found);
    if (found) {
      const links = await db.select({ client_id: schema.client_users.client_id }).from(schema.client_users).where(eq(schema.client_users.user_id, found.id));
      setLinked(links.map((l) => l.client_id));
    } else {
      setLinked([]);
    }
    setLoading(false);
  }, [owner.id]);
  useEffect(() => {
    void load();
  }, [load]);

  const sorted = [...clients].sort((a, b) => a.company_name.localeCompare(b.company_name));
  const on = Boolean(account) || creating;

  function toggle(next: boolean) {
    setNote(null);
    if (next) setCreating(true);
    else if (account) setConfirmOff(true);
    else setCreating(false);
  }

  async function create() {
    setNote(null);
    const email = form.email.trim().toLowerCase();
    if (!form.name.trim() || !EMAIL.test(email)) return setNote({ ok: false, text: t("tca.badLogin") });
    if (form.password.trim().length < 8) return setNote({ ok: false, text: t("tca.badPassword") });
    if (form.companies.length === 0) return setNote({ ok: false, text: t("tca.needCompany") });
    setBusy(true);
    try {
      const made = await createUser({
        name: form.name.trim(),
        email,
        password: await hashPassword(form.password.trim()),
        user_type: "external",
        title: null,
        phone: null,
        avatar_initials: initials(form.name.trim()),
        must_change_password: false,
        locale: owner.locale === "en" ? "en" : "fr",
      });
      await db.update(schema.users).set({ test_of: owner.id }).where(eq(schema.users.id, made.id));
      for (const clientId of form.companies) await db.insert(schema.client_users).values({ client_id: clientId, user_id: made.id, is_primary: 0 });
      setCreating(false);
      setForm((f) => ({ ...f, password: "" }));
      await load();
      setNote({ ok: true, text: t("tca.created", { login: email }) });
      await onChanged?.();
    } catch (err) {
      setNote({ ok: false, text: tr(err, "users.error.createFailed") });
    } finally {
      setBusy(false);
    }
  }

  async function setCompany(clientId: number, want: boolean) {
    if (!account) return;
    if (!want && linked.length === 1) return setNote({ ok: false, text: t("tca.needCompany") });
    setBusy(true);
    setNote(null);
    try {
      if (want) {
        await db.insert(schema.client_users).values({ client_id: clientId, user_id: account.id, is_primary: 0 });
      } else {
        await db.delete(schema.client_users).where(and(eq(schema.client_users.user_id, account.id), eq(schema.client_users.client_id, clientId)));
      }
      await load();
      await onChanged?.();
    } catch (err) {
      setNote({ ok: false, text: tr(err, "users.error.updateFailed") });
    } finally {
      setBusy(false);
    }
  }

  async function savePassword() {
    if (!account) return;
    if (newPassword.trim().length < 8) return setNote({ ok: false, text: t("tca.badPassword") });
    setBusy(true);
    setNote(null);
    try {
      await updateUser({
        id: account.id,
        name: account.name,
        email: account.email,
        title: account.title,
        phone: account.phone,
        is_admin: false,
        is_active: account.is_active === 1,
        avatar_initials: account.avatar_initials,
        must_change_password: false,
        password: await hashPassword(newPassword.trim()),
      });
      setNewPassword("");
      setNote({ ok: true, text: t("tca.passwordSaved") });
    } catch (err) {
      setNote({ ok: false, text: tr(err, "users.error.updateFailed") });
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    if (!account) return;
    setBusy(true);
    try {
      await removeTestAccount(account.id);
      setConfirmOff(false);
      setAccount(null);
      setLinked([]);
      setCreating(false);
      setNote({ ok: true, text: t("tca.removed") });
      await onChanged?.();
    } catch (err) {
      setConfirmOff(false);
      setNote({ ok: false, text: tr(err, "users.error.updateFailed") });
    } finally {
      setBusy(false);
    }
  }

  const companies = (selected: number[], pick: (id: number, v: boolean) => void) => (
    <ul className="grid max-h-56 gap-1 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2">
      {sorted.map((c) => (
        <li key={c.id}>
          <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/60">
            <Checkbox checked={selected.includes(c.id)} disabled={busy} onCheckedChange={(v) => pick(c.id, v === true)} />
            <span className="min-w-0 truncate text-sm">{c.company_name}</span>
          </label>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <Block n={4} title={t("tca.title")} hint={t("tca.hint")} icon={FlaskConical}>
        <label className={cn("flex items-center justify-between gap-4 rounded-lg border px-3 py-2.5", loading && "opacity-60")}>
          <span>
            <span className="block text-sm font-medium">{t("tca.toggle")}</span>
            <span className="block text-xs text-muted-foreground">{t("tca.toggleHint")}</span>
          </span>
          <Switch checked={on} disabled={loading || busy} onCheckedChange={toggle} aria-label={t("tca.toggle")} />
        </label>

        {creating && !account ? (
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>{t("tca.name")}</Label>
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label>{t("tca.login")}</Label>
                <Input type="email" autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                <p className="text-xs text-muted-foreground">{t("tca.loginHint")}</p>
              </div>
              <div className="space-y-1.5">
                <Label>{t("tca.password")}</Label>
                <Input type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
                <p className="text-xs text-muted-foreground">{t("tca.passwordHint")}</p>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>{t("tca.companies")}</Label>
              {companies(form.companies, (id, v) => setForm((f) => ({ ...f, companies: v ? [...new Set([...f.companies, id])] : f.companies.filter((x) => x !== id) })))}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={() => setCreating(false)}>
                {t("people.cancel")}
              </Button>
              <Button type="button" disabled={busy} onClick={() => void create()}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {t("tca.create")}
              </Button>
            </div>
          </div>
        ) : null}

        {account ? (
          <div className="grid gap-4">
            <div className="rounded-lg border bg-muted/30 px-3 py-2.5 text-sm">
              <p className="font-medium">{account.name}</p>
              <p className="text-muted-foreground">{t("tca.loginIs", { login: account.email })}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t("tca.howTo")}</p>
            </div>
            <div className="space-y-1.5">
              <Label>{t("tca.companies")}</Label>
              {companies(linked, (id, v) => void setCompany(id, v))}
            </div>
            <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
              <div className="space-y-1.5">
                <Label>{t("tca.newPassword")}</Label>
                <Input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
              </div>
              <Button type="button" variant="outline" disabled={busy || !newPassword} onClick={() => void savePassword()}>
                {t("tca.savePassword")}
              </Button>
            </div>
          </div>
        ) : null}

        {note ? <p className={cn("rounded-lg border px-3 py-2 text-sm", note.ok ? "border-emerald-500/40 bg-emerald-500/10" : "border-destructive/40 bg-destructive/10 text-destructive")}>{note.text}</p> : null}
      </Block>

      <Dialog open={confirmOff} onOpenChange={setConfirmOff}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("tca.offTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t("tca.offBody", { login: account?.email ?? "" })}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOff(false)}>
              {t("people.cancel")}
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void turnOff()}>
              <Trash2 className="size-4" />
              {t("tca.offConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
