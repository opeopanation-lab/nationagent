"use client";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Brand } from "@/components/Brand";
import { api } from "@/lib/client";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [hasAnyUser, setHasAnyUser] = useState<boolean | null>(null);

  useEffect(() => {
    fetch("/api/auth/has-users").then(r => r.json()).then(j => {
      setHasAnyUser(j.any);
      if (!j.any) router.replace("/register");
    }).catch(() => setHasAnyUser(true));
  }, [router]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault(); if (loading) return; setLoading(true);
    try {
      await api("/api/auth/login", { method: "POST", body: { email, password } });
      router.push("/dashboard"); router.refresh();
    } catch (e: any) { toast.error(e.message); } finally { setLoading(false); }
  }

  if (hasAnyUser === null) return <div className="skeleton h-72 w-80" />;
  if (hasAnyUser === false) return null;

  return (
    <form onSubmit={onSubmit} className="w-full max-w-sm space-y-5 animate-fade-in">
      <Brand size={32} />
      <div>
        <h2 className="text-2xl font-semibold">Welcome back</h2>
        <p className="text-sm text-muted mt-1">Sign in to your NationAgent workspace.</p>
      </div>
      <div className="space-y-3">
        <div><label className="label">Email</label>
          <input className="input mt-1" value={email} onChange={e => setEmail(e.target.value)} type="email" required autoComplete="email" autoFocus /></div>
        <div><label className="label">Password</label>
          <input className="input mt-1" value={password} onChange={e => setPassword(e.target.value)} type="password" required autoComplete="current-password" /></div>
      </div>
      <button className="btn-primary w-full" disabled={loading}>{loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Sign in</button>
      <div className="flex justify-between items-center text-sm">
        <Link href="/forgot-password" className="text-muted hover:text-brand">Forgot password?</Link>
        <span className="text-muted">No account? <Link href="/register" className="text-brand hover:underline">Create one</Link></span>
      </div>
    </form>
  );
}
