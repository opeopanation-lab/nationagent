"use client";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/client";

export function Topbar({ user }: { user: { name: string; email: string } }) {
  const router = useRouter();
  async function logout() {
    try { await api("/api/auth/logout", { method: "POST" }); toast.success("Signed out"); }
    catch {}
    router.push("/login"); router.refresh();
  }
  return (
    <header className="sticky top-0 z-10 bg-bg/80 backdrop-blur border-b border-border">
      <div className="max-w-7xl mx-auto px-4 md:px-8 h-14 flex items-center justify-between">
        <div className="text-sm text-muted md:ml-0 ml-10 truncate">Welcome back, <span className="text-ink">{user.name}</span></div>
        <div className="flex items-center gap-3">
          <div className="hidden sm:flex flex-col items-end leading-tight">
            <span className="text-sm truncate max-w-[180px]">{user.name}</span>
            <span className="text-xs text-muted truncate max-w-[180px]">{user.email}</span>
          </div>
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-brand to-cyan-400 grid place-items-center text-xs font-semibold text-black shrink-0">
            {user.name.split(" ").map(s => s[0]).slice(0, 2).join("")}
          </div>
          <button onClick={logout} className="btn-ghost" title="Sign out" aria-label="Sign out"><LogOut className="w-4 h-4" /></button>
        </div>
      </div>
    </header>
  );
}
