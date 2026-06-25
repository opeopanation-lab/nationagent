"use client";
import useSWR from "swr";
import { useState } from "react";
import { Plus, Trash2, Play, Workflow, Power, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Modal } from "@/components/Modal";
import { Skeleton } from "@/components/Skeleton";
import { cn } from "@/lib/utils";
import { fetcher, api } from "@/lib/client";

type Auto = { id: string; name: string; description?: string | null; trigger: string; action: string; payload: string; enabled: boolean; lastRunAt?: string | null; maxAttempts?: number };
interface Endpoint { id: string; name: string; enabled: boolean }

export default function AutomationsPage() {
  const { data, mutate, isLoading } = useSWR<{ automations: Auto[] }>("/api/automations", fetcher);
  const { data: endpointData } = useSWR<{ endpoints: Endpoint[] }>("/api/webhook-endpoints", fetcher);
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [triggerMode, setTriggerMode] = useState<"cron" | "webhook">("cron");
  const [form, setForm] = useState({ name: "", description: "", trigger: "0 9 * * *", action: "chat", payload: '{"prompt":"Give me today\'s briefing"}', maxAttempts: 3 });
  const items = data?.automations ?? [];
  const endpoints = endpointData?.endpoints ?? [];

  async function create(e: React.FormEvent) {
    e.preventDefault(); if (saving) return; setSaving(true);
    try {
      await api("/api/automations", { method: "POST", body: form });
      mutate(); toast.success("Automation created"); setOpen(false);
      setForm({ name: "", description: "", trigger: "0 9 * * *", action: "chat", payload: '{"prompt":"..."}', maxAttempts: 3 });
    } catch (e: any) { toast.error(e.message); }
    finally { setSaving(false); }
  }
  async function toggle(a: Auto) {
    mutate({ automations: items.map(x => x.id === a.id ? { ...x, enabled: !a.enabled } : x) }, false);
    try { await api(`/api/automations/${a.id}`, { method: "PATCH", body: { enabled: !a.enabled } }); mutate(); }
    catch (e: any) { toast.error(e.message); mutate(); }
  }
  async function remove(a: Auto) {
    if (!confirm(`Delete automation "${a.name}"?`)) return;
    mutate({ automations: items.filter(x => x.id !== a.id) }, false);
    try { await api(`/api/automations/${a.id}`, { method: "DELETE" }); mutate(); toast.success("Deleted"); }
    catch (e: any) { toast.error(e.message); mutate(); }
  }
  async function runNow(a: Auto) {
    setRunning(a.id);
    try {
      const j = await api<{ ok: boolean; jobRunId: string; mode: "queued" | "direct" }>(`/api/automations/${a.id}/run`, { method: "POST" });
      toast.success(j.mode === "queued" ? "Enqueued — see Jobs" : "Ran directly");
      mutate();
    } catch (e: any) { toast.error(e.message); }
    finally { setRunning(null); }
  }

  return (
    <div>
      <PageHeader title="Automations" subtitle="Schedule chats and shell jobs. Cron expressions are validated and run by the built-in scheduler."
        actions={<button className="btn-primary" onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> New automation</button>} />

      {isLoading ? (
        <div className="grid sm:grid-cols-2 gap-3">{[...Array(3)].map((_, i) => <Skeleton key={i} className="h-32" />)}</div>
      ) : items.length === 0 ? (
        <EmptyState icon={Workflow} title="No automations yet" hint="Schedule a daily briefing or a nightly backup."
          action={<button className="btn-primary" onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> New automation</button>} />
      ) : (
        <div className="grid sm:grid-cols-2 gap-3">
          {items.map(a => (
            <div key={a.id} className="card p-4 flex flex-col gap-3 animate-fade-in">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium truncate">{a.name}</div>
                  {a.description && <div className="text-xs text-muted mt-0.5">{a.description}</div>}
                </div>
                <button onClick={() => toggle(a)} className={cn("btn-ghost p-1.5", a.enabled ? "text-ok" : "text-muted")} aria-label={a.enabled ? "Disable" : "Enable"}>
                  <Power className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="chip-brand">{a.action}</span>
                {a.trigger.startsWith("webhook:")
                  ? <span className="chip font-mono">🔔 webhook</span>
                  : <span className="chip font-mono">⏱ {a.trigger}</span>}
                <span className={a.enabled ? "chip-ok" : "chip"}>{a.enabled ? (a.trigger.startsWith("webhook:") ? "listening" : "scheduled") : "paused"}</span>
                {a.lastRunAt && <span className="chip">last: {new Date(a.lastRunAt).toLocaleString()}</span>}
              </div>
              <pre className="text-xs font-mono p-2 bg-panel2 rounded-lg max-h-24 overflow-auto text-muted break-words whitespace-pre-wrap">{a.payload}</pre>
              <div className="flex gap-2 mt-auto">
                <button className="btn flex-1" onClick={() => runNow(a)} disabled={running === a.id}>
                  {running === a.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Run now
                </button>
                <button className="btn-danger" onClick={() => remove(a)} aria-label="Delete"><Trash2 className="w-4 h-4" /></button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="New automation"
        footer={<><button className="btn" onClick={() => setOpen(false)}>Cancel</button>
          <button className="btn-primary" onClick={create as any} disabled={saving}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Create</button></>}>
        <form onSubmit={create} className="space-y-3">
          <div><label className="label">Name</label><input className="input mt-1" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} required maxLength={200} /></div>
          <div><label className="label">Description</label><input className="input mt-1" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} maxLength={2000} /></div>
          <div>
            <label className="label">Trigger type</label>
            <div className="flex gap-1 mt-1 p-1 bg-panel2 border border-border rounded-lg w-fit">
              <button type="button" onClick={() => { setTriggerMode("cron"); setForm({ ...form, trigger: "0 9 * * *" }); }}
                className={cn("px-2.5 py-1 rounded-md text-xs", triggerMode === "cron" ? "bg-brand text-brand-fg" : "text-muted hover:text-ink")}>
                ⏱ Cron schedule
              </button>
              <button type="button" onClick={() => { setTriggerMode("webhook"); setForm({ ...form, trigger: endpoints[0] ? `webhook:${endpoints[0].id}` : "" }); }}
                className={cn("px-2.5 py-1 rounded-md text-xs", triggerMode === "webhook" ? "bg-brand text-brand-fg" : "text-muted hover:text-ink")}>
                🔔 Webhook
              </button>
            </div>
          </div>
          {triggerMode === "cron" ? (
            <div><label className="label">Cron expression</label>
              <input className="input mt-1 font-mono" value={form.trigger} onChange={e => setForm({ ...form, trigger: e.target.value })} maxLength={200} />
              <p className="text-[10px] text-muted mt-1">e.g. <span className="kbd">0 9 * * *</span> for 9 AM daily, <span className="kbd">*/15 * * * *</span> every 15 min</p>
            </div>
          ) : (
            <div><label className="label">Webhook endpoint</label>
              {endpoints.length === 0 ? (
                <p className="text-xs text-warn mt-1">No webhooks yet — create one in <a href="/settings#webhooks" className="text-brand hover:underline">Settings → Webhooks</a> first.</p>
              ) : (
                <select className="select mt-1" value={form.trigger.startsWith("webhook:") ? form.trigger : `webhook:${endpoints[0].id}`}
                  onChange={e => setForm({ ...form, trigger: e.target.value })}>
                  {endpoints.map(ep => <option key={ep.id} value={`webhook:${ep.id}`}>{ep.name}{!ep.enabled && " (paused)"}</option>)}
                </select>
              )}
              <p className="text-[10px] text-muted mt-1">Reference incoming data with <code className="text-ink">{`{{event.field}}`}</code> in your payload.</p>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <div><label className="label">Action</label>
              <select className="select mt-1" value={form.action} onChange={e => setForm({ ...form, action: e.target.value })}>
                <option value="chat">chat</option><option value="shell">shell</option><option value="invoke">invoke</option><option value="webhook">webhook</option>
              </select>
            </div>
            <div><label className="label">Max attempts</label>
              <input type="number" min={1} max={10} className="input mt-1" value={form.maxAttempts} onChange={e => setForm({ ...form, maxAttempts: Math.max(1, Math.min(10, Number(e.target.value) || 1)) })} />
            </div>
          </div>
          <div><label className="label">Payload (JSON)</label><textarea className="textarea mt-1 font-mono text-xs" rows={5} value={form.payload} onChange={e => setForm({ ...form, payload: e.target.value })} maxLength={10000} /></div>
          <p className="text-xs text-muted">Cron format: <code>min hr dom mon dow</code>. Use <span className="kbd">0 9 * * *</span> for 9 AM daily.</p>
          <p className="text-xs text-muted">Payload examples by action:
            <br />• <code>chat</code>: <code>{`{"prompt":"Give me a briefing"}`}</code>
            <br />• <code>shell</code>: <code>{`{"command":"df -h","target":"local"}`}</code>
            <br />• <code>invoke</code>: <code>{`{"slug":"weather","action":"forecast","input":{"city":"Lagos"}}`}</code>
            <br />• <code>webhook</code>: <code>{`{"url":"https://...","method":"POST","body":{"k":"v"}}`}</code>
          </p>
        </form>
      </Modal>
    </div>
  );
}
