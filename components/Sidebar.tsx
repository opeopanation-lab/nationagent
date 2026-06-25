"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, CheckSquare, Bot, MessageSquare, Terminal, Workflow, KeyRound, StickyNote, Settings, Store, Activity } from "lucide-react";
import { Brand } from "./Brand";
import { cn } from "@/lib/utils";
import { useState } from "react";

const nav = [
  { href: "/dashboard",   label: "Overview",    icon: LayoutDashboard },
  { href: "/tasks",       label: "Tasks",       icon: CheckSquare },
  { href: "/chat",        label: "Chat",        icon: MessageSquare },
  { href: "/shell",       label: "Shell",       icon: Terminal },
  { href: "/automations", label: "Automations", icon: Workflow },
  { href: "/jobs",        label: "Jobs",        icon: Activity },
  { href: "/notes",       label: "Notes",       icon: StickyNote },
  { href: "/store",       label: "App Store",   icon: Store },
  { href: "/settings",    label: "Settings",    icon: Settings },
];

export function Sidebar() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="md:hidden fixed top-3 left-3 z-40 btn" onClick={() => setOpen(v => !v)} aria-label="Toggle nav">☰</button>
      <aside className={cn(
        "fixed md:sticky top-0 z-30 h-screen w-64 shrink-0 bg-panel border-r border-border p-4 flex flex-col gap-2 transition-transform",
        open ? "translate-x-0" : "-translate-x-full md:translate-x-0"
      )}>
        <div className="px-2 py-1.5"><Brand /></div>
        <nav className="mt-3 flex flex-col gap-0.5">
          {nav.map(item => {
            const active = path === item.href || (item.href !== "/dashboard" && path.startsWith(item.href));
            const Icon = item.icon;
            return (
              <Link key={item.href} href={item.href} onClick={() => setOpen(false)}
                className={cn(
                  "flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition",
                  active ? "bg-brand-soft text-ink shadow-glow" : "text-muted hover:text-ink hover:bg-panel2"
                )}>
                <Icon className="w-4 h-4" /> {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto p-3 rounded-lg bg-panel2 border border-border text-xs text-muted">
          <div className="font-medium text-ink mb-1">Tip</div>
          Install connectors & skills in the <Link href="/store" className="text-brand hover:underline">App Store</Link>. Configure models in <Link href="/settings" className="text-brand hover:underline">Settings</Link>.
        </div>
      </aside>
      {open && <div className="md:hidden fixed inset-0 z-20 bg-black/50" onClick={() => setOpen(false)} />}
    </>
  );
}
