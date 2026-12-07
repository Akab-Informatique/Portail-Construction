import nodemailer from "nodemailer";
import { isInternalStaff, markTestMail, readStoredSetting, requireApiUser, routeTestMail } from "../db.ts";
import { mergeSmtp, type Smtp } from "../_lib/smtp.ts";

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const MAX_RECIPIENTS = 20;

export default async function handler(
  req: { method?: string; body?: Record<string, unknown>; headers?: Record<string, unknown> },
  res: {
    status: (code: number) => { json: (body: unknown) => unknown };
    json: (body: unknown) => unknown;
  },
) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "err.badRequest" });
  }
  const user = await requireApiUser(req);
  if (!user) return res.status(401).json({ error: "err.unauthorized" });
  // Clients must not be able to send arbitrary mail through the company SMTP account.
  if (!isInternalStaff(user)) return res.status(403).json({ error: "err.forbidden" });

  let stored: Smtp | undefined;
  try {
    const raw = await readStoredSetting("smtp");
    if (raw) stored = JSON.parse(raw) as Smtp;
  } catch {
    stored = undefined;
  }
  // Server/host settings come only from env or saved settings, never from the request.
  const smtp = mergeSmtp(stored);
  const toRaw = req.body?.to;
  const recipients = (Array.isArray(toRaw) ? toRaw.map(String) : String(toRaw ?? "").split(","))
    .map((item) => item.trim())
    .filter(Boolean);
  const subject = String(req.body?.subject ?? "Invoice").replace(/[\r\n]+/g, " ").slice(0, 300);
  const text = String(req.body?.text ?? "");
  const filename = String(req.body?.filename ?? "invoice.pdf").replace(/[\r\n"\\/]+/g, "_").slice(0, 200);
  const pdfBase64 = String(req.body?.pdfBase64 ?? "");

  if (!smtp.host || !smtp.from_email) {
    return res.status(400).json({ error: "mail.error.notConfigured" });
  }
  if (!recipients.length) return res.status(400).json({ error: "mail.error.noRecipient" });
  if (recipients.length > MAX_RECIPIENTS || !recipients.every((r) => EMAIL.test(r))) {
    return res.status(400).json({ error: "mail.error.badRecipient" });
  }

  const port = Number(smtp.port) || 587;
  try {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port,
      secure: Boolean(smtp.secure) || port === 465,
      auth: smtp.username ? { user: smtp.username, pass: smtp.password || "" } : undefined,
    });
    const from = smtp.from_name ? { name: smtp.from_name, address: smtp.from_email } : smtp.from_email;
    const attachments = pdfBase64 ? [{ filename, content: Buffer.from(pdfBase64, "base64"), contentType: "application/pdf" }] : [];
    // A test account (a staff member's own client login) has no mailbox: its copy goes to the staff member who owns it, marked as a test.
    const routes = await routeTestMail(recipients);
    for (const r of routes.filter((x) => x.test)) {
      const marked = markTestMail(r.test!, subject, text);
      await transporter.sendMail({ from, to: r.to, subject: marked.subject, text: marked.text, attachments });
    }
    const normal = routes.filter((x) => !x.test).map((x) => x.to);
    if (normal.length) await transporter.sendMail({ from, to: normal.join(", "), subject, text, attachments });
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("mail send failed", err);
    return res.status(500).json({ error: "mail.error.sendFailed" });
  }
}
