"use client";
import useSWR from "swr";
import { useState } from "react";
import Link from "next/link";
import { Activity, AlertCircle, CheckCircle2, Clock, Loader2, PlayCircle, RotateCw, Skull, XCircle } from "lucide-react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Skeleton } from "@/components/Skeleton";
import { cn } from "@/lib/utils";
import { fetcher, api } from "@/lib/client";

interface JobRun {
  id: string;
  automationId: string | null;
  queue: string;
  name: string;
  status: "queued" | "running" | "completed" | "failed" | "dlq";
  attempt: number;
  maxAttempts: number;
  summary: string;
  error: string;
  ms: number;
  source: "local" | "bullmq";
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  automation: { name: string; trigger: string } | null;
}

interface QueueStats { waiting: number; active: number; completed: number; failed: number; delayed: number; }
interface JobsResponse { runs: JobRun[]; queue: QueueStats | null; queueEnabled: boolean; }

const STATUS_META: Record<JobRun["status"], { label: string; chip: string; icon: any }> = {
  queued:    { label: "queued",    chip: "chip",       icon: Clock },
  running:   { label: "running",   chip: "chip-brand", icon: Loader2 },
  completed: { label: "completed", chip: "chip-ok",    icon: CheckCircle2 },
  failed:    { label: "failed",    chip: "chip-warn",  icon: AlertCircle },
  dlq:       { label: "dead-letter", chip: "chip-err", icon: Skull },
};

export default function JobsPage() {
  const [filter, setFilter] = useState<"all" | JobRun["status"]>("all");
  const { data, mutate, isLoading } = useSWR<JobsResponse>(
    filter === "all" ? "/api/jobs" : `/api/jobs?status=${filter}`,
    fetcher,
    { refreshInterval: 5_000 } // live updates
  );

  const runs = data?.runs ?? [];
  const queue = data?.queue;
  const queueEnabled = data?.queueEnabled ?? false;

  async function retry(id: string) {
    try {
      await api(`/api/jobs/${id}/retry`, { method: "POST" });
      toast.success("Retry enqueued");
      mutate();
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Jobs"
        subtitle={queueEnabled
          ? "Live queue stats and execution history. Worker is running with retries + backoff."
          : "Direct in-process execution. Set REDIS_URL in .env to enable the durable queue and retries."}
        actions={
          <Link href="/automations" className="btn-primary">
            <PlayCircle className="w-4 h-4" /> Automations
          </Link>
        }
      />

      {/* Queue stats — only shown when BullMQ is wired up */}
      {queueEnabled && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-6">
          {[
            { label: "Waiting",   value: queue?.waiting ?? 0,   color: "text-muted" },
            { label: "Active",    value: queue?.active ?? 0,    color: "text-brand" },
            { label: "Completed", value: queue?.completed ?? 0, color: "text-ok" },
            { label: "Failed",    value: queue?.failed ?? 0,    color: "text-warn" },
            { label: "Delayed",   value: queue?.delayed ?? 0,   color: "text-muted" },
          ].map(s => (
            <div key={s.label} className="card p-3">
              <div className="text-xs text-muted uppercase tracking-wider">{s.label}</div>
              <div className={cn("text-2xl font-semibold mt-1", s.color)}>{s.value}</div>
            </div>
          ))}
        </div>
      )}

      {!queueEnabled && (
        <div className="card p-4 mb-6 bg-warn/5 border-warn/30 flex items-start gap-3">
          <Activity className="w-4 h-4 text-warn mt-0.5 shrink-0" />
          <div className="text-sm">
            <strong>Queue not configured.</strong> Jobs run synchronously in the web process.
            For retries, backoff and horizontal scaling, set <code className="text-ink">REDIS_URL</code> in <code className="text-ink">.env</code> and (optionally) run a separate worker container.
            See <code className="text-ink">docs/QUEUE.md</code>.
          </div>
        </div>
      )}

      {/* Status filter pills */}
      <div className="flex flex-wrap gap-1 p-1 bg-panel2 border border-border rounded-lg w-fit mb-4">
        {(["all", "queued", "running", "completed", "failed", "dlq"] as const).map(s => (
          <button key={s} onClick={() => setFilter(s)}
            className={cn("px-2.5 py-1 rounded-md text-xs capitalize",
              filter === s ? "bg-brand text-brand-fg" : "text-muted hover:text-ink")}>
            {s === "dlq" ? "dead-letter" : s}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="space-y-2">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-16" />)}</div>
      ) : runs.length === 0 ? (
        <EmptyState icon={Activity} title="No job runs yet"
          hint="Trigger an automation manually or wait for a cron to fire." />
      ) : (
        <div className="card divide-y divide-border">
          {runs.map(r => {
            const meta = STATUS_META[r.status];
            const Icon = meta.icon;
            const isRunning = r.status === "running";
            return (
              <div key={r.id} className="p-3 flex items-start gap-3 hover:bg-panel2/40 transition">
                <Icon className={cn("w-4 h-4 mt-0.5 shrink-0",
                  r.status === "completed" && "text-ok",
                  r.status === "failed" && "text-warn",
                  r.status === "dlq" && "text-err",
                  r.status === "running" && "text-brand animate-spin",
                  r.status === "queued" && "text-muted")} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-sm truncate">{r.name}</span>
                    <span className={meta.chip}>{meta.label}</span>
                    <span className="chip">{r.queue}</span>
                    {r.maxAttempts > 1 && <span className="chip text-[10px]">attempt {r.attempt}/{r.maxAttempts}</span>}
                    {r.source === "bullmq" && <span className="chip text-[10px] text-brand">bullmq</span>}
                  </div>
                  <div className="text-xs text-muted mt-1 truncate">
                    {r.summary || (isRunning ? "running…" : r.status === "queued" ? "waiting in queue" : "")}
                  </div>
                  {r.error && (
                    <pre className="mt-2 text-xs font-mono text-err whitespace-pre-wrap break-words max-h-20 overflow-auto bg-err/5 border border-err/20 rounded p-2">{r.error}</pre>
                  )}
                  <div className="text-[10px] text-muted mt-1">
                    {formatDistanceToNow(new Date(r.createdAt), { addSuffix: true })}
                    {r.ms > 0 && ` · ${r.ms}ms`}
                    {r.automation && <> · cron: <code className="text-ink/70">{r.automation.trigger}</code></>}
                  </div>
                </div>
                {(r.status === "failed" || r.status === "dlq") && r.automationId && (
                  <button className="btn-ghost p-1.5" onClick={() => retry(r.id)} title="Retry">
                    <RotateCw className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
