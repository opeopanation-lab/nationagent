"use client";
import useSWR from "swr";
import { useMemo, useState, useEffect } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Search, Download, Trash2, Settings, Play, CheckCircle2, AlertCircle, Loader2, Sparkles, Plug, Wrench, X, Link2, Unlink, Globe, Package } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { cn } from "@/lib/utils";
import { fetcher, api } from "@/lib/client";
import type { CatalogEntry, ConfigField } from "@/lib/catalog";

interface OAuthStatus { provider: string; available: boolean; connected: boolean; label: string | null; }
type StoreItem = CatalogEntry & {
  installed: boolean;
  enabled: boolean;
  configured: boolean;
  oauth: OAuthStatus | null;
};

const kindIcon = { connector: Plug, skill: Sparkles, tool: Wrench } as const;

export default function StorePage() {
  const { data, mutate, isLoading } = useSWR<{ items: StoreItem[] }>("/api/store", fetcher);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "connector" | "skill" | "tool">("all");
  const [active, setActive] = useState<StoreItem | null>(null);
  const searchParams = useSearchParams();
  const router = useRouter();

  // Handle the post-OAuth redirect: show a toast & open the right drawer
  useEffect(() => {
    const oauth = searchParams.get("oauth");
    const slug = searchParams.get("slug");
    const message = searchParams.get("message");
    if (!oauth) return;
    if (oauth === "ok") {
      toast.success(`Connected${message ? ` as ${message}` : ""}`);
    } else if (oauth === "error") {
      toast.error(`OAuth failed: ${message || "unknown"}`);
    }
    // Clean the URL
    router.replace("/store");
    mutate();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const items = useMemo(() => data?.items ?? [], [data]);
  const visible = useMemo(() => items.filter(i =>
    (kind === "all" || i.kind === kind) &&
    (q === "" || (i.name + " " + i.tagline + " " + i.category).toLowerCase().includes(q.toLowerCase()))
  ), [items, q, kind]);

  const counts = { all: items.length, connector: items.filter(i => i.kind === "connector").length, skill: items.filter(i => i.kind === "skill").length, tool: items.filter(i => i.kind === "tool").length };

  const [installUrlOpen, setInstallUrlOpen] = useState(false);
  const [manifestUrl, setManifestUrl] = useState("");
  const [installing, setInstalling] = useState(false);

  async function installFromUrl(e: React.FormEvent) {
    e.preventDefault(); if (installing) return; setInstalling(true);
    try {
      const j = await api<{ slug: string }>("/api/marketplace", { method: "POST", body: { manifestUrl } });
      toast.success(`Installed ${j.slug}`);
      setInstallUrlOpen(false); setManifestUrl(""); mutate();
    } catch (e: any) { toast.error(e.message); }
    finally { setInstalling(false); }
  }

  return (
    <div>
      <PageHeader title="App Store" subtitle="Connectors, skills and tools. Install, configure, run." actions={
        <button className="btn" onClick={() => setInstallUrlOpen(true)}>
          <Globe className="w-4 h-4" /> <span className="hidden sm:inline">Install from URL</span>
        </button>
      } />

      <div className="flex flex-wrap gap-2 mb-4">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
          <input className="input pl-9" placeholder="Search the store…" value={q} onChange={e => setQ(e.target.value)} />
        </div>
        <div className="flex gap-1 p-1 bg-panel2 border border-border rounded-lg">
          {(["all", "connector", "skill", "tool"] as const).map(k => (
            <button key={k} onClick={() => setKind(k)}
              className={cn("px-3 py-1.5 rounded-md text-xs capitalize", kind === k ? "bg-brand text-brand-fg" : "text-muted hover:text-ink")}>
              {k === "all" ? "All" : k + "s"} <span className="opacity-60">({counts[k]})</span>
            </button>
          ))}
        </div>
      </div>

      {installUrlOpen && (
        <div className="card p-4 mb-4 animate-fade-in">
          <form onSubmit={installFromUrl} className="flex flex-wrap items-center gap-2">
            <Package className="w-4 h-4 text-brand shrink-0" />
            <span className="text-sm whitespace-nowrap">Install from manifest URL:</span>
            <input className="input flex-1 min-w-[260px] font-mono text-xs" type="url" required autoFocus
              placeholder="https://example.com/connector.json"
              value={manifestUrl} onChange={e => setManifestUrl(e.target.value)} />
            <button className="btn-primary" disabled={installing}>
              {installing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} Install
            </button>
            <button type="button" className="btn-ghost" onClick={() => setInstallUrlOpen(false)}>Cancel</button>
          </form>
          <p className="text-[10px] text-muted mt-2">
            Manifests are declarative JSON. No remote code runs in your browser or server. URLs are SSRF-filtered. See <code className="text-ink">docs/MARKETPLACE.md</code> for the format.
          </p>
        </div>
      )}

      {isLoading ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {[...Array(6)].map((_, i) => <div key={i} className="skeleton h-40" />)}
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {visible.map(item => {
            const KindIcon = kindIcon[item.kind];
            return (
              <button key={item.slug} onClick={() => setActive(item)}
                className="card p-4 text-left hover:border-brand/40 transition group flex flex-col gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-xl grid place-items-center text-2xl shrink-0" style={{ background: item.color + "33", border: `1px solid ${item.color}55` }}>{item.icon}</div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <div className="font-medium truncate">{item.name}</div>
                      {item.installed && (item.configured ? <CheckCircle2 className="w-3.5 h-3.5 text-ok shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 text-warn shrink-0" />)}
                    </div>
                    <div className="text-xs text-muted truncate">{item.tagline}</div>
                  </div>
                </div>
                <p className="text-xs text-muted line-clamp-2">{item.description}</p>
                <div className="flex items-center justify-between mt-auto">
                  <span className="chip"><KindIcon className="w-3 h-3" /> {item.kind}</span>
                  <span className="text-xs text-muted">{item.category}</span>
                </div>
                {item.installed && (
                  <div className="text-[10px] flex items-center gap-1 text-ok"><CheckCircle2 className="w-3 h-3" /> Installed</div>
                )}
              </button>
            );
          })}
        </div>
      )}

      {active && <AppDrawer item={active} onClose={() => setActive(null)} onChanged={() => { mutate(); }} />}
    </div>
  );
}

function AppDrawer({ item, onClose, onChanged }: { item: StoreItem; onClose: () => void; onChanged: () => void }) {
  // Market apps don't expose /config — their secrets are saved through /api/marketplace/[slug]
  const isMarketItem = item.slug.startsWith("m.");
  const { data: cfgData, mutate: mutateCfg } = useSWR<{ config: Record<string, any>; installed: boolean; enabled: boolean }>(
    isMarketItem ? null : `/api/store/${item.slug}/config`, fetcher
  );
  const [tab, setTab] = useState<"about" | "configure" | "run">(item.installed ? (item.configured ? "run" : "configure") : "about");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Record<string, any>>({});
  const [action, setAction] = useState(item.actions[0]?.id || "");
  const [actionInput, setActionInput] = useState<Record<string, any>>({});
  const [result, setResult] = useState<any>(null);

  useEffect(() => { if (cfgData?.config) setForm(cfgData.config); }, [cfgData]);

  async function install() {
    setBusy(true);
    try {
      await api(`/api/store/${item.slug}/install`, { method: "POST", body: {} });
      toast.success(`${item.name} installed`);
      onChanged(); mutateCfg();
      setTab(item.zeroConfig || item.config.length === 0 ? "run" : "configure");
    } catch (e: any) { toast.error(e.message); }
    finally { setBusy(false); }
  }
  const isMarket = item.slug.startsWith("m.");
  const bareSlug = isMarket ? item.slug.slice(2) : item.slug;

  async function uninstall() {
    if (!confirm(`Uninstall ${item.name}?`)) return;
    setBusy(true);
    try {
      if (isMarket) {
        await api(`/api/marketplace/${encodeURIComponent(bareSlug)}`, { method: "DELETE" });
      } else {
        await api(`/api/store/${item.slug}/install`, { method: "DELETE" });
      }
      toast.success("Uninstalled");
      onChanged();
      onClose();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  async function saveConfig() {
    setBusy(true);
    try {
      if (isMarket) {
        await api(`/api/marketplace/${encodeURIComponent(bareSlug)}`, { method: "PUT", body: { config: form } });
      } else {
        await api(`/api/store/${item.slug}/config`, { method: "PUT", body: { config: form } });
      }
      toast.success("Configuration saved");
      mutateCfg(); onChanged();
      setTab("run");
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  async function runAction() {
    setBusy(true); setResult(null);
    try {
      const j = await api<any>(`/api/store/${item.slug}/invoke`, { method: "POST", body: { action, input: actionInput } });
      setResult(j);
      if (j.ok) toast.success(`Ran ${action} in ${j.ms}ms`); else toast.error(j.error || "Failed");
    } catch (e: any) { toast.error(e.message); }
    finally { setBusy(false); }
  }
  async function launchTermux() {
    try {
      const j = await api<{ mode: string; url?: string; ok: boolean; message?: string }>("/api/termux/launch", { method: "POST" });
      if (j.mode === "intent" && j.url) { window.location.href = j.url; return; }
      if (j.ok) toast.success("Termux launched on connected device");
      else toast.error(j.message || "Could not launch Termux. See Settings → Termux.");
    } catch (e: any) { toast.error(e.message); }
  }

  function connectOAuth() {
    if (!item.oauth?.available) return;
    // Full page navigation (the start endpoint 302s to the provider)
    window.location.href = `/api/oauth/${item.oauth.provider}/start`;
  }
  async function disconnectOAuth() {
    if (!item.oauth?.connected) return;
    if (!confirm(`Disconnect ${item.oauth.provider}? Other connectors using the same account will also lose access.`)) return;
    setBusy(true);
    try {
      await api(`/api/oauth/${item.oauth.provider}`, { method: "DELETE" });
      toast.success("Disconnected");
      onChanged(); mutateCfg();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 z-50 flex animate-fade-in">
      <div className="flex-1 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="w-full max-w-xl bg-panel border-l border-border h-full overflow-y-auto">
        <div className="sticky top-0 bg-panel/95 backdrop-blur border-b border-border p-4 flex items-start justify-between z-10">
          <div className="flex gap-3 items-start min-w-0">
            <div className="w-12 h-12 rounded-xl grid place-items-center text-2xl shrink-0" style={{ background: item.color + "33", border: `1px solid ${item.color}55` }}>{item.icon}</div>
            <div className="min-w-0">
              <div className="flex items-center gap-2"><h2 className="font-semibold truncate">{item.name}</h2>
                <span className="chip capitalize">{item.kind}</span>
              </div>
              <div className="text-xs text-muted truncate">{item.tagline}</div>
            </div>
          </div>
          <button className="btn-ghost p-1.5" onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>

        <div className="px-4 pt-3 flex gap-1 border-b border-border">
          {(["about", "configure", "run"] as const).map(t => (
            <button key={t} onClick={() => setTab(t)} disabled={t !== "about" && !item.installed}
              className={cn("px-3 py-2 text-sm capitalize border-b-2 -mb-px transition",
                tab === t ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink disabled:opacity-30 disabled:cursor-not-allowed"
              )}>{t}</button>
          ))}
        </div>

        <div className="p-4">
          {tab === "about" && (
            <div className="space-y-4">
              <p className="text-sm leading-relaxed">{item.description}</p>
              {item.docsUrl && <a className="text-brand text-sm hover:underline" href={item.docsUrl} target="_blank" rel="noreferrer">Documentation ↗</a>}

              {item.oauth && (
                <OAuthBlock
                  status={item.oauth}
                  onConnect={connectOAuth}
                  onDisconnect={disconnectOAuth}
                  busy={busy}
                />
              )}

              <div>
                <div className="label mb-1">Actions exposed</div>
                <ul className="space-y-1">
                  {item.actions.length === 0 && <li className="text-xs text-muted">(No directly callable actions — used internally.)</li>}
                  {item.actions.map(a => <li key={a.id} className="text-sm flex items-center gap-2"><Play className="w-3 h-3 text-brand" /> {a.label}</li>)}
                </ul>
              </div>
              <div className="flex gap-2 pt-2">
                {!item.installed ? (
                  <button className="btn-primary flex-1" onClick={install} disabled={busy}>
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} Install
                  </button>
                ) : (
                  <>
                    <button className="btn flex-1" onClick={() => setTab("configure")}><Settings className="w-4 h-4" /> Configure</button>
                    <button className="btn-danger" onClick={uninstall}><Trash2 className="w-4 h-4" /></button>
                  </>
                )}
              </div>
              {item.slug === "termux" && (
                <button className="btn w-full" onClick={launchTermux}>📱 Launch Termux on device</button>
              )}
            </div>
          )}

          {tab === "configure" && (
            <div className="space-y-3">
              {item.oauth && (
                <OAuthBlock
                  status={item.oauth}
                  onConnect={connectOAuth}
                  onDisconnect={disconnectOAuth}
                  busy={busy}
                />
              )}
              {item.config.length === 0 && !item.oauth && <p className="text-sm text-muted">No configuration required.</p>}
              {item.config.length > 0 && item.oauth && (
                <div className="text-xs text-muted border-t border-border pt-3">— or set credentials manually —</div>
              )}
              {item.config.map(f => <Field key={f.key} f={f} value={form[f.key]} onChange={v => setForm({ ...form, [f.key]: v })} />)}
              {item.config.length > 0 && (
                <div className="flex gap-2 pt-2">
                  <button className="btn-primary flex-1" onClick={saveConfig} disabled={busy}>
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Save configuration
                  </button>
                  <button className="btn-danger" onClick={uninstall}><Trash2 className="w-4 h-4" /></button>
                </div>
              )}
            </div>
          )}

          {tab === "run" && (
            <div className="space-y-3">
              {item.actions.length === 0 ? (
                <p className="text-sm text-muted">This app has no directly callable actions.</p>
              ) : (
                <>
                  <div>
                    <label className="label">Action</label>
                    <select className="select mt-1" value={action} onChange={e => { setAction(e.target.value); setActionInput({}); setResult(null); }}>
                      {item.actions.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
                    </select>
                  </div>
                  {item.actions.find(a => a.id === action)?.inputs.map(f => (
                    <Field key={f.key} f={f} value={actionInput[f.key]} onChange={v => setActionInput({ ...actionInput, [f.key]: v })} />
                  ))}
                  <button className="btn-primary w-full" onClick={runAction} disabled={busy}>
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Run
                  </button>
                  {result && (
                    <div className={cn("card p-3 text-xs font-mono whitespace-pre-wrap break-words max-h-80 overflow-auto",
                      result.ok ? "border-ok/30" : "border-err/30")}>
                      <div className="flex items-center gap-2 mb-2 text-[11px]">
                        {result.ok ? <CheckCircle2 className="w-3 h-3 text-ok" /> : <AlertCircle className="w-3 h-3 text-err" />}
                        <span className={result.ok ? "text-ok" : "text-err"}>{result.ok ? "ok" : "error"}</span>
                        <span className="text-muted">· {result.ms}ms</span>
                      </div>
                      {result.error && <div className="text-err mb-2">{result.error}</div>}
                      {result.output !== undefined && result.output !== null && <pre>{JSON.stringify(result.output, null, 2)}</pre>}
                    </div>
                  )}
                </>
              )}
              {item.slug === "termux" && (
                <button className="btn w-full" onClick={launchTermux}>📱 Open Termux on device</button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function OAuthBlock({ status, onConnect, onDisconnect, busy }: {
  status: OAuthStatus;
  onConnect: () => void;
  onDisconnect: () => void;
  busy: boolean;
}) {
  const providerNames: Record<string, string> = {
    github: "GitHub", slack: "Slack", google: "Google",
    notion: "Notion", linear: "Linear", spotify: "Spotify",
  };
  const providerName = providerNames[status.provider] || status.provider;

  if (!status.available) {
    return (
      <div className="card p-3 bg-panel2/50 text-xs">
        <div className="flex items-center gap-2 mb-1">
          <Link2 className="w-3.5 h-3.5 text-muted" />
          <span className="font-medium text-ink">OAuth not configured</span>
        </div>
        <p className="text-muted">
          Set <code className="text-ink">{status.provider.toUpperCase()}_OAUTH_CLIENT_ID</code> and{" "}
          <code className="text-ink">{status.provider.toUpperCase()}_OAUTH_CLIENT_SECRET</code> in <code className="text-ink">.env</code> to enable one-click {providerName} sign-in. Manual credentials below still work.
        </p>
      </div>
    );
  }

  if (status.connected) {
    return (
      <div className="card p-3 bg-ok/5 border-ok/30">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-ok shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-medium">Connected to {providerName}</div>
              {status.label && <div className="text-xs text-muted truncate">{status.label}</div>}
            </div>
          </div>
          <button className="btn-danger text-xs" onClick={onDisconnect} disabled={busy}>
            <Unlink className="w-3.5 h-3.5" /> Disconnect
          </button>
        </div>
      </div>
    );
  }

  return (
    <button className="btn-primary w-full" onClick={onConnect}>
      <Link2 className="w-4 h-4" /> Connect with {providerName}
    </button>
  );
}

function Field({ f, value, onChange }: { f: ConfigField; value: any; onChange: (v: any) => void }) {
  const v = value ?? f.default ?? "";
  return (
    <div>
      <label className="label">{f.label}{f.required && <span className="text-err"> *</span>}</label>
      {f.type === "textarea" ? (
        <textarea className="textarea mt-1" rows={4} value={v} placeholder={f.placeholder} onChange={e => onChange(e.target.value)} />
      ) : f.type === "select" ? (
        <select className="select mt-1" value={v} onChange={e => onChange(e.target.value)}>
          {f.options?.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : f.type === "boolean" ? (
        <label className="flex items-center gap-2 mt-1 text-sm">
          <input type="checkbox" checked={!!v} onChange={e => onChange(e.target.checked)} /> Enabled
        </label>
      ) : (
        <input className="input mt-1 font-mono" type={f.type === "password" ? "password" : "text"} value={v} placeholder={f.placeholder} onChange={e => onChange(e.target.value)} />
      )}
      {f.help && <p className="text-xs text-muted mt-1">{f.help}</p>}
    </div>
  );
}
