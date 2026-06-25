"use client";
import { useEffect } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="min-h-screen grid place-items-center p-6 bg-bg text-ink">
      <div className="card p-8 max-w-md w-full text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-err/10 border border-err/30 grid place-items-center mx-auto"><AlertTriangle className="w-6 h-6 text-err" /></div>
        <h1 className="text-xl font-semibold">Something went wrong</h1>
        <p className="text-sm text-muted">{error.message || "An unexpected error occurred."}</p>
        {error.digest && <p className="text-xs font-mono text-muted">ref: {error.digest}</p>}
        <button onClick={() => reset()} className="btn-primary"><RotateCcw className="w-4 h-4" /> Try again</button>
      </div>
    </div>
  );
}
