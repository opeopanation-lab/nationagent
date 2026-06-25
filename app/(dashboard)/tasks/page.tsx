"use client";
import useSWR from "swr";
import { useState } from "react";
import { Plus, Trash2, CheckSquare, Square, Loader2, Calendar, Flag } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Modal } from "@/components/Modal";
import { Skeleton } from "@/components/Skeleton";
import { cn } from "@/lib/utils";
import { fetcher, api, ApiError } from "@/lib/client";

type Task = { id: string; title: string; description?: string | null; status: "todo" | "doing" | "done"; priority: "low" | "med" | "high"; dueAt?: string | null; tags: string };

const statusOrder = ["todo", "doing", "done"] as const;
const priorityColor: Record<string, string> = { high: "chip-err", med: "chip-warn", low: "chip" };

export default function TasksPage() {
  const { data, mutate, isLoading, error } = useSWR<{ tasks: Task[] }>("/api/tasks", fetcher);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | "open" | "done">("open");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ title: "", description: "", priority: "med", dueAt: "", tags: "" });

  const tasks = data?.tasks ?? [];
  const visible = tasks.filter(t => filter === "all" ? true : filter === "done" ? t.status === "done" : t.status !== "done");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim() || saving) return;
    setSaving(true);
    const payload = {
      title: form.title.trim(),
      description: form.description || null,
      priority: form.priority,
      tags: form.tags,
      dueAt: form.dueAt ? new Date(form.dueAt).toISOString() : null,
    };
    const tmpId = `tmp-${Date.now()}`;
    const optimistic: Task = { id: tmpId, status: "todo", ...payload, description: payload.description ?? null } as any;
    mutate({ tasks: [optimistic, ...tasks] }, false);
    setOpen(false);
    setForm({ title: "", description: "", priority: "med", dueAt: "", tags: "" });
    try {
      await api("/api/tasks", { method: "POST", body: payload });
      mutate();
      toast.success("Task added");
    } catch (e: any) {
      toast.error(e instanceof ApiError ? e.message : "Failed to add task");
      mutate();
    } finally { setSaving(false); }
  }

  async function toggle(t: Task) {
    const next = t.status === "done" ? "todo" : "done";
    mutate({ tasks: tasks.map(x => x.id === t.id ? { ...x, status: next } : x) }, false);
    try { await api(`/api/tasks/${t.id}`, { method: "PATCH", body: { status: next } }); mutate(); }
    catch (e: any) { toast.error(e.message); mutate(); }
  }

  async function cycle(t: Task) {
    const next = t.status === "todo" ? "doing" : t.status === "doing" ? "done" : "todo";
    mutate({ tasks: tasks.map(x => x.id === t.id ? { ...x, status: next } : x) }, false);
    try { await api(`/api/tasks/${t.id}`, { method: "PATCH", body: { status: next } }); mutate(); }
    catch (e: any) { toast.error(e.message); mutate(); }
  }

  async function remove(t: Task) {
    mutate({ tasks: tasks.filter(x => x.id !== t.id) }, false);
    try { await api(`/api/tasks/${t.id}`, { method: "DELETE" }); mutate(); toast.success("Deleted"); }
    catch (e: any) { toast.error(e.message); mutate(); }
  }

  return (
    <div>
      <PageHeader
        title="Tasks"
        subtitle="Capture work, set priorities, get to done."
        actions={
          <>
            <div className="flex gap-1 p-1 bg-panel2 border border-border rounded-lg">
              {(["open", "all", "done"] as const).map(f => (
                <button key={f} onClick={() => setFilter(f)}
                  className={cn("px-2.5 py-1 rounded-md text-xs", filter === f ? "bg-brand text-brand-fg" : "text-muted hover:text-ink")}>
                  {f}
                </button>
              ))}
            </div>
            <button className="btn-primary" onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> New task</button>
          </>
        }
      />

      {error ? (
        <div className="card p-4 text-err text-sm">Failed to load: {String(error.message || error)}</div>
      ) : isLoading ? (
        <div className="space-y-2">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-16" />)}</div>
      ) : visible.length === 0 ? (
        <EmptyState icon={CheckSquare} title={filter === "done" ? "No completed tasks yet" : "All clear"}
          hint="Add your first task to get the operator moving."
          action={<button className="btn-primary" onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> New task</button>} />
      ) : (
        <div className="card divide-y divide-border">
          {[...visible].sort((a, b) => statusOrder.indexOf(a.status) - statusOrder.indexOf(b.status)).map(t => (
            <div key={t.id} className="p-3 flex items-start gap-3 hover:bg-panel2/50 transition group">
              <button onClick={() => toggle(t)} className="mt-0.5 text-muted hover:text-brand" aria-label={t.status === "done" ? "Mark as todo" : "Mark done"}>
                {t.status === "done" ? <CheckSquare className="w-5 h-5 text-brand" /> : <Square className="w-5 h-5" />}
              </button>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={cn("font-medium break-words", t.status === "done" && "line-through text-muted")}>{t.title}</span>
                  <button onClick={() => cycle(t)} className={cn("chip", t.status === "doing" && "chip-brand", t.status === "done" && "chip-ok")}>
                    {t.status === "doing" && <Loader2 className="w-3 h-3 animate-spin" />} {t.status}
                  </button>
                  <span className={priorityColor[t.priority]}><Flag className="w-3 h-3" /> {t.priority}</span>
                  {t.dueAt && <span className="chip"><Calendar className="w-3 h-3" /> {new Date(t.dueAt).toLocaleDateString()}</span>}
                  {t.tags && t.tags.split(",").filter(Boolean).map(tag => <span key={tag} className="chip">#{tag.trim()}</span>)}
                </div>
                {t.description && <div className="text-sm text-muted mt-1 whitespace-pre-wrap break-words">{t.description}</div>}
              </div>
              <button onClick={() => remove(t)} className="opacity-0 group-hover:opacity-100 transition btn-ghost p-1.5" aria-label="Delete task"><Trash2 className="w-4 h-4 text-muted" /></button>
            </div>
          ))}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="New task"
        footer={<>
          <button className="btn" onClick={() => setOpen(false)}>Cancel</button>
          <button className="btn-primary" onClick={create as any} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Create
          </button>
        </>}>
        <form onSubmit={create} className="space-y-3">
          <div>
            <label className="label">Title</label>
            <input className="input mt-1" autoFocus value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="Ship v0.2 release" maxLength={500} />
          </div>
          <div>
            <label className="label">Description</label>
            <textarea className="input mt-1" rows={3} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} maxLength={10000} />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="label">Priority</label>
              <select className="select mt-1" value={form.priority} onChange={e => setForm({ ...form, priority: e.target.value })}>
                <option value="low">low</option><option value="med">med</option><option value="high">high</option>
              </select>
            </div>
            <div>
              <label className="label">Due</label>
              <input type="date" className="input mt-1" value={form.dueAt} onChange={e => setForm({ ...form, dueAt: e.target.value })} />
            </div>
            <div>
              <label className="label">Tags (comma)</label>
              <input className="input mt-1" value={form.tags} onChange={e => setForm({ ...form, tags: e.target.value })} placeholder="work,urgent" maxLength={500} />
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
