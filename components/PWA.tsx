"use client";
// Registers the service worker, listens for updates, and shows an "Install"
// banner using the beforeinstallprompt event. Mounted once at the root layout.
import { useEffect, useState, useCallback } from "react";
import { toast } from "sonner";
import { Download, X } from "lucide-react";

// Bump this on every release so the SW URL changes → triggers update detection.
// Build-time substitution would be cleaner; doing it client-side keeps it simple.
const SW_VERSION = process.env.NEXT_PUBLIC_BUILD_ID || "1";
const DISMISS_KEY = "na_install_dismissed_at";
const DISMISS_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

declare global {
  interface WindowEventMap {
    beforeinstallprompt: BeforeInstallPromptEvent;
  }
}

export function PWA() {
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [showInstall, setShowInstall] = useState(false);

  // Register service worker
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;
    if (window.location.protocol !== "https:" && window.location.hostname !== "localhost") return;

    const url = `/sw.js?v=${encodeURIComponent(SW_VERSION)}`;
    navigator.serviceWorker.register(url, { scope: "/" }).then((reg) => {
      // When a new SW is waiting, surface an "update available" toast
      const onUpdate = () => {
        const sw = reg.waiting;
        if (!sw) return;
        toast.message("Update available", {
          description: "A new version of NationAgent is ready.",
          duration: Infinity,
          action: {
            label: "Reload",
            onClick: () => {
              sw.postMessage({ type: "SKIP_WAITING" });
              // Reload once the new SW takes control
              const swListener = () => {
                navigator.serviceWorker.removeEventListener("controllerchange", swListener);
                window.location.reload();
              };
              navigator.serviceWorker.addEventListener("controllerchange", swListener);
            },
          },
        });
      };
      if (reg.waiting) onUpdate();
      reg.addEventListener("updatefound", () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed" && navigator.serviceWorker.controller) {
            onUpdate();
          }
        });
      });
      // Re-check for updates every 30 minutes while the tab is open
      const ivl = setInterval(() => { reg.update().catch(() => {}); }, 30 * 60 * 1000);
      return () => clearInterval(ivl);
    }).catch(() => { /* ignore */ });
  }, []);

  // Capture the install prompt
  useEffect(() => {
    if (typeof window === "undefined") return;
    function onBefore(e: BeforeInstallPromptEvent) {
      e.preventDefault();
      setInstallEvent(e);
      // Respect a recent dismissal
      try {
        const last = Number(localStorage.getItem(DISMISS_KEY) || "0");
        if (Date.now() - last < DISMISS_TTL_MS) return;
      } catch {}
      setShowInstall(true);
    }
    function onInstalled() {
      setShowInstall(false);
      setInstallEvent(null);
      toast.success("NationAgent installed");
    }
    window.addEventListener("beforeinstallprompt", onBefore);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBefore);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const dismiss = useCallback(() => {
    setShowInstall(false);
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch {}
  }, []);

  const install = useCallback(async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice.outcome === "accepted") setShowInstall(false);
    else dismiss();
  }, [installEvent, dismiss]);

  if (!showInstall) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 max-w-sm card p-4 shadow-glow animate-fade-in" role="dialog" aria-label="Install NationAgent">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-brand to-cyan-400 grid place-items-center shrink-0">
          <Download className="w-4 h-4 text-black" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-medium text-sm">Install NationAgent</div>
          <p className="text-xs text-muted mt-1">
            Faster launches, works offline, runs in its own window. No app-store account required.
          </p>
          <div className="flex gap-2 mt-3">
            <button className="btn-primary" onClick={install}>Install</button>
            <button className="btn-ghost" onClick={dismiss}>Not now</button>
          </div>
        </div>
        <button onClick={dismiss} className="btn-ghost p-1 -mr-1 -mt-1" aria-label="Dismiss">
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
