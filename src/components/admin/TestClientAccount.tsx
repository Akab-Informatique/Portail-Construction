import { useCallback, useEffect, useState } from "react";
import { eq, inArray } from "drizzle-orm";
import { Link } from "react-router-dom";
import { FlaskConical, Loader2, SlidersHorizontal, Trash2 } from "lucide-react";
import { db, schema } from "../../db";
import { useI18n } from "@/lib/i18n";
import { initials } from "@/lib/format";
import { hashPassword } from "@/lib/password";
import { createUser, removeTestAccount, updateUser } from "@/lib/users-api";
import type { Client, User } from "@/lib/types";
import { Block } from "@/components/admin/StaffProfile";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** jane.doe@frx.ca + "Acme Inc" → jane.doe.test.acme@frx.ca: a login that is not the person's real address, one per company. */
function suggestedLogin(email: string, company: string) {
  const [local = "user", domain = "frxconstruction.ca"] = email.split("@");
  const slug = company
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 12);
  return `${local}.test${slug ? `.${slug}` : ""}@${domain}`;
}

type TestAccount = { user: User; clientId: number | null };

/**
 * Test accounts of a staff member or an administrator: client logins, ONE PER COMPANY, to check what a client sees before real
 * people are invited, or to debug a client. Each account belongs to one company, like any client user: its pages, actions, projects,
 * groups and document folders are set in the company's Access page, exactly as for a real user. It is never listed to clients.
 */
