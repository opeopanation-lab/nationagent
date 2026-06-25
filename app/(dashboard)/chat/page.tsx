"use client";
import useSWR from "swr";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Plus, MessageSquare, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Skeleton } from "@/components/Skeleton";
import { fetcher, api } from "@/lib/client";
import { formatDistanceToNow } from "date-fns";

type Chat = { id: string; title: string; model: string; updatedAt: string; _count: { messages: number } };

export default function ChatsPage() {
  const router = useRouter();
  const { data, mutate, isLoading } = useSWR<{ chats: Chat[] }>("/api/chats", fetcher);
  const chats = data?.chats ?? [];

  async function createChat() {
    try {
      const j = await api<{ chat: Chat }>("/api/chats", { method: "POST", body: {} });
      router.push(`/chat/${j.chat.id}`);
    } catch (e: any) { toast.error(e.message); }
  }
  async function remove(id: string) {
    if (!confirm("Delete chat?")) return;
    mutate({ chats: chats.filter(c => c.id !== id) }, false);
    try { await api(`/api/chats/${id}`, { method: "DELETE" }); mutate(); toast.success("Deleted"); }
    catch (e: any) { toast.error(e.message); mutate(); }
  }

  return (
    <div>
      <PageHeader title="Chats" subtitle="Talk to any model — switch providers per chat."
        actions={<button className="btn-primary" onClick={createChat}><Plus className="w-4 h-4" /> New chat</button>} />
      {isLoading ? (
        <div className="grid sm:grid-cols-2 gap-3">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : chats.length === 0 ? (
        <EmptyState icon={MessageSquare} title="No chats yet" hint="Start a conversation with your agent."
          action={<button className="btn-primary" onClick={createChat}><Plus className="w-4 h-4" /> New chat</button>} />
      ) : (
        <div className="grid sm:grid-cols-2 gap-3">
          {chats.map(c => (
            <div key={c.id} className="card p-4 hover:border-brand/40 transition group flex items-start justify-between gap-2">
              <Link href={`/chat/${c.id}`} className="flex-1 min-w-0">
                <div className="font-medium truncate">{c.title}</div>
                <div className="text-xs text-muted truncate mt-0.5">{c.model}</div>
                <div className="text-xs text-muted mt-2">{c._count.messages} messages · {formatDistanceToNow(new Date(c.updatedAt), { addSuffix: true })}</div>
              </Link>
              <button className="btn-ghost p-1.5 opacity-0 group-hover:opacity-100" onClick={() => remove(c.id)} aria-label="Delete chat"><Trash2 className="w-4 h-4 text-muted" /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
