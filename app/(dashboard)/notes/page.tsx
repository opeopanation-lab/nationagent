"use client";
import useSWR from "swr";
import { useState } from "react";
import { Plus, Trash2, Pin, PinOff, StickyNote, Eye, Pencil, Sparkles, Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Skeleton } from "@/components/Skeleton";
import { Markdown } from "@/components/Markdown";
import { cn } from "@/lib/utils";
import { fetcher, api } from "@/lib/client";

type Note = { id: string; title: string; body: string; pinned: boolean; updatedAt: string };

interface IndexStatus {
  totalNotes: number;
  indexedNotes: number;
  totalChunks: number;
  provider: string | null;
  ready: boolean;
}

export default function NotesPage() {
  const { data, mutate, isLoading, error } = useSWR<{ notes: Note[] }>("/api/notes", fetcher);
  const { data: indexData, mutate: mutateIndex } = useSWR<IndexStatus>("/api/notes/reindex", fetcher, { refreshInterval: 8_000 });
  const [active, setActive] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [hits, setHits] = useState<any[]>([]);
  const [useRerank, setUseRerank] = useState(false);
  const [searching, setSearching] = useState(false);
  const notes = data?.notes ?? [];
  const current = notes.find(n => n.id === active) ?? notes[0];

  async function reindex() {
    setReindexing(true);
    try {
      const j = await api<{ ok: boolean; enqueued?: number; error?: string }>("/api/notes/reindex", { method: "POST" });
      if (!j.ok) throw new Error(j.error);
      toast.success(`Re-indexing ${j.enqueued} note${j.enqueued === 1 ? "" : "s"}`);
      setTimeout(() => mutateIndex(), 800);
    } catch (e: any) { toast.error(e.message); }
    finally { setReindexing(false); }
  }

  async function semanticSearch(e?: React.FormEvent) {
    e?.preventDefault();
    if (!searchQ.trim()) { setHits([]); return; }
    setSearching(true);
    try {
      const j = await api<{ ok: boolean; output: any[]; error?: string }>(`/api/store/notes-search/invoke`, {
        method: "POST",
        body: { action: "search", input: { query: searchQ, limit: 8, rerank: useRerank } },
      });
      if (!j.ok) throw new Error(j.error);
      setHits(j.output);
    } catch (e: any) {
      toast.error(e.message);
      setHits([]);
    } finally { setSearching(false); }
  }

  async function create() {
    const tmp: Note = { id: `tmp-${Date.now()}`, title: "New note", body: "", pinned: false, updatedAt: new Date().toISOString() };
    mutate({ notes: [tmp, ...notes] }, false);
    try {
      const j = await api<{ note: Note }>("/api/notes", { method: "POST", body: { title: "New note", body: "" } });
      mutate();
      setActive(j.note.id);
    } catch (e: any) { toast.error(e.message); mutate(); }
  }

  async function update(id: string, patch: Partial<Note>) {
    mutate({ notes: notes.map(n => n.id === id ? { ...n, ...patch } : n) }, false);
    if (id.startsWith("tmp-")) return; // skip persistence for optimistic placeholder
    try { await api(`/api/notes/${id}`, { method: "PATCH", body: patch }); mutate(); }
    catch (e: any) { toast.error(e.message); mutate(); }
  }

  async function remove(id: string) {
    if (!confirm("Delete this note?")) return;
    mutate({ notes: notes.filter(n => n.id !== id) }, false);
    try { await api(`/api/notes/${id}`, { method: "DELETE" }); mutate(); }
    catch (e: any) { toast.error(e.message); mutate(); }
  }

  return (
    <div>
      <PageHeader title="Notes" subtitle="Markdown notes with semantic search. Auto-indexed in the background."
        actions={
          <>
            <button className="btn" onClick={reindex} disabled={reindexing || !indexData?.ready} title={indexData?.ready ? "Reindex all notes" : "Add a model API key first"}>
              {reindexing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              <span className="hidden sm:inline">Reindex</span>
            </button>
            <button className="btn-primary" onClick={create}><Plus className="w-4 h-4" /> New note</button>
          </>
        } />

      {/* Index status banner */}
      {indexData && indexData.totalNotes > 0 && (
        <div className={cn("card p-3 mb-4 flex items-center gap-3 flex-wrap text-xs",
          indexData.ready ? "bg-brand/5 border-brand/30" : "bg-warn/5 border-warn/30")}>
          <Sparkles className={cn("w-4 h-4", indexData.ready ? "text-brand" : "text-warn")} />
          {indexData.ready ? (
            <span>
              <strong className="text-ink">{indexData.indexedNotes}</strong>
              <span className="text-muted"> of </span>
              <strong className="text-ink">{indexData.totalNotes}</strong>
              <span className="text-muted"> notes indexed ({indexData.totalChunks} chunks) via <code className="text-ink">{indexData.provider}</code>. The agent can recall these in chat.</span>
            </span>
          ) : (
            <span className="text-muted">Semantic search is disabled. Add an OpenAI/OpenRouter API key in <a href="/settings#models" className="text-brand hover:underline">Settings → Models</a> to enable RAG over your notes.</span>
          )}
        </div>
      )}

      {/* Semantic search box */}
      {indexData?.ready && notes.length > 0 && (
        <form onSubmit={semanticSearch} className="card p-2 mb-4 flex items-center gap-2">
          <Search className="w-4 h-4 text-muted ml-2 shrink-0" />
          <input className="input border-0 flex-1 bg-transparent" placeholder="Semantic search across your notes…"
            value={searchQ} onChange={e => setSearchQ(e.target.value)} />
          <label
            className={cn("text-xs flex items-center gap-1.5 px-2 py-1 rounded cursor-pointer border",
              useRerank ? "border-brand/40 text-brand bg-brand/10" : "border-fg/10 text-muted hover:text-fg")}
            title="Add a cross-encoder rerank pass over the top-K vector hits. Slower but more precise."
          >
            <input type="checkbox" className="hidden" checked={useRerank} onChange={e => setUseRerank(e.target.checked)} />
            <Sparkles className="w-3 h-3" /> Rerank
          </label>
          <button className="btn-primary" disabled={searching || !searchQ.trim()}>
            {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : "Search"}
          </button>
          {hits.length > 0 && <button type="button" className="btn-ghost" onClick={() => { setHits([]); setSearchQ(""); }}>Clear</button>}
        </form>
      )}
      {hits.length > 0 && (
        <div className="card divide-y divide-border mb-4">
          {hits.map((h: any) => (
            <button key={h.noteId} onClick={() => { setActive(h.noteId); setHits([]); setSearchQ(""); setPreview(true); }}
              className="w-full text-left p-3 hover:bg-panel2/50 transition">
              <div className="flex items-center gap-2 mb-1">
                <span className="font-medium text-sm">{h.title}</span>
                <span className="chip text-[10px]">score {h.score}</span>
                {h.rerankedBy && <span className="chip-brand text-[10px]" title={`Reranked by ${h.rerankedBy}`}>✨ {h.rerankedBy}</span>}
                {h.cosineScore !== undefined && h.rerankedBy && (
                  <span className="text-[10px] text-muted" title="Original cosine score before reranking">cos {h.cosineScore.toFixed(3)}</span>
                )}
              </div>
              <div className="text-xs text-muted line-clamp-2 whitespace-pre-wrap">{h.excerpt}</div>
            </button>
          ))}
        </div>
      )}

      {error ? (
        <div className="card p-4 text-err text-sm">Failed to load: {String(error.message || error)}</div>
      ) : isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-[280px_1fr] gap-4">
          <Skeleton className="h-96" /><Skeleton className="h-96" />
        </div>
      ) : notes.length === 0 ? (
        <EmptyState icon={StickyNote} title="No notes yet" hint="Start a quick note. Markdown-friendly."
          action={<button className="btn-primary" onClick={create}><Plus className="w-4 h-4" /> New note</button>} />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-[280px_1fr] gap-4">
          <div className="card divide-y divide-border max-h-[70vh] overflow-y-auto">
            {notes.map(n => (
              <button key={n.id} onClick={() => setActive(n.id)}
                className={cn("w-full text-left p-3 hover:bg-panel2 transition", current?.id === n.id && "bg-panel2")}>
                <div className="flex items-center justify-between gap-2">
                  <div className="font-medium text-sm truncate">{n.title}</div>
                  {n.pinned && <Pin className="w-3 h-3 text-brand shrink-0" />}
                </div>
                <div className="text-xs text-muted truncate mt-0.5">{n.body || "No content"}</div>
              </button>
            ))}
          </div>
          {current && (
            <div className="card p-4 flex flex-col gap-3 min-h-[70vh]">
              <div className="flex items-center gap-2 flex-wrap">
                <input className="input flex-1 min-w-[180px] text-base font-medium" value={current.title} maxLength={300}
                  onChange={e => update(current.id, { title: e.target.value })} />
                <button className="btn" onClick={() => setPreview(p => !p)} aria-label={preview ? "Edit" : "Preview"}>
                  {preview ? <Pencil className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  <span className="hidden sm:inline">{preview ? "Edit" : "Preview"}</span>
                </button>
                <button className="btn" onClick={() => update(current.id, { pinned: !current.pinned })} aria-label={current.pinned ? "Unpin" : "Pin"}>
                  {current.pinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
                </button>
                <button className="btn-danger" onClick={() => remove(current.id)} aria-label="Delete note"><Trash2 className="w-4 h-4" /></button>
              </div>
              {preview ? (
                <div className="flex-1 overflow-y-auto px-1">
                  {current.body
                    ? <Markdown>{current.body}</Markdown>
                    : <p className="text-sm text-muted italic">Nothing to preview yet — switch to Edit and start writing.</p>}
                </div>
              ) : (
                <textarea className="textarea flex-1 font-mono text-sm" value={current.body} maxLength={100000}
                  onChange={e => update(current.id, { body: e.target.value })} placeholder="Write… (markdown supported)" />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
