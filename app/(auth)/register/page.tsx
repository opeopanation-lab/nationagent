"use client";
import { useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { Loader2, Check, X } from "lucide-react";
import { Brand } from "@/components/Brand";
import { cn } from "@/lib/utils";
import { api } from "@/lib/client";

interface Rule { label: string; test: (s: string) => boolean; }
const RULES: Rule[] = [
  { label: "At least 10 characters", test: s => s.length >= 10 },
  { label: "An uppercase letter",    test: s => /[A-Z]/.test(s) },
  { label: "A lowercase letter",     test: s => /[a-z]/.test(s) },
  { label: "A digit",                test: s => /[0-9]/.test(s) },
];

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const checks = useMemo(() => RULES.map(r => ({ ...r, ok: r.test(password) })), [password]);
  const ready = name.trim() && email.includes("@") && checks.every(c => c.ok);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault(); if (loading || !ready) return; setLoading(true);
    try {
      await api("/api/auth/register", { method: "POST", body: { name, email, password } });
      toast.success("Welcome to NationAgent!");
      router.push("/dashboard"); router.refresh();
    } catch (e: any) { toast.error(e.message); } finally { setLoading(false); }
  }

  return (
    <form onSubmit={onSubmit} className="w-full max-w-sm space-y-5 animate-fade-in">
      <Brand size={32} />
      <div>
        <h2 className="text-2xl font-semibold">Create your workspace</h2>
        <p className="text-sm text-muted mt-1">Local accounts, encrypted secrets, runs on your machine.</p>
      </div>
      <div className="space-y-3">
        <div><label className="label">Name</label>
          <input className="input mt-1" value={name} onChange={e => setName(e.target.value)} required maxLength={120} autoFocus /></div>
        <div><label className="label">Email</label>
          <input className="input mt-1" value={email} onChange={e => setEmail(e.target.value)} type="email" required autoComplete="email" maxLength={320} /></div>
        <div><label className="label">Password</label>
          <input className="input mt-1" value={password} onChange={e => setPassword(e.target.value)} type="password" required autoComplete="new-password" /></div>
        <ul className="space-y-1 pt-1">
          {checks.map(c => (
            <li key={c.label} className={cn("text-xs flex items-center gap-1.5", c.ok ? "text-ok" : "text-muted")}>
              {c.ok ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />} {c.label}
            </li>
          ))}
        </ul>
      </div>
      <button className="btn-primary w-full" disabled={loading || !ready}>
        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Create account
      </button>
      <div className="text-sm text-muted text-center">
        Already have one? <Link href="/login" className="text-brand hover:underline">Sign in</Link>
      </div>
    </form>
  );
}
