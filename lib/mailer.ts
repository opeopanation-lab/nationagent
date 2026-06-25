// Generic SMTP mailer. When SMTP_URL isn't set, send() returns { sent: false }
// and logs the message so dev/local works without a real SMTP server.
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "./env";
import { logger } from "./logger";

let transporter: Transporter | null = null;
function getTransport(): Transporter | null {
  if (transporter) return transporter;
  if (!env.SMTP_URL) return null;
  transporter = nodemailer.createTransport(env.SMTP_URL);
  return transporter;
}

export function isMailerConfigured(): boolean {
  return !!env.SMTP_URL;
}

export interface SendArgs {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export async function send(args: SendArgs): Promise<{ sent: boolean; messageId?: string; preview?: string }> {
  const t = getTransport();
  if (!t) {
    logger.warn({ to: args.to, subject: args.subject }, "SMTP_URL not configured — email NOT sent (logged below)");
    // eslint-disable-next-line no-console
    console.log("\n────────────────── EMAIL (not sent — SMTP unconfigured) ──────────────────");
    // eslint-disable-next-line no-console
    console.log(`To:      ${args.to}\nSubject: ${args.subject}\n\n${args.text}`);
    // eslint-disable-next-line no-console
    console.log("──────────────────────────────────────────────────────────────────────────\n");
    return { sent: false, preview: args.text };
  }
  const info = await t.sendMail({
    from: env.SMTP_FROM || "NationAgent <noreply@nationagent.local>",
    to: args.to,
    subject: args.subject,
    text: args.text,
    html: args.html,
  });
  logger.info({ to: args.to, subject: args.subject, messageId: info.messageId }, "Email sent");
  return { sent: true, messageId: info.messageId };
}

/** Build a plaintext + minimal-html version of a tokenized email. */
export function tokenEmail(opts: { kind: "verify" | "reset"; url: string; expiresIn: string }) {
  const intro =
    opts.kind === "verify"
      ? "Welcome to NationAgent! Confirm your email by visiting:"
      : "Someone requested a password reset for your NationAgent account. To set a new password, visit:";
  const subject = opts.kind === "verify" ? "Verify your NationAgent email" : "Reset your NationAgent password";
  const ignore =
    opts.kind === "verify"
      ? "If you didn't sign up, you can ignore this email."
      : "If you didn't request this, ignore this email — your password stays the same.";
  const text = `${intro}\n\n${opts.url}\n\nThe link expires in ${opts.expiresIn}.\n${ignore}\n\n— NationAgent`;
  const html = `<p>${intro}</p><p><a href="${opts.url}" style="color:#7c5cff">${opts.url}</a></p><p style="color:#888;font-size:12px">The link expires in ${opts.expiresIn}.<br>${ignore}</p>`;
  return { subject, text, html };
}
