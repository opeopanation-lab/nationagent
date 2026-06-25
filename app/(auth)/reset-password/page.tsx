"use client";
import { useState, useMemo, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2, Check, X, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { Brand } from "@/components/Brand";
import { cn } from "@/lib/utils";
import { api, ApiError } from "@/lib/client";

const RULES = [
  { label: "At least 10 characters", test: (s: string) => s.length >= 10 },
  { label: "An uppercase letter",    test: (s: string) => /[A-Z]/.test(s) },
  { label: "A lowercase letter",     test: (s: string) => /[a-z]/.test(s) },
  { label: "A digit",                test: (s: string) => /[0-9]/.test(s) },
];

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="skeleton h-72 w-80" />}>
      <ResetPasswordInner />
    </Suspense>
  );
}

function ResetPasswordInner() {
  const params = useSearchParams();
  const router = useRouter();
  const token = params.get("token") || "";
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const checks = useMemo(() => RULES.map(r => ({ ...r, ok: r.test(password) })), [password]);
  const ready = token && checks.every(c => c.ok);

  if (!token) {
    return (
      <div className="w-full max-w-sm space-y-5 animate-fade-in text-center">
        <Brand size={32} />
        <AlertCircle className="w-10 h-10 mx-auto text-err" />
        <h2 className="text-xl font-semibold">Missing reset token</h2>
        <p className="text-sm text-muted">Open the link from your email, or request a new one.</p>
        <Link href="/forgot-password" className="btn-primary inline-flex">Request a new reset link</Link>
      </div>
    );
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault(); if (loading || !ready) return; setLoading(true);
    try {
      await api("/api/auth/reset/confirm", { method: "POST", body: { token, password } });
      toast.success("Password updated");
      router.push("/dashboard"); router.refresh();
    } catch (e: any) {
      toast.error(e instanceof ApiError ? e.message : "Could not reset password");
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="w-full max-w-sm space-y-5 animate-fade-in">
      <Brand size={32} />
      <div>
        <h2 className="text-2xl font-semibold">Set a new password</h2>
        <p className="text-sm text-muted mt-1">You&apos;ll be signed in automatically.</p>
      </div>
      <div>
        <label className="label">New password</label>
        <input className="input mt-1" type="password" autoFocus required value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" />
        <ul className="space-y-1 pt-2">
          {checks.map(c => (
            <li key={c.label} className={cn("text-xs flex items-center gap-1.5", c.ok ? "text-ok" : "text-muted")}>
              {c.ok ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />} {c.label}
            </li>
          ))}
        </ul>
      </div>
      <button className="btn-primary w-full" disabled={!ready || loading}>
        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Set password and sign in
      </button>
    </form>
  );
}
