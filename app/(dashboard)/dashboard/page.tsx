import Link from "next/link";
import { CheckSquare, MessageSquare, Terminal, Workflow, StickyNote, Store, Plug, ArrowUpRight, Sparkles } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/PageHeader";
import { formatDistanceToNow } from "date-fns";

export default async function DashboardPage() {
  const user = (await getCurrentUser())!;
  const [taskCount, openTasks, autoCount, enabledAutos, chatCount, shellCount, noteCount, installCount, keyCount, recentRuns, recentChats, recentInvocations] = await Promise.all([
    db.task.count({ where: { userId: user.id } }),
    db.task.count({ where: { userId: user.id, status: { not: "done" } } }),
    db.automation.count({ where: { userId: user.id } }),
    db.automation.count({ where: { userId: user.id, enabled: true } }),
    db.chat.count({ where: { userId: user.id } }),
    db.shellRun.count({ where: { userId: user.id } }),
    db.note.count({ where: { userId: user.id } }),
    db.connectorInstall.count({ where: { userId: user.id } }),
    db.apiKey.count({ where: { userId: user.id } }),
    db.shellRun.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 5 }),
    db.chat.findMany({ where: { userId: user.id }, orderBy: { updatedAt: "desc" }, take: 4 }),
    db.invocation.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 5 }),
  ]);

  const nothing = taskCount + autoCount + chatCount + shellCount + noteCount + installCount + keyCount === 0;

  const stats = [
    { label: "Open tasks", value: openTasks, total: taskCount, icon: CheckSquare, href: "/tasks", accent: "from-emerald-400/30 to-emerald-500/0" },
    { label: "Active automations", value: enabledAutos, total: autoCount, icon: Workflow, href: "/automations", accent: "from-fuchsia-400/30 to-fuchsia-500/0" },
    { label: "Chats", value: chatCount, icon: MessageSquare, href: "/chat", accent: "from-brand/40 to-brand/0" },
    { label: "Installed apps", value: installCount, icon: Plug, href: "/store", accent: "from-cyan-400/30 to-cyan-500/0" },
  ];

  return (
    <div>
      <PageHeader title={`Welcome, ${user.name.split(" ")[0]}`} subtitle="Your personal operator." />

      {nothing && (
        <div className="card p-6 mb-6 bg-gradient-to-br from-brand-soft to-transparent border-brand/30">
          <div className="flex items-start gap-3">
            <Sparkles className="w-5 h-5 text-brand mt-1 shrink-0" />
            <div className="flex-1">
              <h3 className="font-medium text-lg">Let's get you set up</h3>
              <p className="text-sm text-muted mt-1">Three quick steps and NationAgent comes alive:</p>
              <ol className="mt-3 space-y-2 text-sm">
                <li className="flex items-center gap-2"><span className="w-5 h-5 rounded-full bg-brand text-brand-fg text-xs grid place-items-center">1</span>
                  <Link href="/settings#models" className="hover:text-brand">Add a model API key (OpenRouter, OpenAI, Anthropic, Groq, or Ollama)</Link></li>
                <li className="flex items-center gap-2"><span className="w-5 h-5 rounded-full bg-brand text-brand-fg text-xs grid place-items-center">2</span>
                  <Link href="/store" className="hover:text-brand">Install apps from the App Store (connectors, skills, tools)</Link></li>
                <li className="flex items-center gap-2"><span className="w-5 h-5 rounded-full bg-brand text-brand-fg text-xs grid place-items-center">3</span>
                  <Link href="/chat" className="hover:text-brand">Start a chat or schedule your first automation</Link></li>
              </ol>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map(s => (
          <Link key={s.label} href={s.href} className="card p-4 relative overflow-hidden hover:border-brand/40 transition group">
            <div className={`absolute inset-0 bg-gradient-to-br ${s.accent} opacity-50 pointer-events-none`} />
            <div className="relative flex items-start justify-between">
              <div>
                <div className="text-xs text-muted uppercase tracking-wider">{s.label}</div>
                <div className="text-3xl font-semibold mt-1.5">
                  {s.value}{s.total !== undefined && s.total !== s.value && <span className="text-base text-muted"> / {s.total}</span>}
                </div>
              </div>
              <s.icon className="w-5 h-5 text-muted group-hover:text-brand transition" />
            </div>
          </Link>
        ))}
      </div>

      <div className="grid lg:grid-cols-3 gap-4 mt-6">
        <div className="card p-5 lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-medium">Recent activity</h2>
            <Link href="/shell" className="text-xs text-brand hover:underline flex items-center gap-1">Shell history <ArrowUpRight className="w-3 h-3" /></Link>
          </div>
          {recentRuns.length === 0 && recentInvocations.length === 0 ? (
            <p className="text-sm text-muted">No activity yet. Run a shell command or invoke an installed app.</p>
          ) : (
            <ul className="divide-y divide-border">
              {recentRuns.slice(0, 3).map(r => (
                <li key={r.id} className="py-2.5">
                  <div className="font-mono text-sm truncate">$ {r.command}</div>
                  <div className="text-xs text-muted mt-0.5">
                    <span className={r.exitCode === 0 ? "text-ok" : "text-err"}>exit {r.exitCode}</span> · {r.source} · {r.durationMs}ms · {formatDistanceToNow(r.createdAt, { addSuffix: true })}
                  </div>
                </li>
              ))}
              {recentInvocations.map(inv => (
                <li key={inv.id} className="py-2.5">
                  <div className="text-sm truncate"><span className="chip-brand">{inv.slug}</span> <span className="text-muted">·</span> {inv.action}</div>
                  <div className="text-xs text-muted mt-0.5">
                    <span className={inv.ok ? "text-ok" : "text-err"}>{inv.ok ? "ok" : "error"}</span> · {inv.ms}ms · {formatDistanceToNow(inv.createdAt, { addSuffix: true })}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-medium">Recent chats</h2>
            <Link href="/chat" className="text-xs text-brand hover:underline flex items-center gap-1">All chats <ArrowUpRight className="w-3 h-3" /></Link>
          </div>
          {recentChats.length === 0 ? (
            <p className="text-sm text-muted">No chats yet. <Link href="/chat" className="text-brand hover:underline">Start one</Link>.</p>
          ) : (
            <ul className="space-y-2">
              {recentChats.map(c => (
                <li key={c.id}>
                  <Link href={`/chat/${c.id}`} className="block p-2.5 rounded-lg hover:bg-panel2 transition">
                    <div className="text-sm truncate">{c.title}</div>
                    <div className="text-xs text-muted truncate">{c.model}</div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="grid sm:grid-cols-3 gap-4 mt-6">
        <Link href="/store" className="card p-5 hover:border-brand/40 transition">
          <Store className="w-5 h-5 text-muted mb-2" />
          <div className="font-medium">App Store</div>
          <div className="text-xs text-muted mt-1">{installCount} installed · browse connectors, skills, tools</div>
        </Link>
        <Link href="/notes" className="card p-5 hover:border-brand/40 transition">
          <StickyNote className="w-5 h-5 text-muted mb-2" />
          <div className="font-medium">Notes</div>
          <div className="text-xs text-muted mt-1">{noteCount} saved</div>
        </Link>
        <Link href="/automations" className="card p-5 hover:border-brand/40 transition">
          <Workflow className="w-5 h-5 text-muted mb-2" />
          <div className="font-medium">Automations</div>
          <div className="text-xs text-muted mt-1">Schedule chats & shell jobs</div>
        </Link>
      </div>
    </div>
  );
}
