"use client";
import { useEffect } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="p-8 max-w-md mx-auto card text-center space-y-4 mt-12">
      <div className="w-12 h-12 rounded-xl bg-err/10 border border-err/30 grid place-items-center mx-auto"><AlertTriangle className="w-6 h-6 text-err" /></div>
      <h2 className="text-lg font-semibold">This page failed to load</h2>
      <p className="text-sm text-muted">{error.message}</p>
      <button onClick={() => reset()} className="btn-primary"><RotateCcw className="w-4 h-4" /> Retry</button>
    </div>
  );
}
