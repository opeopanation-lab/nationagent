// Static offline fallback. Precached by the service worker at install time so
// it's available even when the network is down (and the user navigates to a
// route that was never visited before).
import Link from "next/link";
import { CloudOff } from "lucide-react";
import { ReloadButton } from "./reload-button";

export const dynamic = "force-static";

export const metadata = {
  title: "Offline — NationAgent",
  robots: "noindex",
};

export default function OfflinePage() {
  return (
    <div className="min-h-screen grid place-items-center p-6 bg-bg text-ink">
      <div className="card p-8 max-w-md w-full text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-panel2 border border-border grid place-items-center mx-auto">
          <CloudOff className="w-6 h-6 text-muted" />
        </div>
        <h1 className="text-xl font-semibold">You&apos;re offline</h1>
        <p className="text-sm text-muted">
          NationAgent can&apos;t reach the server. Anything cached on this device is still readable;
          new chats, tool invocations, and shell commands need a connection.
        </p>
        <div className="flex gap-2 justify-center flex-wrap pt-2">
          <ReloadButton />
          <Link href="/dashboard" className="btn">Go to dashboard</Link>
        </div>
        <p className="text-[10px] text-muted pt-2">
          Connection will reconnect automatically — most pages re-validate as soon as the network is back.
        </p>
      </div>
    </div>
  );
}
