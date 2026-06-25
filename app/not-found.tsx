import Link from "next/link";
import { Compass } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-screen grid place-items-center p-6 bg-bg text-ink">
      <div className="card p-8 max-w-md w-full text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-brand-soft border border-brand/30 grid place-items-center mx-auto"><Compass className="w-6 h-6 text-brand" /></div>
        <h1 className="text-3xl font-semibold">404</h1>
        <p className="text-sm text-muted">This page took a detour. Let&apos;s get you home.</p>
        <Link className="btn-primary inline-flex" href="/dashboard">Back to dashboard</Link>
      </div>
    </div>
  );
}
