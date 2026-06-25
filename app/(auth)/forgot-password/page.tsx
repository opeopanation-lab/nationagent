"use client";
import { useState } from "react";
import Link from "next/link";
import { Loader2, Mail } from "lucide-react";
import { Brand } from "@/components/Brand";
import { api } from "@/lib/client";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [smtpOk, setSmtpOk] = useState<boolean | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault(); if (loading) return; setLoading(true);
    try {
      const j = await api<{ smtp: boolean }>("/api/auth/reset/start", { method: "POST", body: { email } });
      setSmtpOk(j.smtp);
      setDone(true);
    } catch { setDone(true); /* always succeed; never leak existence */ }
    finally { setLoading(false); }
  }

  if (done) {
    return (
      <div className="w-full max-w-sm space-y-5 animate-fade-in text-center">
        <Brand size={32} />
        <Mail className="w-10 h-10 mx-auto text-brand" />
        <h2 className="text-xl font-semibold">Check your inbox</h2>
        <p className="text-sm text-muted">
          If <strong className="text-ink">{email}</strong> is registered, a password reset link is on its way.
          The link expires in 1 hour.
        </p>
        {smtpOk === false && (
          <div className="card p-3 text-xs text-warn">
            <strong>SMTP not configured on this server.</strong> The reset link was logged to the server console
            for the operator. Configure <code className="text-ink">SMTP_URL</code> + <code className="text-ink">SMTP_FROM</code> to actually send mail.
          </div>
        )}
        <Link href="/login" className="text-sm text-brand hover:underline">Back to sign in</Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="w-full max-w-sm space-y-5 animate-fade-in">
      <Brand size={32} />
      <div>
        <h2 className="text-2xl font-semibold">Reset your password</h2>
        <p className="text-sm text-muted mt-1">We&apos;ll email you a link to set a new one.</p>
      </div>
      <div>
        <label className="label">Email</label>
        <input className="input mt-1" type="email" required autoFocus value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" />
      </div>
      <button className="btn-primary w-full" disabled={loading || !email}>
        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Send reset link
      </button>
      <div className="text-sm text-muted text-center">
        Remembered it? <Link href="/login" className="text-brand hover:underline">Sign in</Link>
      </div>
    </form>
  );
}
