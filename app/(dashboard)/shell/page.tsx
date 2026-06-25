"use client";
import useSWR from "swr";
import { useState, useRef, useEffect } from "react";
import { Terminal, Send, Smartphone, Cpu, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { cn } from "@/lib/utils";
import { fetcher, api } from "@/lib/client";

type Run = { id: string; command: string; stdout: string; stderr: string; exitCode: number; durationMs: number; source: "local" | "termux"; createdAt: string };

export default function ShellPage() {
  const { data, mutate, isLoading } = useSWR<{ runs: Run[] }>("/api/shell", fetcher);
  const [cmd, setCmd] = useState("");
  const [target, setTarget] = useState<"local" | "termux">("local");
  const [running, setRunning] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const runs = data?.runs ?? [];

  useEffect(() => { scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" }); }, [runs.length]);

  async function exec(e?: React.FormEvent) {
    e?.preventDefault();
    const c = cmd.trim();
    if (!c) return;
    setRunning(true);
    const optimistic: Run = { id: `tmp-${Date.now()}`, command: c, stdout: "", stderr: "", exitCode: 0, durationMs: 0, source: target, createdAt: new Date().toISOString() };
    mutate({ runs: [optimistic, ...runs] }, false);
    setCmd("");
    try {
      const j = await api<{ run: Run }>("/api/shell", { method: "POST", body: { command: c, target } });
      mutate();
      if (j.run.exitCode !== 0) toast.error(`exit ${j.run.exitCode}`); else toast.success("Done");
    } catch (e: any) { toast.error(e.message); mutate(); }
    finally { setRunning(false); }
  }

  async function clearAll() {
    if (!confirm("Clear shell history?")) return;
    mutate({ runs: [] }, false);
    try { await api("/api/shell", { method: "DELETE" }); toast.success("Cleared"); }
    catch (e: any) { toast.error(e.message); mutate(); }
  }

  return (
    <div>
      <PageHeader title="Shell" subtitle="Run commands locally (sandboxed) or on your phone via Termux MCP."
        actions={runs.length > 0 ? <button className="btn-danger" onClick={clearAll}><Trash2 className="w-4 h-4" /> Clear</button> : null}
      />

      <form onSubmit={exec} className="card p-3 flex items-center gap-2 flex-wrap">
        <div className="flex bg-panel2 border border-border rounded-lg overflow-hidden">
          <button type="button" onClick={() => setTarget("local")}
            className={cn("px-3 py-2 text-xs flex items-center gap-1.5", target === "local" ? "bg-brand text-brand-fg" : "text-muted hover:text-ink")}>
            <Cpu className="w-3.5 h-3.5" /> Local
          </button>
          <button type="button" onClick={() => setTarget("termux")}
            className={cn("px-3 py-2 text-xs flex items-center gap-1.5", target === "termux" ? "bg-brand text-brand-fg" : "text-muted hover:text-ink")}>
            <Smartphone className="w-3.5 h-3.5" /> Termux
          </button>
        </div>
        <span className="text-muted font-mono text-sm">$</span>
        <input className="input font-mono flex-1 min-w-0" value={cmd} onChange={e => setCmd(e.target.value)} maxLength={4000}
          placeholder={target === "termux" ? "termux-battery-status" : "uname -a"} autoFocus disabled={running} />
        <button className="btn-primary" disabled={running || !cmd.trim()}>
          {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Run
        </button>
      </form>

      <div className="text-xs text-muted mt-2 flex flex-wrap gap-2">
        Suggestions:
        {["uname -a", "df -h", "uptime", "ls", "echo hello"].map(s => (
          <button key={s} className="chip hover:text-ink" onClick={() => setCmd(s)}>{s}</button>
        ))}
      </div>

      <div ref={scrollRef} className="mt-6 space-y-3 max-h-[60vh] overflow-y-auto pr-1">
        {isLoading ? (
          [...Array(3)].map((_, i) => <div key={i} className="card p-4 skeleton h-24" />)
        ) : runs.length === 0 ? (
          <EmptyState icon={Terminal} title="No commands run yet" hint="Try `uname -a` to start." />
        ) : runs.map(r => (
          <div key={r.id} className="card overflow-hidden animate-fade-in">
            <div className="px-3 py-2 flex items-center justify-between border-b border-border bg-panel2/50 flex-wrap gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-muted font-mono text-xs">$</span>
                <span className="font-mono text-sm truncate">{r.command}</span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className={r.source === "termux" ? "chip-brand" : "chip"}>
                  {r.source === "termux" ? <Smartphone className="w-3 h-3" /> : <Cpu className="w-3 h-3" />} {r.source}
                </span>
                <span className={r.exitCode === 0 ? "chip-ok" : "chip-err"}>exit {r.exitCode}</span>
                <span className="chip">{r.durationMs}ms</span>
              </div>
            </div>
            {(r.stdout || r.stderr) ? (
              <pre className="p-3 font-mono text-xs whitespace-pre-wrap break-words leading-relaxed">
                {r.stdout && <span className="text-ink">{r.stdout}</span>}
                {r.stderr && <span className="text-err">{r.stderr}</span>}
              </pre>
            ) : (
              <div className="p-3 text-xs text-muted">(no output)</div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
