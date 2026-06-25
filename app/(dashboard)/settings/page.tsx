"use client";
import { useState, useEffect } from "react";
import useSWR from "swr";
import { Smartphone, ShieldCheck, Cpu, Bot, Plug, Copy, ExternalLink, CheckCircle2, AlertCircle, Trash2, Loader2, KeyRound, Plus, Download, Link2, Unlink, Archive, Database, RotateCcw, FileDown, UserX, Webhook, Power, RefreshCw, Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { cn } from "@/lib/utils";
import { fetcher, api } from "@/lib/client";

const PROV_META: Record<string, { label: string; docs: string; hint: string; kind?: "rerank" }> = {
  openrouter: { label: "OpenRouter", docs: "https://openrouter.ai/keys",          hint: "sk-or-…" },
  openai:     { label: "OpenAI",     docs: "https://platform.openai.com/api-keys",hint: "sk-… / sk-proj-…" },
  anthropic:  { label: "Anthropic",  docs: "https://console.anthropic.com/settings/keys", hint: "sk-ant-…" },
  groq:       { label: "Groq",       docs: "https://console.groq.com/keys",       hint: "gsk_…" },
  ollama:     { label: "Ollama",     docs: "https://ollama.com",                  hint: "type 'ollama' for local" },
  // RAG reranker providers — used by the Notes Search skill's optional second-stage rerank.
  cohere:     { label: "Cohere Rerank", docs: "https://dashboard.cohere.com/api-keys", hint: "co-… (rerank)", kind: "rerank" },
  voyage:     { label: "Voyage AI",     docs: "https://dash.voyageai.com/api-keys",    hint: "pa-… (rerank)", kind: "rerank" },
  jina:       { label: "Jina Reranker", docs: "https://jina.ai/reranker",              hint: "jina_… (rerank)", kind: "rerank" },
};

const TABS = [
  { id: "account",     label: "Account",       icon: ShieldCheck },
  { id: "models",      label: "Models & Keys", icon: Bot },
  { id: "connections", label: "Connections",   icon: Plug },
  { id: "webhooks",    label: "Webhooks",      icon: Webhook },
  { id: "termux",      label: "Termux MCP",    icon: Smartphone },
  { id: "shell",       label: "Shell sandbox", icon: Cpu },
  { id: "backups",     label: "Backups",       icon: Archive },
  { id: "data",        label: "My data",       icon: Database },
] as const;
type TabId = typeof TABS[number]["id"];

export default function SettingsPage() {
  const [tab, setTab] = useState<TabId>("account");
  useEffect(() => {
    const h = (window.location.hash || "").replace("#", "");
    if (TABS.find(t => t.id === h)) setTab(h as TabId);
  }, []);
  useEffect(() => { if (typeof window !== "undefined") history.replaceState(null, "", `#${tab}`); }, [tab]);

  return (
    <div>
      <PageHeader title="Settings" subtitle="Account, integrations and runtime configuration." />
      <div className="grid lg:grid-cols-[200px_1fr] gap-6">
        <nav className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible -mx-1 px-1">
          {TABS.map(t => {
            const Icon = t.icon;
            return (
              <button key={t.id} onClick={() => setTab(t.id)}
                className={cn("flex items-center gap-2 px-3 py-2 rounded-lg text-sm whitespace-nowrap transition",
                  tab === t.id ? "bg-brand-soft text-ink shadow-glow" : "text-muted hover:text-ink hover:bg-panel2")}>
                <Icon className="w-4 h-4" /> {t.label}
              </button>
            );
          })}
        </nav>
        <div className="min-w-0">
          {tab === "account"     && <AccountPanel />}
          {tab === "models"      && <ModelsPanel />}
          {tab === "connections" && <ConnectionsPanel />}
          {tab === "webhooks"    && <WebhooksPanel />}
          {tab === "termux"      && <TermuxPanel />}
          {tab === "shell"       && <ShellPanel />}
          {tab === "backups"     && <BackupsPanel />}
          {tab === "data"        && <DataPanel />}
        </div>
      </div>
    </div>
  );
}

function AccountPanel() {
  const { data, mutate } = useSWR<{ user: { id: string; email: string; name: string; emailVerifiedAt: string | null } | null }>("/api/auth/me", fetcher);
  const u = data?.user;
  const [sending, setSending] = useState(false);

  async function sendVerify() {
    setSending(true);
    try {
      const j = await api<{ sent: boolean; smtp: boolean }>("/api/auth/verify/start", { method: "POST" });
      if (j.sent) toast.success("Verification email sent");
      else toast.message("SMTP not configured — verification link printed to the server console.");
    } catch (e: any) { toast.error(e.message); }
    finally { setSending(false); mutate(); }
  }

  if (!u) return <div className="skeleton h-32" />;
  return (
    <div className="card p-5 space-y-3 max-w-lg">
      <div className="flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-brand" /><h2 className="font-medium">Account</h2></div>
      <div><div className="label">Name</div><div className="mt-1">{u.name}</div></div>
      <div>
        <div className="label">Email</div>
        <div className="mt-1 flex items-center gap-2 flex-wrap">
          <span>{u.email}</span>
          {u.emailVerifiedAt
            ? <span className="chip-ok"><CheckCircle2 className="w-3 h-3" /> verified</span>
            : <span className="chip-warn"><AlertCircle className="w-3 h-3" /> unverified</span>}
        </div>
        {!u.emailVerifiedAt && (
          <button className="btn mt-2" onClick={sendVerify} disabled={sending}>
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Send verification email
          </button>
        )}
      </div>
      <div><div className="label">User ID</div><div className="mt-1 font-mono text-xs text-muted break-all">{u.id}</div></div>
      <div className="text-xs text-muted pt-2">Data lives in your configured Postgres or SQLite database. API keys and connector secrets are AES-256-GCM encrypted using a key derived from <code className="text-ink">AUTH_SECRET</code>.</div>
    </div>
  );
}

function ModelsPanel() {
  const { data: keysData, mutate: mutateKeys } = useSWR<{ keys: { id: string; provider: string; label: string; keyMasked: string }[] }>("/api/keys", fetcher);
  const { data: provData } = useSWR<{ providers: any[] }>("/api/models", fetcher);
  const [keyInput, setKeyInput] = useState("");
  const [label, setLabel] = useState("");
  const [detected, setDetected] = useState<string | null>(null);
  const [override, setOverride] = useState("");
  const [saving, setSaving] = useState(false);
  const [activeProv, setActiveProv] = useState<string>("openrouter");
  const { data: modelsData, isLoading: loadingModels } = useSWR<{ models: string[]; stale?: boolean }>(`/api/models?provider=${activeProv}`, fetcher);

  useEffect(() => {
    const t = setTimeout(async () => {
      if (!keyInput.trim()) { setDetected(null); return; }
      try {
        const j = await api<{ provider: string | null }>("/api/models/detect", { method: "POST", body: { key: keyInput } });
        setDetected(j.provider);
      } catch { setDetected(null); }
    }, 200);
    return () => clearTimeout(t);
  }, [keyInput]);

  async function addKey(e: React.FormEvent) {
    e.preventDefault(); if (saving) return; setSaving(true);
    try {
      const j = await api<{ key: { provider: string } }>("/api/keys", { method: "POST", body: { key: keyInput, label, providerOverride: override || undefined } });
      toast.success(`${PROV_META[j.key.provider].label} key saved → models auto-loading`);
      setKeyInput(""); setLabel(""); setOverride(""); setDetected(null); mutateKeys(); setActiveProv(j.key.provider);
    } catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  }
  async function removeKey(id: string) {
    if (!confirm("Remove this key?")) return;
    mutateKeys({ keys: (keysData?.keys || []).filter(k => k.id !== id) }, false);
    try { await api(`/api/keys/${id}`, { method: "DELETE" }); mutateKeys(); }
    catch (e: any) { toast.error(e.message); mutateKeys(); }
  }

  return (
    <div className="space-y-4">
      <div className="grid lg:grid-cols-2 gap-4">
        <form onSubmit={addKey} className="card p-5 space-y-3">
          <div className="flex items-center gap-2"><KeyRound className="w-4 h-4 text-brand" /><h2 className="font-medium">Add an API key</h2></div>
          <div>
            <label className="label">API key</label>
            <input className="input mt-1 font-mono" placeholder="sk-or-v1-… · sk-ant-… · gsk_… · jina_… · pa-…"
              value={keyInput} onChange={e => setKeyInput(e.target.value)} type="password" autoFocus maxLength={2000} />
            <div className="mt-1.5 text-xs">
              {keyInput && detected && <span className="chip-ok"><CheckCircle2 className="w-3 h-3" /> Detected: {PROV_META[detected].label}</span>}
              {keyInput && !detected && <span className="chip-warn">No provider matched — pick below</span>}
              {!keyInput && <span className="text-muted">Tip: keys are encrypted at rest.</span>}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div><label className="label">Label</label><input className="input mt-1" placeholder="Personal" value={label} onChange={e => setLabel(e.target.value)} maxLength={100} /></div>
            <div><label className="label">Provider override</label>
              <select className="select mt-1" value={override} onChange={e => setOverride(e.target.value)}>
                <option value="">(auto)</option>
                {Object.entries(PROV_META).map(([id, m]) => <option key={id} value={id}>{m.label}</option>)}
              </select>
            </div>
          </div>
          <button className="btn-primary w-full" disabled={saving || !keyInput}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Save key
          </button>
          <div className="text-xs text-muted">
            Get a key:{" "}
            {Object.entries(PROV_META).map(([id, m], i) => (
              <span key={id}>{i > 0 && " · "}<a className="text-brand hover:underline" href={m.docs} target="_blank" rel="noreferrer">{m.label} <ExternalLink className="inline w-3 h-3" /></a></span>
            ))}
          </div>
        </form>
        <div className="card p-5">
          <h2 className="font-medium mb-3">Your keys</h2>
          {!keysData ? <div className="space-y-2">{[...Array(2)].map((_, i) => <div key={i} className="skeleton h-12" />)}</div>
            : keysData.keys.length === 0 ? <p className="text-sm text-muted">No keys yet. Add one above to enable real model calls.</p>
            : <ul className="divide-y divide-border">
                {keysData.keys.map(k => (
                  <li key={k.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2"><span className="chip-brand">{PROV_META[k.provider]?.label || k.provider}</span><span className="text-sm truncate">{k.label}</span></div>
                      <div className="text-xs text-muted font-mono mt-0.5 break-all">{k.keyMasked}</div>
                    </div>
                    <button className="btn-danger" onClick={() => removeKey(k.id)} aria-label="Delete key"><Trash2 className="w-4 h-4" /></button>
                  </li>
                ))}
              </ul>}
        </div>
      </div>

      <div className="card p-5">
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <div className="flex items-center gap-2"><Bot className="w-4 h-4 text-brand" /><h2 className="font-medium">Available models</h2></div>
          <div className="flex gap-1 p-1 bg-panel2 border border-border rounded-lg flex-wrap">
            {provData?.providers?.map((p: any) => (
              <button key={p.id} onClick={() => setActiveProv(p.id)}
                className={cn("px-2.5 py-1 rounded-md text-xs flex items-center gap-1", activeProv === p.id ? "bg-brand text-brand-fg" : "text-muted hover:text-ink")}>
                {p.label} {p.hasKey && <CheckCircle2 className="w-3 h-3" />}
              </button>
            ))}
          </div>
        </div>
        {loadingModels ? <div className="grid grid-cols-2 md:grid-cols-3 gap-2">{[...Array(6)].map((_, i) => <div key={i} className="skeleton h-9" />)}</div>
          : <>
              {modelsData?.stale && <p className="text-xs text-warn mb-2">⚠ No key for this provider — showing fallback list.</p>}
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2 max-h-80 overflow-y-auto">
                {(modelsData?.models || []).map(m => (
                  <div key={m} className="px-3 py-2 rounded-lg bg-panel2 border border-border text-xs font-mono truncate hover:border-brand/40">{m}</div>
                ))}
              </div>
            </>}
      </div>
    </div>
  );
}

function ConnectionsPanel() {
  const { data } = useSWR<{ items: any[] }>("/api/store", fetcher);
  const { data: oauthData, mutate: mutateOauth } = useSWR<{ accounts: any[]; available: any[] }>("/api/oauth", fetcher);
  const installed = (data?.items || []).filter(i => i.installed);

  async function disconnect(slug: string) {
    if (!confirm(`Disconnect ${slug}? Connectors using this account will lose access.`)) return;
    try { await api(`/api/oauth/${slug}`, { method: "DELETE" }); mutateOauth(); toast.success("Disconnected"); }
    catch (e: any) { toast.error(e.message); }
  }

  return (
    <div className="space-y-3">
      <div className="card p-5">
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <div className="flex items-center gap-2"><Link2 className="w-4 h-4 text-brand" /><h2 className="font-medium">OAuth accounts</h2></div>
        </div>
        {!oauthData ? <div className="skeleton h-16" />
         : oauthData.accounts.length === 0 ? (
          <p className="text-sm text-muted">
            No OAuth connections yet. {oauthData.available.length > 0
              ? <>Available providers on this server: <strong>{oauthData.available.map((a: any) => a.slug).join(", ")}</strong>. Open the App Store and click <em>Connect with X</em> on any matching connector.</>
              : <>No OAuth providers are configured. Set <code>*_OAUTH_CLIENT_ID</code> + <code>*_OAUTH_CLIENT_SECRET</code> in <code>.env</code>. See <code>docs/OAUTH.md</code>.</>}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {oauthData.accounts.map((a: any) => (
              <li key={a.slug} className="py-3 flex items-center gap-3 flex-wrap">
                <span className="chip-brand capitalize">{a.slug}</span>
                <div className="flex-1 min-w-0">
                  <div className="text-sm truncate">{a.label || "(no label)"}</div>
                  <div className="text-xs text-muted truncate">scope: {a.scope || "(none)"}</div>
                </div>
                {a.expiresAt && (
                  <span className="chip text-[10px]">expires {new Date(a.expiresAt).toLocaleString()}</span>
                )}
                <button className="btn-danger" onClick={() => disconnect(a.slug)} aria-label="Disconnect">
                  <Unlink className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card p-5">
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <div className="flex items-center gap-2"><Plug className="w-4 h-4 text-brand" /><h2 className="font-medium">Installed apps</h2></div>
          <Link href="/store" className="btn-primary"><Download className="w-4 h-4" /> Browse App Store</Link>
        </div>
        {!data ? <div className="skeleton h-24" /> :
         installed.length === 0 ? <p className="text-sm text-muted">No apps installed yet. Open the App Store to add connectors, skills and tools.</p>
        : <ul className="divide-y divide-border">
            {installed.map(i => (
              <li key={i.slug} className="py-3 flex items-center gap-3 flex-wrap">
                <div className="w-9 h-9 rounded-lg grid place-items-center text-lg shrink-0" style={{ background: i.color + "33", border: `1px solid ${i.color}55` }}>{i.icon}</div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2"><span className="font-medium truncate">{i.name}</span><span className="chip capitalize">{i.kind}</span></div>
                  <div className="text-xs text-muted truncate">{i.tagline}</div>
                </div>
                <span className={i.configured ? "chip-ok" : "chip-warn"}>
                  {i.configured ? <><CheckCircle2 className="w-3 h-3" /> ready</> : <><AlertCircle className="w-3 h-3" /> needs config</>}
                </span>
                <Link className="btn" href={`/store`}>Manage</Link>
              </li>
            ))}
          </ul>}
      </div>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button className="btn-ghost p-1.5" onClick={() => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }} aria-label="Copy">
      {copied ? <CheckCircle2 className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
}

function Code({ children }: { children: string }) {
  return (
    <div className="relative group">
      <pre className="bg-panel2 border border-border rounded-lg p-3 text-xs font-mono overflow-x-auto pr-10">{children}</pre>
      <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100"><CopyButton text={children} /></div>
    </div>
  );
}

function TermuxPanel() {
  const [step, setStep] = useState(1);
  async function launch() {
    try {
      const j = await api<{ mode: string; url?: string; ok: boolean; message?: string }>("/api/termux/launch", { method: "POST" });
      if (j.mode === "intent" && j.url) { window.location.href = j.url; return; }
      if (j.ok) toast.success("Termux launched on connected device via ADB");
      else toast.error(j.message || "Could not launch — see steps below.");
    } catch (e: any) { toast.error(e.message); }
  }
  const bridgeScript = `const http = require("http");
const { spawn } = require("child_process");
const TOKEN = process.env.MCP_TOKEN || "change-me";
const PORT  = Number(process.env.PORT) || 8080;
http.createServer((req, res) => {
  if (req.method !== "POST") return res.writeHead(405).end();
  if (req.headers.authorization !== \`Bearer \${TOKEN}\`) return res.writeHead(401).end();
  let body = ""; req.on("data", c => body += c);
  req.on("end", async () => {
    const { id, method, params } = JSON.parse(body);
    if (method === "tools/call" && params?.name === "shell.exec") {
      const child = spawn("/data/data/com.termux/files/usr/bin/sh", ["-c", params.arguments?.command || ""]);
      let out = "", err = "";
      child.stdout.on("data", d => out += d);
      child.stderr.on("data", d => err += d);
      child.on("close", code => res.end(JSON.stringify({ jsonrpc:"2.0", id, result:{ stdout: out, stderr: err, exitCode: code }})));
      return;
    }
    if (method === "tools/list") return res.end(JSON.stringify({ jsonrpc:"2.0", id, result:{ tools:[{ name:"shell.exec" }]}}));
    res.end(JSON.stringify({ jsonrpc:"2.0", id, error:{ code:-32601, message:"method not found" }}));
  });
}).listen(PORT, () => console.log("MCP bridge on :" + PORT));`;

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex items-center gap-2 mb-3"><Smartphone className="w-4 h-4 text-brand" /><h2 className="font-medium">Termux MCP bridge</h2></div>
        <p className="text-sm text-muted">Run a tiny MCP server inside Termux on your Android phone, and NationAgent will be able to execute commands on the device — and even launch the Termux app for you.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn-primary" onClick={launch}>📱 Launch Termux on device</button>
          <a className="btn" href="https://f-droid.org/packages/com.termux/" target="_blank" rel="noreferrer">Install Termux (F-Droid) <ExternalLink className="w-3 h-3" /></a>
          <Link href="/store" className="btn">Configure Termux app →</Link>
        </div>
        <p className="text-xs text-muted mt-3">On a phone browser the button opens Termux directly via Android intent. On desktop it falls back to ADB if <code className="text-ink">ADB_HOST</code> is set.</p>
      </div>

      <div className="card p-5">
        <h3 className="font-medium mb-3">Setup guide</h3>
        <div className="flex gap-1 mb-4 flex-wrap">
          {[1, 2, 3, 4].map(n => (
            <button key={n} onClick={() => setStep(n)} className={cn("px-3 py-1.5 text-xs rounded-md", step === n ? "bg-brand text-brand-fg" : "bg-panel2 text-muted hover:text-ink")}>
              Step {n}
            </button>
          ))}
        </div>

        {step === 1 && <div className="space-y-3">
          <h4 className="text-sm font-medium">1 · Install Termux on your phone</h4>
          <p className="text-sm text-muted">Get Termux from <a href="https://f-droid.org/packages/com.termux/" className="text-brand hover:underline" target="_blank" rel="noreferrer">F-Droid</a> (Play Store version is outdated).</p>
          <p className="text-sm text-muted">Inside Termux:</p>
          <Code>{`pkg update && pkg install nodejs git openssh
termux-setup-storage`}</Code>
        </div>}

        {step === 2 && <div className="space-y-3">
          <h4 className="text-sm font-medium">2 · Drop in the MCP bridge</h4>
          <p className="text-sm text-muted">Save this as <code className="text-ink">~/mcp/server.js</code> on the phone:</p>
          <Code>{bridgeScript}</Code>
          <p className="text-sm text-muted">Then run it:</p>
          <Code>{`mkdir -p ~/mcp && nano ~/mcp/server.js  # paste the script
MCP_TOKEN=supersecret PORT=8080 node ~/mcp/server.js`}</Code>
        </div>}

        {step === 3 && <div className="space-y-3">
          <h4 className="text-sm font-medium">3 · Expose the bridge</h4>
          <div><div className="label mb-1">Same Wi-Fi as your computer</div>
            <p className="text-xs text-muted mb-2">Find your phone&apos;s IP with <code className="text-ink">ifconfig</code> in Termux. Use <code className="text-ink">http://&lt;phone-ip&gt;:8080</code>.</p></div>
          <div><div className="label mb-1">SSH reverse tunnel (most reliable)</div>
            <Code>{`# From Termux:
ssh -R 8080:localhost:8080 user@your-computer-ip`}</Code></div>
          <div><div className="label mb-1">Cloudflare Tunnel</div>
            <Code>{`pkg install cloudflared
cloudflared tunnel --url http://localhost:8080`}</Code></div>
        </div>}

        {step === 4 && <div className="space-y-3">
          <h4 className="text-sm font-medium">4 · Connect NationAgent</h4>
          <p className="text-sm text-muted">Open the App Store → install <strong>Termux MCP</strong> → paste the URL + token you set above. Then test:</p>
          <Code>{`# App Store → Termux MCP → Run tab:
action: exec
command: termux-battery-status`}</Code>
          <div className="card p-3 bg-panel2/50">
            <div className="label mb-2">Auto-launch Termux from desktop (optional)</div>
            <p className="text-xs text-muted mb-2">Set in <code className="text-ink">.env</code>:</p>
            <Code>{`ADB_HOST="192.168.1.42:5555"  # your phone over wireless ADB`}</Code>
            <p className="text-xs text-muted mt-2">Now the &quot;Launch Termux on device&quot; button will run <code className="text-ink">adb shell am start -n com.termux/.app.TermuxActivity</code>.</p>
          </div>
        </div>}
      </div>
    </div>
  );
}

function ShellPanel() {
  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex items-center gap-2 mb-3"><Cpu className="w-4 h-4 text-brand" /><h2 className="font-medium">Local shell sandbox</h2></div>
        <p className="text-sm text-muted">By default, only an allow-list of safe commands can run locally and every process is killed after 15s. To disable the sandbox (only on trusted hosts), set:</p>
        <Code>{`SHELL_ALLOW_UNRESTRICTED=true
SHELL_TIMEOUT_MS=30000`}</Code>
        <p className="text-xs text-muted mt-3">Allow-list: <code className="text-ink">ls, pwd, echo, cat, head, tail, wc, grep, find, uname, uptime, df, free, date, whoami, id, ps, node, npm, python, python3, git, which, env, hostname</code></p>
      </div>
    </div>
  );
}

// ─────────────────────────────── Backups ───────────────────────────────

interface BackupItem { id: string; bytes: number; sha256: string; createdAt: string; kind: "daily" | "weekly" | "manual"; }
interface BackupsResp { supported: boolean; dir: string | null; backups: BackupItem[]; }

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function BackupsPanel() {
  const { data, mutate, isLoading } = useSWR<BackupsResp>("/api/backups", fetcher, { refreshInterval: 10_000 });
  const [busy, setBusy] = useState(false);

  async function createNow() {
    setBusy(true);
    try {
      await api("/api/backups", { method: "POST" });
      toast.success("Backup created");
      mutate();
    } catch (e: any) { toast.error(e.message); }
    finally { setBusy(false); }
  }
  async function remove(id: string) {
    if (!confirm(`Delete backup ${id}? This cannot be undone.`)) return;
    try { await api(`/api/backups/${id}`, { method: "DELETE" }); toast.success("Deleted"); mutate(); }
    catch (e: any) { toast.error(e.message); }
  }
  async function restore(id: string) {
    const word = window.prompt(`Restoring will OVERWRITE the live database with "${id}".\nA safety snapshot will be taken first.\nType RESTORE to confirm:`);
    if (word !== "RESTORE") return;
    setBusy(true);
    try {
      const j = await api<{ safetyBackup: string }>(`/api/backups/${id}/restore`, { method: "POST", body: { confirm: "RESTORE" } });
      toast.success(`Restored. Safety snapshot: ${j.safetyBackup}. Restart the server to drop stale connections.`);
      mutate();
    } catch (e: any) { toast.error(e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
          <div className="flex items-center gap-2"><Archive className="w-4 h-4 text-brand" /><h2 className="font-medium">Backups</h2></div>
          <button className="btn-primary" onClick={createNow} disabled={busy || !data?.supported}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Take backup now
          </button>
        </div>

        {data && !data.supported && (
          <div className="card p-3 bg-warn/5 border-warn/30 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-warn shrink-0 mt-0.5" />
            <span>This deployment uses a non-SQLite database. Use your provider&apos;s snapshot mechanism (e.g. <code className="text-ink">pg_dump</code>, RDS automated backups). NationAgent&apos;s in-app backup engine is SQLite-only.</span>
          </div>
        )}

        {data?.supported && data.dir && (
          <div className="text-xs text-muted mb-3">Backup directory: <code className="text-ink">{data.dir}</code></div>
        )}

        {isLoading ? (
          <div className="space-y-2">{[...Array(3)].map((_, i) => <div key={i} className="skeleton h-12" />)}</div>
        ) : data?.backups.length === 0 ? (
          <p className="text-sm text-muted">No backups yet. Daily backups run automatically (configurable via <code className="text-ink">BACKUP_CRON</code>).</p>
        ) : (
          <ul className="divide-y divide-border">
            {data?.backups.map((b) => (
              <li key={b.id} className="py-2.5 flex items-center justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs truncate">{b.id}</span>
                    <span className={cn("chip", b.kind === "manual" ? "chip-brand" : b.kind === "weekly" ? "chip-ok" : "")}>{b.kind}</span>
                    <span className="chip">{formatBytes(b.bytes)}</span>
                  </div>
                  <div className="text-[10px] text-muted mt-0.5 font-mono break-all">{b.sha256.slice(0, 16)}…</div>
                </div>
                <div className="flex gap-1">
                  <a className="btn" href={`/api/backups/${b.id}`} download aria-label="Download backup"><Download className="w-4 h-4" /></a>
                  <button className="btn" onClick={() => restore(b.id)} title="Restore from this backup" aria-label="Restore"><RotateCcw className="w-4 h-4" /></button>
                  <button className="btn-danger" onClick={() => remove(b.id)} aria-label="Delete backup"><Trash2 className="w-4 h-4" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card p-5">
        <h3 className="font-medium mb-2 text-sm">Retention</h3>
        <p className="text-xs text-muted">
          Daily backups are kept for <code className="text-ink">BACKUP_DAILY_KEEP</code> days.
          Weekly backups (Sunday) are kept for <code className="text-ink">BACKUP_WEEKLY_KEEP</code> weeks.
          Manual backups are <strong>never</strong> auto-deleted.
        </p>
      </div>
    </div>
  );
}

// ─────────────────────────────── My data ───────────────────────────────

interface RagStatus {
  totalNotes: number;
  indexedNotes: number;
  totalChunks: number;
  provider: string | null;
  ready: boolean;
  pgvector: {
    available: boolean;
    backend: "hnsw-cosine" | "json-cosine-in-process";
    withVector: number;
    withoutVector: number;
  };
}

function DataPanel() {
  const { data: me } = useSWR<{ user: { email: string; name: string; id: string } | null }>("/api/auth/me", fetcher);
  const { data: rag, mutate: mutateRag } = useSWR<RagStatus>("/api/notes/reindex", fetcher, { refreshInterval: 5_000 });
  const [deleting, setDeleting] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const router = useRouter();

  async function reindexAll() {
    if (reindexing) return;
    setReindexing(true);
    try {
      const r = await api<{ ok: boolean; enqueued: number; error?: string }>("/api/notes/reindex", { method: "POST" });
      if (r.ok) toast.success(`Reindex enqueued for ${r.enqueued} notes`);
      else toast.error(r.error || "Reindex failed");
      mutateRag();
    } catch (e: any) { toast.error(e.message); }
    finally { setReindexing(false); }
  }

  async function backfillVectors() {
    if (backfilling) return;
    setBackfilling(true);
    try {
      const r = await api<{ ok: boolean; updated: number; before: any; after: any; message?: string }>(
        "/api/notes/reindex-vector", { method: "POST" }
      );
      if (r.ok) toast.success(`Backfilled ${r.updated} embeddings into pgvector`);
      else toast.error(r.message || "Backfill failed");
      mutateRag();
    } catch (e: any) { toast.error(e.message); }
    finally { setBackfilling(false); }
  }

  async function deleteAccount() {
    const email = me?.user?.email || "";
    const typed = window.prompt(
      `THIS PERMANENTLY DELETES YOUR ACCOUNT AND EVERYTHING IN IT.\n\n` +
      `All notes, chats, automations, API keys, OAuth connections, embeddings, shell history,\n` +
      `and job runs will be removed. This cannot be undone.\n\n` +
      `To confirm, type your email (${email}) below:`
    );
    if (!typed) return;
    if (typed.trim().toLowerCase() !== email.toLowerCase()) {
      toast.error("Email did not match — account NOT deleted.");
      return;
    }
    setDeleting(true);
    try {
      await api("/api/me/delete", { method: "POST", body: { confirm: "DELETE", email } });
      toast.success("Account deleted");
      router.push("/login");
      router.refresh();
    } catch (e: any) { toast.error(e.message); setDeleting(false); }
  }

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex items-center gap-2 mb-3"><FileDown className="w-4 h-4 text-brand" /><h2 className="font-medium">Export your data</h2></div>
        <p className="text-sm text-muted mb-3">
          Download a JSON file containing all your tasks, notes, chats, automations, shell history, job runs,
          and connector installs. Encrypted material (API keys, OAuth tokens, connector secrets) is masked or omitted.
        </p>
        <a href="/api/me/export" download className="btn-primary inline-flex"><Download className="w-4 h-4" /> Download full export (JSON)</a>
      </div>

      <div className="card p-5">
        <div className="flex items-center gap-2 mb-3"><Database className="w-4 h-4 text-brand" /><h2 className="font-medium">Embeddings & semantic search (RAG)</h2></div>
        {rag ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4 text-sm">
              <div className="rounded-md border border-fg/10 p-3"><div className="text-muted text-xs">Notes</div><div className="text-lg">{rag.indexedNotes} / {rag.totalNotes}</div><div className="text-muted text-xs">indexed</div></div>
              <div className="rounded-md border border-fg/10 p-3"><div className="text-muted text-xs">Chunks</div><div className="text-lg">{rag.totalChunks}</div><div className="text-muted text-xs">total</div></div>
              <div className="rounded-md border border-fg/10 p-3"><div className="text-muted text-xs">Provider</div><div className="text-sm font-mono truncate" title={rag.provider || ""}>{rag.provider || "—"}</div><div className="text-muted text-xs">{rag.ready ? "ready" : "no key"}</div></div>
              <div className="rounded-md border border-fg/10 p-3"><div className="text-muted text-xs">Backend</div><div className="text-sm">{rag.pgvector.backend === "hnsw-cosine" ? <span className="text-brand">pgvector&nbsp;HNSW</span> : "JS cosine"}</div><div className="text-muted text-xs">{rag.pgvector.available ? `${rag.pgvector.withVector} w/ vec` : "Postgres not detected"}</div></div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="btn" onClick={reindexAll} disabled={reindexing || !rag.ready}>
                {reindexing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Reindex all notes
              </button>
              {rag.pgvector.available && rag.pgvector.withoutVector > 0 && (
                <button className="btn" onClick={backfillVectors} disabled={backfilling}>
                  {backfilling ? <Loader2 className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />} Backfill {rag.pgvector.withoutVector} into pgvector
                </button>
              )}
            </div>
            <p className="text-xs text-muted mt-3">
              When this server runs on Postgres with the <code className="text-brand">vector</code> extension, semantic search uses an HNSW index (O(log&nbsp;n)). On SQLite it falls back to in-process cosine over all chunks (still correct, just O(n)).
              {!rag.pgvector.available && " To enable pgvector, point DATABASE_URL at postgres://… and run npm run db:migrate."}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted">Loading embedding status…</p>
        )}
      </div>

      <div className="card p-5 border-err/40">
        <div className="flex items-center gap-2 mb-3"><UserX className="w-4 h-4 text-err" /><h2 className="font-medium text-err">Delete account</h2></div>
        <p className="text-sm text-muted mb-3">
          Permanently delete your account and every row you own. Cascades through all related tables.
          This action is <strong className="text-ink">irreversible</strong>.
        </p>
        <button className="btn-danger" onClick={deleteAccount} disabled={deleting}>
          {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserX className="w-4 h-4" />} Delete my account
        </button>
        <p className="text-xs text-muted mt-3">Tip: <a href="/api/me/export" download className="text-brand hover:underline">Export your data</a> first if you might want it later.</p>
      </div>
    </div>
  );
}

// ─────────────────────────────── Webhooks ───────────────────────────────

interface WebhookEndpoint {
  id: string; name: string; enabled: boolean; hitCount: number;
  lastSeenAt: string | null; createdAt: string;
}
interface WebhookDelivery {
  id: string; endpointId: string | null; status: string; ip: string;
  matchedAutomations: number; jobRunIds: string[]; error: string; payload: string; createdAt: string;
}

function WebhooksPanel() {
  const { data, mutate, isLoading } = useSWR<{ endpoints: WebhookEndpoint[] }>("/api/webhook-endpoints", fetcher, { refreshInterval: 10_000 });
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [revealed, setRevealed] = useState<{ id: string; secret: string } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault(); if (creating || !name.trim()) return; setCreating(true);
    try {
      const r = await api<{ id: string; secret: string }>("/api/webhook-endpoints", { method: "POST", body: { name } });
      setRevealed(r);
      setName("");
      mutate();
      toast.success("Webhook created — copy the secret now, it will not be shown again");
    } catch (e: any) { toast.error(e.message); }
    finally { setCreating(false); }
  }

  async function toggle(ep: WebhookEndpoint) {
    mutate({ endpoints: (data?.endpoints || []).map(e => e.id === ep.id ? { ...e, enabled: !ep.enabled } : e) }, false);
    try { await api(`/api/webhook-endpoints/${ep.id}`, { method: "PATCH", body: { enabled: !ep.enabled } }); mutate(); }
    catch (e: any) { toast.error(e.message); mutate(); }
  }

  async function rotate(ep: WebhookEndpoint) {
    if (!confirm(`Rotate ${ep.name}'s secret? Anything using the old secret will start getting 401s.`)) return;
    try {
      const r = await api<{ secret: string }>(`/api/webhook-endpoints/${ep.id}`, { method: "POST" });
      setRevealed({ id: ep.id, secret: r.secret });
      toast.success("Secret rotated — copy the new value now");
    } catch (e: any) { toast.error(e.message); }
  }

  async function remove(ep: WebhookEndpoint) {
    if (!confirm(`Delete ${ep.name}? Automations bound to it will keep their trigger but never fire again until re-bound.`)) return;
    mutate({ endpoints: (data?.endpoints || []).filter(e => e.id !== ep.id) }, false);
    try { await api(`/api/webhook-endpoints/${ep.id}`, { method: "DELETE" }); mutate(); toast.success("Deleted"); }
    catch (e: any) { toast.error(e.message); mutate(); }
  }

  const base = typeof window !== "undefined" ? window.location.origin : "";

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex items-center gap-2 mb-3"><Webhook className="w-4 h-4 text-brand" /><h2 className="font-medium">Inbound webhooks</h2></div>
        <p className="text-sm text-muted mb-4">
          Create a signed endpoint, then bind an automation to it (trigger = <code className="text-ink">webhook:&lt;id&gt;</code>) and that automation runs every time the URL is POSTed with a valid <code className="text-ink">X-NationAgent-Signature</code>. Use it for GitHub events, Stripe webhooks, IFTTT, monitoring alerts, anything that can hit a URL.
        </p>
        <form onSubmit={create} className="flex gap-2 mb-4 flex-wrap">
          <input className="input flex-1 min-w-[200px]" placeholder="Endpoint name (e.g. GitHub: my-repo)" value={name} onChange={e => setName(e.target.value)} maxLength={120} />
          <button className="btn-primary" disabled={creating || !name.trim()}>
            {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Create webhook
          </button>
        </form>

        {revealed && (
          <div className="card p-3 mb-4 bg-ok/5 border-ok/30 animate-fade-in">
            <div className="text-xs text-muted mb-2">⚠ Save these now — the secret will not be shown again.</div>
            <div className="text-xs mb-1"><span className="label">URL</span></div>
            <CopyableLine text={`${base}/api/webhooks/${revealed.id}`} />
            <div className="text-xs mt-2 mb-1"><span className="label">Secret</span></div>
            <CopyableLine text={revealed.secret} mono />
            <button className="btn-ghost text-xs mt-2" onClick={() => setRevealed(null)}>Dismiss</button>
          </div>
        )}

        {isLoading ? <div className="skeleton h-24" />
         : (data?.endpoints || []).length === 0 ? <p className="text-sm text-muted">No webhooks yet.</p>
        : <ul className="divide-y divide-border">
            {(data?.endpoints || []).map(ep => (
              <li key={ep.id} className="py-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium truncate">{ep.name}</span>
                      <span className={ep.enabled ? "chip-ok" : "chip"}>{ep.enabled ? "active" : "paused"}</span>
                      <span className="chip">{ep.hitCount} hit{ep.hitCount === 1 ? "" : "s"}</span>
                      {ep.lastSeenAt && <span className="chip text-[10px]">last: {new Date(ep.lastSeenAt).toLocaleString()}</span>}
                    </div>
                    <div className="text-xs text-muted mt-1 font-mono break-all">{base}/api/webhooks/{ep.id}</div>
                    <div className="text-[10px] text-muted mt-1">trigger value for automations: <code className="text-ink">webhook:{ep.id}</code></div>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <button className="btn-ghost p-1.5" onClick={() => setExpanded(expanded === ep.id ? null : ep.id)} aria-label="Deliveries">{expanded === ep.id ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
                    <button className="btn-ghost p-1.5" onClick={() => toggle(ep)} aria-label="Toggle" title={ep.enabled ? "Pause" : "Enable"}><Power className={cn("w-4 h-4", ep.enabled ? "text-ok" : "text-muted")} /></button>
                    <button className="btn-ghost p-1.5" onClick={() => rotate(ep)} aria-label="Rotate secret" title="Rotate secret"><RefreshCw className="w-4 h-4" /></button>
                    <button className="btn-danger p-1.5" onClick={() => remove(ep)} aria-label="Delete"><Trash2 className="w-4 h-4" /></button>
                  </div>
                </div>
                {expanded === ep.id && <DeliveriesList endpointId={ep.id} />}
              </li>
            ))}
          </ul>}
      </div>

      <div className="card p-5 text-xs text-muted">
        <h3 className="font-medium text-ink text-sm mb-2">Quick signing example (curl)</h3>
        <pre className="bg-panel2 border border-border rounded p-3 font-mono text-[11px] overflow-x-auto">{`BODY='{"hello":"world"}'
TS=$(date +%s)
SIG=$(printf "%s.%s" "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/.*= //')
curl -X POST ${base || "https://your.host"}/api/webhooks/<id> \\
  -H "Content-Type: application/json" \\
  -H "X-NationAgent-Timestamp: $TS" \\
  -H "X-NationAgent-Signature: sha256=$SIG" \\
  -d "$BODY"`}</pre>
        <p className="mt-2">Inside automation payloads, reference incoming data with <code className="text-ink">{`{{event.field.subfield}}`}</code> — for example a chat automation payload of <code className="text-ink">{`{"prompt":"New star on {{event.repository.full_name}}"}`}</code>.</p>
      </div>
    </div>
  );
}

function CopyableLine({ text, mono = false }: { text: string; mono?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 bg-bg/50 border border-border rounded px-2 py-1.5">
      <code className={cn("text-xs break-all flex-1 min-w-0", mono && "font-mono")}>{text}</code>
      <button className="btn-ghost p-1" aria-label="Copy"
        onClick={() => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
        {copied ? <CheckCircle2 className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
}

function DeliveriesList({ endpointId }: { endpointId: string }) {
  const { data } = useSWR<{ deliveries: WebhookDelivery[] }>(`/api/webhook-endpoints/${endpointId}/deliveries?limit=20`, fetcher, { refreshInterval: 5_000 });
  if (!data) return <div className="skeleton h-16 mt-3" />;
  if (data.deliveries.length === 0) return <p className="text-xs text-muted mt-3">No deliveries yet — send a test POST to see it here.</p>;
  return (
    <ul className="divide-y divide-border mt-3 border border-border rounded-lg bg-panel2/30">
      {data.deliveries.map(d => (
        <li key={d.id} className="p-2.5 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={cn(
              "chip",
              d.status === "ok" && "chip-ok",
              d.status === "no_match" && "chip-warn",
              ["unauthorized","bad_signature","missing_signature","stale_timestamp","disabled","error"].includes(d.status) && "chip-err"
            )}>{d.status}</span>
            {d.matchedAutomations > 0 && <span className="chip">{d.matchedAutomations} automation{d.matchedAutomations === 1 ? "" : "s"}</span>}
            <span className="text-muted">from {d.ip || "?"}</span>
            <span className="text-muted ml-auto">{new Date(d.createdAt).toLocaleString()}</span>
          </div>
          {d.error && <div className="text-err mt-1 break-words">{d.error}</div>}
          {d.payload && <pre className="text-[10px] font-mono text-muted mt-1 whitespace-pre-wrap break-words max-h-24 overflow-auto">{d.payload}</pre>}
        </li>
      ))}
    </ul>
  );
}