export function TestClientAccount({ owner, clients, onChanged }: { owner: User; clients: Client[]; onChanged?: () => Promise<void> | void }) {
  const { t, tr } = useI18n();
  const [accounts, setAccounts] = useState<TestAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [form, setForm] = useState({ companyId: "", name: `${owner.name} (test)`, email: suggestedLogin(owner.email, ""), password: "" });
  const [passwords, setPasswords] = useState<Record<number, string>>({});

  const load = useCallback(async () => {
    const rows = (await db.select().from(schema.users).where(eq(schema.users.test_of, owner.id))) as User[];
    const links = rows.length ? await db.select().from(schema.client_users).where(inArray(schema.client_users.user_id, rows.map((r) => r.id))) : [];
    setAccounts(rows.map((user) => ({ user, clientId: links.find((l) => l.user_id === user.id)?.client_id ?? null })));
    setLoading(false);
  }, [owner.id]);
  useEffect(() => {
    void load();
  }, [load]);

  const sorted = [...clients].sort((a, b) => a.company_name.localeCompare(b.company_name));
  const used = new Set(accounts.map((a) => a.clientId));
  const free = sorted.filter((c) => !used.has(c.id));
  const nameOf = (id: number | null) => clients.find((c) => c.id === id)?.company_name ?? t("adm.prof.noCompany");
  const on = accounts.length > 0 || adding;

  function toggle(next: boolean) {
    setNote(null);
    if (next) setAdding(true);
    else if (accounts.length) setConfirmOff(true);
    else setAdding(false);
  }

  function pickCompany(id: string) {
    const company = clients.find((c) => String(c.id) === id)?.company_name ?? "";
    setForm((f) => ({ ...f, companyId: id, email: suggestedLogin(owner.email, company) }));
  }

  async function create() {
    setNote(null);
    const email = form.email.trim().toLowerCase();
    const companyId = Number(form.companyId);
    if (!companyId) return setNote({ ok: false, text: t("tca.needCompany") });
    if (!form.name.trim() || !EMAIL.test(email)) return setNote({ ok: false, text: t("tca.badLogin") });
    if (form.password.trim().length < 8) return setNote({ ok: false, text: t("tca.badPassword") });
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
      await db.insert(schema.client_users).values({ client_id: companyId, user_id: made.id, is_primary: 0 });
      setAdding(false);
      setForm({ companyId: "", name: `${owner.name} (test)`, email: suggestedLogin(owner.email, ""), password: "" });
      await load();
      setNote({ ok: true, text: t("tca.created", { login: email, company: nameOf(companyId) }) });
      await onChanged?.();
    } catch (err) {
      setNote({ ok: false, text: tr(err, "users.error.createFailed") });
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(account: User) {
    const value = (passwords[account.id] ?? "").trim();
    if (value.length < 8) return setNote({ ok: false, text: t("tca.badPassword") });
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
        password: await hashPassword(value),
      });
      setPasswords((p) => ({ ...p, [account.id]: "" }));
      setNote({ ok: true, text: t("tca.passwordSaved") });
    } catch (err) {
      setNote({ ok: false, text: tr(err, "users.error.updateFailed") });
    } finally {
      setBusy(false);
    }
  }

  async function remove(ids: number[]) {
    setBusy(true);
    try {
      for (const id of ids) await removeTestAccount(id);
      setConfirmOff(false);
      setAdding(false);
      await load();
      setNote({ ok: true, text: t("tca.removed") });
      await onChanged?.();
    } catch (err) {
      setConfirmOff(false);
      setNote({ ok: false, text: tr(err, "users.error.updateFailed") });
    } finally {
      setBusy(false);
    }
  }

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

        {accounts.map(({ user: account, clientId }) => (
          <div key={account.id} className="grid gap-3 rounded-lg border bg-muted/20 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{nameOf(clientId)}</p>
                <p className="text-sm">{account.name}</p>
                <p className="text-xs text-muted-foreground">{t("tca.loginIs", { login: account.email })}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link to={`/admin?tab=clients&sub=users&user=${account.id}`}>
                    <SlidersHorizontal className="size-4" />
                    {t("tca.manage")}
                  </Link>
                </Button>
                <Button type="button" size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={() => void remove([account.id])}>
                  <Trash2 className="size-4" />
                  {t("tca.offConfirm")}
                </Button>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
              <div className="space-y-1.5">
                <Label>{t("tca.newPassword")}</Label>
                <Input type="password" autoComplete="new-password" value={passwords[account.id] ?? ""} onChange={(e) => setPasswords((p) => ({ ...p, [account.id]: e.target.value }))} />
              </div>
              <Button type="button" variant="outline" disabled={busy || !(passwords[account.id] ?? "")} onClick={() => void savePassword(account)}>
                {t("tca.savePassword")}
              </Button>
            </div>
          </div>
        ))}
        {accounts.length > 0 ? <p className="text-xs text-muted-foreground">{t("tca.howTo")}</p> : null}

        {adding && free.length > 0 ? (
          <div className="grid gap-4 rounded-lg border border-dashed p-3">
            <div className="space-y-1.5">
              <Label>{t("tca.company")}</Label>
              <select className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm" value={form.companyId} onChange={(e) => pickCompany(e.target.value)}>
                <option value="">{t("tca.pickCompany")}</option>
                {free.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.company_name}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">{t("tca.companyHint")}</p>
            </div>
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
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={() => setAdding(false)}>
                {t("people.cancel")}
              </Button>
              <Button type="button" disabled={busy} onClick={() => void create()}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {t("tca.create")}
              </Button>
            </div>
          </div>
        ) : null}
        {adding && free.length === 0 ? <p className="text-xs text-muted-foreground">{t("tca.allCompanies")}</p> : null}
        {!adding && accounts.length > 0 && free.length > 0 ? (
          <div>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setAdding(true)}>
              {t("tca.addAnother")}
            </Button>
          </div>
        ) : null}

        {note ? <p className={cn("rounded-lg border px-3 py-2 text-sm", note.ok ? "border-emerald-500/40 bg-emerald-500/10" : "border-destructive/40 bg-destructive/10 text-destructive")}>{note.text}</p> : null}
      </Block>

      <Dialog open={confirmOff} onOpenChange={setConfirmOff}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("tca.offTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t("tca.offBody", { login: accounts.map((a) => a.user.email).join(", ") })}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOff(false)}>
              {t("people.cancel")}
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void remove(accounts.map((a) => a.user.id))}>
              <Trash2 className="size-4" />
              {t("tca.offConfirmAll")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
