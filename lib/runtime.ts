// Runtime for invoking installed connectors / skills / tools.
import { db } from "./db";
import { decrypt } from "./crypto";
import { getEntry } from "./catalog";
import { runLocal, runTermux } from "./shell";
import { chatComplete, ProviderId } from "./providers";
import { logger } from "./logger";
import { env } from "./env";
import fs from "fs/promises";
import path from "path";
import nodemailer from "nodemailer";
import { getAccessToken } from "./oauth";
import { searchNotes, indexNote } from "./embeddings";
import { metrics } from "./metrics";
import { isMarketSlug, getMarketApp, getMarketAppSecrets, executeManifestAction } from "./marketplace";

/** Resolve the OAuth provider slug for a connector slug (via catalog.oauthProvider). */
async function oauthFor(userId: string, connectorSlug: string) {
  const entry = getEntry(connectorSlug);
  const providerSlug = entry?.oauthProvider;
  if (!providerSlug) return null;
  return await getAccessToken(userId, providerSlug);
}

export interface InvokeResult {
  ok: boolean;
  output: any;
  ms: number;
  error?: string;
}

const HTTP_TIMEOUT_MS = 30_000;
const MAX_BODY_BYTES = 1_000_000;

async function fetchWithTimeout(input: string, init: RequestInit = {}, timeoutMs = HTTP_TIMEOUT_MS): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

async function getConfig(userId: string, slug: string): Promise<any> {
  const inst = await db.connectorInstall.findUnique({
    where: { userId_slug: { userId, slug } },
  });
  if (!inst) return null;
  if (!inst.enabled) throw new Error("App is disabled");
  if (!inst.configCipher) return {};
  try { return JSON.parse(decrypt(inst.configCipher)); } catch { return {}; }
}

async function pickProviderKey(userId: string): Promise<{ provider: ProviderId; key: string; model: string } | null> {
  const order: ProviderId[] = ["openrouter", "openai", "anthropic", "groq", "ollama"];
  for (const provider of order) {
    const k = await db.apiKey.findFirst({ where: { userId, provider } });
    if (k) {
      const key = decrypt(k.keyCipher);
      const defaults: Record<ProviderId, string> = {
        openrouter: "anthropic/claude-3.5-sonnet",
        openai: "gpt-4o-mini",
        anthropic: "claude-3-5-sonnet-latest",
        groq: "llama-3.3-70b-versatile",
        ollama: "llama3.2",
      };
      return { provider, key, model: defaults[provider] };
    }
    const envKey = process.env[`${provider.toUpperCase()}_API_KEY`];
    if (envKey) return { provider, key: envKey, model: provider === "anthropic" ? "claude-3-5-sonnet-latest" : "gpt-4o-mini" };
  }
  return null;
}

export async function invoke(userId: string, slug: string, action: string, input: any): Promise<InvokeResult> {
  const started = Date.now();
  const log = logger.child({ userId, slug, action });

  // Marketplace path: slug starts with "m.<manifestSlug>"
  if (isMarketSlug(slug)) {
    const bare = slug.slice(2);
    try {
      const app = await getMarketApp(userId, bare);
      if (!app) return { ok: false, output: null, ms: 0, error: "Market app not installed" };
      const secrets = await getMarketAppSecrets(userId, bare);
      const r = await executeManifestAction(app.manifest, action, input || {}, secrets);
      const ms = Date.now() - started;
      await db.invocation.create({
        data: {
          userId, slug, action,
          input: JSON.stringify(input).slice(0, 8000),
          output: JSON.stringify(r.output ?? null).slice(0, 16000),
          ok: r.ok, ms,
        },
      });
      metrics.invocations.inc({ slug, action, ok: String(r.ok) });
      metrics.invocationDurationMs.observe(ms, { slug, action });
      if (!r.ok) return { ok: false, output: r.output, ms, error: `HTTP ${r.status}` };
      return { ok: true, output: r.output, ms };
    } catch (e: any) {
      const ms = Date.now() - started;
      const err = e?.message || String(e);
      await db.invocation.create({
        data: { userId, slug, action, input: JSON.stringify(input).slice(0, 8000), output: JSON.stringify({ error: err }), ok: false, ms },
      });
      metrics.invocations.inc({ slug, action, ok: "false" });
      log.warn({ err, ms }, "Marketplace invocation failed");
      return { ok: false, output: null, ms, error: err };
    }
  }

  const entry = getEntry(slug);
  if (!entry) return { ok: false, output: null, ms: 0, error: "Unknown app" };

  let cfg: any;
  try { cfg = await getConfig(userId, slug); }
  catch (e: any) { return { ok: false, output: null, ms: Date.now() - started, error: e.message }; }
  if (cfg === null) return { ok: false, output: null, ms: 0, error: "App not installed" };

  try {
    let output: any;
    switch (slug) {
      case "github": output = await runGithub(action, input, cfg, userId); break;
      case "slack": output = await runSlack(action, input, cfg, userId); break;
      case "discord": output = await runDiscord(action, input, cfg); break;
      case "notion": output = await runNotion(action, input, cfg, userId); break;
      case "linear": output = await runLinear(action, input, cfg, userId); break;
      case "spotify": output = await runSpotify(action, input, cfg, userId); break;
      case "gmail": output = await runGmail(action, input, cfg, userId); break;
      case "gcal": output = await runGcal(action, input, cfg, userId); break;
      case "weather": output = await runWeather(action, input, cfg); break;
      case "websearch": output = await runWebSearch(action, input); break;
      case "filesystem": output = await runFilesystem(action, input, cfg); break;
      case "summarize":   output = await runSkillSummarize(userId, input, cfg); break;
      case "translate":   output = await runSkillTranslate(userId, input, cfg); break;
      case "researcher":  output = await runSkillResearcher(userId, input); break;
      case "code-reviewer": output = await runSkillCodeReview(userId, input); break;
      case "notes-search":  output = await runSkillNotesSearch(userId, action, input, cfg); break;
      case "termux":
        if (action === "exec") {
          const r = await runTermux(input.command);
          output = r;
          if (r.exitCode !== 0) throw new Error(r.stderr || `exit ${r.exitCode}`);
        } else if (action === "open") {
          output = { ok: true, hint: "Use the device link button to launch Termux on your phone." };
        } else throw new Error("Unknown action");
        break;
      case "voice": output = await runVoice(userId, action, input, cfg); break;
      case "shell-local":
        if (action === "exec") {
          const r = await runLocal(input.command);
          output = r;
          if (r.exitCode !== 0) throw new Error(r.stderr || `exit ${r.exitCode}`);
        } else throw new Error("Unknown action");
        break;
      case "http":
        if (action === "fetch") output = await runHttpFetch(input);
        else throw new Error("Unknown action");
        break;
      default: throw new Error(`No runtime for ${slug}/${action}`);
    }
    const ms = Date.now() - started;
    await db.invocation.create({
      data: {
        userId, slug, action,
        input: JSON.stringify(input).slice(0, 8000),
        output: JSON.stringify(output).slice(0, 16000),
        ok: true, ms,
      },
    });
    metrics.invocations.inc({ slug, action, ok: "true" });
    metrics.invocationDurationMs.observe(ms, { slug, action });
    log.info({ ms }, "Invocation ok");
    return { ok: true, output, ms };
  } catch (e: any) {
    const ms = Date.now() - started;
    const err = e?.message || String(e);
    log.warn({ err, ms }, "Invocation failed");
    await db.invocation.create({
      data: {
        userId, slug, action,
        input: JSON.stringify(input).slice(0, 8000),
        output: JSON.stringify({ error: err }),
        ok: false, ms,
      },
    });
    metrics.invocations.inc({ slug, action, ok: "false" });
    metrics.invocationDurationMs.observe(ms, { slug, action });
    return { ok: false, output: null, ms, error: err };
  }
}

// ─────────────── connector implementations ───────────────

async function runGithub(action: string, input: any, cfg: any, userId: string) {
  // Prefer OAuth token if the user connected via "Sign in with GitHub"
  const oauth = await oauthFor(userId, "github");
  const token = oauth?.token || cfg.token;
  if (!token) throw new Error("Missing GitHub token (connect via OAuth or paste a personal access token in Configure)");
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "NationAgent",
  };
  if (action === "list_repos") {
    const r = await fetchWithTimeout("https://api.github.com/user/repos?per_page=50&sort=updated", { headers });
    if (!r.ok) throw new Error(`GitHub ${r.status}: ${await r.text()}`);
    const data = await r.json();
    return data.map((x: any) => ({
      name: x.full_name, private: x.private, stars: x.stargazers_count, url: x.html_url, description: x.description,
    }));
  }
  if (action === "list_issues") {
    const repo = String(input.repo || "");
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Invalid repo format (owner/repo)");
    const state = ["open", "closed", "all"].includes(input.state) ? input.state : "open";
    const r = await fetchWithTimeout(`https://api.github.com/repos/${repo}/issues?state=${state}&per_page=50`, { headers });
    if (!r.ok) throw new Error(`GitHub ${r.status}: ${await r.text()}`);
    const data = await r.json();
    return data.filter((x: any) => !x.pull_request).map((x: any) => ({
      number: x.number, title: x.title, state: x.state, url: x.html_url, user: x.user?.login,
    }));
  }
  if (action === "create_issue") {
    const repo = String(input.repo || "");
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Invalid repo format");
    const r = await fetchWithTimeout(`https://api.github.com/repos/${repo}/issues`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ title: input.title, body: input.body || "" }),
    });
    if (!r.ok) throw new Error(`GitHub ${r.status}: ${await r.text()}`);
    const data = await r.json();
    return { number: data.number, url: data.html_url };
  }
  throw new Error("Unknown action");
}

async function runSlack(action: string, input: any, cfg: any, userId: string) {
  if (action !== "post_message") throw new Error("Unknown action");
  // 1) OAuth path — uses chat.postMessage so we can target any channel by id/name
  const oauth = await oauthFor(userId, "slack");
  if (oauth) {
    const channel = String(input.channel || cfg.defaultChannel || "");
    if (!channel) throw new Error("Slack channel is required when using OAuth (e.g. #general or C0123456)");
    const r = await fetchWithTimeout("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${oauth.token}` },
      body: JSON.stringify({ channel, text: String(input.text || "") }),
    });
    const j = await r.json();
    if (!r.ok || !j.ok) throw new Error(`Slack ${r.status}: ${j.error || "failed"}`);
    return { ok: true, ts: j.ts, channel: j.channel };
  }
  // 2) Legacy webhook path
  if (!cfg.webhook) throw new Error("Connect Slack via OAuth or paste an incoming webhook URL");
  if (!String(cfg.webhook).startsWith("https://hooks.slack.com/")) throw new Error("Invalid Slack webhook URL");
  const r = await fetchWithTimeout(cfg.webhook, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: String(input.text || "") }),
  });
  if (!r.ok) throw new Error(`Slack ${r.status}: ${await r.text()}`);
  return { ok: true };
}

async function runDiscord(action: string, input: any, cfg: any) {
  if (action !== "post_message") throw new Error("Unknown action");
  if (!cfg.webhook) throw new Error("Missing webhook URL");
  if (!String(cfg.webhook).startsWith("https://discord.com/api/webhooks/") &&
      !String(cfg.webhook).startsWith("https://discordapp.com/api/webhooks/")) {
    throw new Error("Invalid Discord webhook URL");
  }
  const r = await fetchWithTimeout(cfg.webhook, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: String(input.content || ""), username: cfg.username || "NationAgent" }),
  });
  if (!r.ok) throw new Error(`Discord ${r.status}: ${await r.text()}`);
  return { ok: true };
}

async function runNotion(action: string, input: any, cfg: any, userId: string) {
  const oauth = await oauthFor(userId, "notion");
  const token = oauth?.token || cfg.token;
  if (!token) throw new Error("Connect Notion via OAuth or paste an internal integration token");
  const headers = {
    Authorization: `Bearer ${token}`,
    "Notion-Version": "2022-06-28",
    "Content-Type": "application/json",
  };
  if (action === "search") {
    const r = await fetchWithTimeout("https://api.notion.com/v1/search", {
      method: "POST", headers,
      body: JSON.stringify({ query: String(input.query || ""), page_size: 25 }),
    });
    if (!r.ok) throw new Error(`Notion ${r.status}: ${await r.text()}`);
    const j = await r.json();
    return (j.results || []).map((x: any) => ({
      id: x.id, type: x.object,
      title:
        x.properties?.title?.title?.[0]?.plain_text ||
        x.properties?.Name?.title?.[0]?.plain_text ||
        "(untitled)",
      url: x.url,
    }));
  }
  throw new Error("Unknown action");
}

async function runLinear(action: string, _input: any, cfg: any, userId: string) {
  const oauth = await oauthFor(userId, "linear");
  // OAuth access tokens are passed as "Bearer <token>"; personal API keys go raw
  const authHeader = oauth ? `Bearer ${oauth.token}` : (cfg.apiKey || "");
  if (!authHeader) throw new Error("Connect Linear via OAuth or paste a personal API key");
  if (action !== "my_issues") throw new Error("Unknown action");
  const q = `query { viewer { assignedIssues(first: 25, filter: { state: { type: { neq: "completed" }}}) { nodes { identifier title state { name } url } } } }`;
  const r = await fetchWithTimeout("https://api.linear.app/graphql", {
    method: "POST",
    headers: { Authorization: authHeader, "Content-Type": "application/json" },
    body: JSON.stringify({ query: q }),
  });
  if (!r.ok) throw new Error(`Linear ${r.status}: ${await r.text()}`);
  const j = await r.json();
  if (j.errors) throw new Error(j.errors[0].message);
  return j.data.viewer.assignedIssues.nodes;
}

async function runSpotify(action: string, _input: any, _cfg: any, userId: string) {
  const oauth = await oauthFor(userId, "spotify");
  if (!oauth) throw new Error("Connect Spotify via OAuth — click 'Connect with Spotify' in the App Store");
  const H = { Authorization: `Bearer ${oauth.token}` };
  const base = "https://api.spotify.com/v1";

  async function call(method: string, path: string): Promise<any> {
    const r = await fetchWithTimeout(`${base}${path}`, { method, headers: H });
    if (r.status === 204) return { ok: true };
    if (!r.ok) throw new Error(`Spotify ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const text = await r.text();
    return text ? JSON.parse(text) : { ok: true };
  }

  switch (action) {
    case "now_playing": {
      const j = await call("GET", "/me/player/currently-playing");
      if (!j || !j.item) return { playing: false };
      return {
        playing: !!j.is_playing,
        track: j.item.name,
        artists: (j.item.artists || []).map((a: any) => a.name),
        album: j.item.album?.name,
        url: j.item.external_urls?.spotify,
        progress_ms: j.progress_ms,
        duration_ms: j.item.duration_ms,
      };
    }
    case "play": return await call("PUT", "/me/player/play");
    case "pause": return await call("PUT", "/me/player/pause");
    case "next": return await call("POST", "/me/player/next");
    case "previous": return await call("POST", "/me/player/previous");
    case "playlists": {
      const j = await call("GET", "/me/playlists?limit=50");
      return (j.items || []).map((p: any) => ({
        name: p.name, tracks: p.tracks?.total, public: p.public, url: p.external_urls?.spotify,
      }));
    }
    default: throw new Error("Unknown action");
  }
}

async function runGmail(action: string, input: any, cfg: any, userId: string) {
  if (action !== "send") throw new Error("Unknown action");
  // OAuth (Google) path — uses Gmail REST API; preferred
  const oauth = await oauthFor(userId, "gmail");
  if (oauth) {
    const to = String(input.to || "");
    const subject = String(input.subject || "");
    const bodyText = String(input.body || "");
    if (!to) throw new Error("Missing 'to'");
    const mime = [
      `To: ${to}`,
      `Subject: ${subject}`,
      "Content-Type: text/plain; charset=utf-8",
      "MIME-Version: 1.0",
      "",
      bodyText,
    ].join("\r\n");
    const raw = Buffer.from(mime).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const r = await fetchWithTimeout("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${oauth.token}`, "content-type": "application/json" },
      body: JSON.stringify({ raw }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`Gmail ${r.status}: ${j.error?.message || "failed"}`);
    return { messageId: j.id, threadId: j.threadId, via: "oauth" };
  }
  // Legacy app-password path
  if (!cfg.address || !cfg.appPassword) throw new Error("Connect Google via OAuth or set Gmail address + app password");
  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user: cfg.address, pass: cfg.appPassword },
  });
  const info = await transporter.sendMail({
    from: cfg.address,
    to: input.to,
    subject: input.subject,
    text: input.body,
  });
  return { messageId: info.messageId, accepted: info.accepted, rejected: info.rejected, via: "smtp" };
}

async function runGcal(action: string, input: any, cfg: any, userId: string) {
  if (action !== "upcoming") throw new Error("Unknown action");
  // OAuth path — uses Google Calendar v3 list
  const oauth = await oauthFor(userId, "gcal");
  if (oauth) {
    const days = Math.min(365, Math.max(1, Number(input.days || 7)));
    const timeMin = new Date().toISOString();
    const timeMax = new Date(Date.now() + days * 86400_000).toISOString();
    const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&maxResults=50`;
    const r = await fetchWithTimeout(url, { headers: { Authorization: `Bearer ${oauth.token}` } });
    const j = await r.json();
    if (!r.ok) throw new Error(`Calendar ${r.status}: ${j.error?.message || "failed"}`);
    return (j.items || []).map((e: any) => ({
      start: e.start?.dateTime || e.start?.date,
      end: e.end?.dateTime || e.end?.date,
      summary: e.summary || "(no title)",
      location: e.location || "",
      htmlLink: e.htmlLink,
    }));
  }
  // Legacy ICS-URL path
  if (!cfg.icsUrl) throw new Error("Connect Google via OAuth or set an ICS URL");
  const r = await fetchWithTimeout(cfg.icsUrl);
  if (!r.ok) throw new Error(`ICS ${r.status}`);
  const text = await r.text();
  const days = Math.min(365, Math.max(1, Number(input.days || 7)));
  const cutoff = Date.now() + days * 86400000;
  const events: any[] = [];
  const blocks = text.split("BEGIN:VEVENT").slice(1);
  for (const b of blocks) {
    const get = (k: string) => (b.match(new RegExp(`${k}[^:]*:([^\\n\\r]+)`)) || [])[1]?.trim();
    const dt = get("DTSTART");
    if (!dt) continue;
    const iso = dt.length === 8
      ? `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}T00:00:00Z`
      : `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}T${dt.slice(9, 11)}:${dt.slice(11, 13)}:${dt.slice(13, 15)}Z`;
    const t = Date.parse(iso);
    if (isNaN(t) || t < Date.now() || t > cutoff) continue;
    events.push({ start: iso, summary: get("SUMMARY") || "(no title)", location: get("LOCATION") || "" });
  }
  return events.sort((a, b) => a.start.localeCompare(b.start)).slice(0, 50);
}

async function runWeather(action: string, input: any, cfg: any) {
  if (action !== "forecast") throw new Error("Unknown action");
  const city = String(input.city || cfg.defaultCity || "Lagos");
  const geo = await fetchWithTimeout(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1`).then((r) => r.json());
  const loc = geo.results?.[0];
  if (!loc) throw new Error(`City not found: ${city}`);
  const r = await fetchWithTimeout(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3`);
  const j = await r.json();
  return { location: `${loc.name}, ${loc.country}`, current: j.current, daily: j.daily };
}

async function runWebSearch(action: string, input: any) {
  if (action !== "search") throw new Error("Unknown action");
  const q = encodeURIComponent(String(input.query || ""));
  if (!q) throw new Error("Missing query");
  const r = await fetchWithTimeout(`https://api.duckduckgo.com/?q=${q}&format=json&no_html=1&skip_disambig=1`);
  const j = await r.json();
  const results: any[] = [];
  if (j.AbstractText) results.push({ title: j.Heading || input.query, snippet: j.AbstractText, url: j.AbstractURL });
  for (const t of (j.RelatedTopics || []).slice(0, 10)) {
    if (t.Text && t.FirstURL) results.push({ title: t.Text.split(" - ")[0], snippet: t.Text, url: t.FirstURL });
  }
  return results.length ? results : [{ title: "No results", snippet: "DuckDuckGo returned nothing for this query.", url: "" }];
}

async function runFilesystem(action: string, input: any, cfg: any) {
  if (!cfg.root) throw new Error("Missing sandbox root");
  const root = path.resolve(cfg.root);
  const subPath = String(input.path || ".");
  const target = path.resolve(root, subPath);
  if (!target.startsWith(root + path.sep) && target !== root) throw new Error("Path escapes sandbox");
  if (action === "list") {
    const items = await fs.readdir(target, { withFileTypes: true });
    return items.map((e) => ({ name: e.name, type: e.isDirectory() ? "dir" : "file" }));
  }
  if (action === "read") {
    const stat = await fs.stat(target);
    if (stat.size > MAX_BODY_BYTES) throw new Error("File too large (>1MB)");
    const data = await fs.readFile(target, "utf8");
    return { path: subPath, size: data.length, content: data.slice(0, 20000) };
  }
  throw new Error("Unknown action");
}

async function llm(userId: string, system: string, user: string): Promise<string> {
  const p = await pickProviderKey(userId);
  if (!p) throw new Error("No model provider configured. Add an API key in Settings → Models & Keys.");
  return await chatComplete({
    provider: p.provider, key: p.key, model: p.model,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
  });
}

async function runSkillSummarize(userId: string, input: any, cfg: any) {
  const style = cfg.style || "bullets";
  const sysMap: Record<string, string> = {
    bullets: "You write tight, scannable bullet summaries. 5-7 bullets max.",
    paragraph: "You write one tight paragraph summarizing the input. No fluff.",
    exec: "You write executive summaries: 2-line TL;DR, then key decisions, then risks.",
  };
  const out = await llm(userId, sysMap[style] || sysMap.bullets, String(input.text || ""));
  return { summary: out };
}

async function runSkillTranslate(userId: string, input: any, cfg: any) {
  const target = input.to || cfg.target || "English";
  const out = await llm(
    userId,
    `Translate the user's text to ${target}. Preserve tone and formatting. Return only the translation.`,
    String(input.text || "")
  );
  return { translation: out, target };
}

async function runSkillResearcher(userId: string, input: any) {
  const search = await runWebSearch("search", { query: input.topic });
  const corpus = search.map((s: any, i: number) => `[${i + 1}] ${s.title}\n${s.snippet}\n${s.url}`).join("\n\n");
  const briefing = await llm(
    userId,
    "You produce concise research briefings. Cite sources by their [n] number. Be neutral and specific.",
    `Topic: ${input.topic}\n\nSources:\n${corpus}\n\nWrite a 6-8 bullet briefing with [n] citations.`
  );
  return { briefing, sources: search };
}

async function runSkillNotesSearch(userId: string, action: string, input: any, cfg: any) {
  if (action === "search") {
    const limit = Math.min(20, Math.max(1, Number(input.limit || cfg.limit || 5)));
    // Per-call override OR connector-level default. Default OFF to avoid surprise latency.
    const rerank = (input.rerank ?? (cfg.rerank === "true" || cfg.rerank === true)) === true;
    const candidateK = Math.min(100, Math.max(0, Number(input.candidateK || cfg.candidateK || 0)));
    const hits = await searchNotes(userId, String(input.query || ""), limit, { rerank, candidateK });
    return hits.map((h) => ({
      noteId: h.noteId,
      title: h.noteTitle,
      score: Number(h.score.toFixed(4)),
      cosineScore: h.cosineScore !== undefined ? Number(h.cosineScore.toFixed(4)) : undefined,
      rerankedBy: h.rerankedBy,
      excerpt: h.chunk.length > 600 ? h.chunk.slice(0, 600) + "…" : h.chunk,
    }));
  }
  if (action === "reindex") {
    const notes = await db.note.findMany({ where: { userId }, select: { id: true } });
    let indexed = 0;
    for (const n of notes) {
      const r = await indexNote(userId, n.id);
      if ("chunks" in r) indexed++;
    }
    return { reindexed: indexed, total: notes.length };
  }
  throw new Error("Unknown action");
}

async function runSkillCodeReview(userId: string, input: any) {
  const out = await llm(
    userId,
    "You are a senior staff engineer doing code review. Be specific. Output sections: Bugs, Style, Performance, Security, Suggested diff.",
    `Language: ${input.lang || "auto"}\n\n\`\`\`\n${input.code}\n\`\`\``
  );
  return { review: out };
}

async function runVoice(userId: string, action: string, input: any, cfg: any) {
  const lang = String(cfg.lang || "en-US");
  if (action === "speak") {
    const text = String(input.text || "").replace(/'/g, "'\\''");
    const rate = Number(cfg.ttsRate || 1.0);
    if (!text.trim()) throw new Error("Missing text");
    // termux-tts-speak supports -r (rate) and -l (language)
    const cmd = `termux-tts-speak -r ${rate} -l ${lang} '${text}'`;
    const r = await runTermux(cmd, userId);
    if (r.exitCode !== 0) throw new Error(r.stderr || `tts exit ${r.exitCode}`);
    return { spoken: text.length, ms: r.durationMs, via: "termux" };
  }
  if (action === "listen") {
    const maxSec = Math.min(Number(cfg.recordSecondsMax || 30), Math.max(1, Number(input.seconds || input.maxSeconds || 8)));
    const vad = (input.vad ?? cfg.vad ?? true) !== false;
    const silenceMs = Math.max(200, Math.min(10000, Number(input.silenceMs || cfg.vadSilenceMs || 1500)));
    const threshPct = Math.max(0.1, Math.min(20, Number(input.silenceThreshold || cfg.vadThreshold || 2))); // % of full-scale
    const tmp = `/data/data/com.termux/files/usr/tmp/na-rec-${Date.now()}.wav`;

    let actualSeconds = maxSec;
    let stopReason: "silence" | "max" | "error" = "max";

    if (vad) {
      // Strategy: loop short 0.5s recordings, measure RMS via `sox -n stat`,
      // accumulate WAV chunks; stop after silenceMs of consecutive silence OR maxSec total.
      // Concatenated with `sox <chunks> -t wav <out>` at the end. This works on any
      // Termux install that has `sox` (`pkg install sox`). If sox is missing we fall
      // back to a single fixed-length recording.
      const haveSox = await runTermux(`command -v sox >/dev/null 2>&1 && echo yes || echo no`, userId);
      if (haveSox.stdout.trim() === "yes") {
        // sox `silence` effect lets the device stop the recording itself.
        // Args: 1 0.1 <thresh>% trim leading silence (require 0.1s above threshold)
        //       1 <silenceSec> <thresh>% stop after silenceSec below threshold
        const silenceSec = (silenceMs / 1000).toFixed(2);
        const cmd = `timeout ${maxSec + 2} sox -q -d -r 16000 -c 1 ${tmp} silence 1 0.1 ${threshPct}% 1 ${silenceSec} ${threshPct}% trim 0 ${maxSec}`;
        const rec = await runTermux(cmd, userId);
        if (rec.exitCode !== 0 && rec.exitCode !== 124) {
          throw new Error(rec.stderr || `record exit ${rec.exitCode}`);
        }
        stopReason = rec.exitCode === 124 ? "max" : "silence";
        // Read actual duration from sox stat.
        const stat = await runTermux(`sox ${tmp} -n stat 2>&1 | grep "Length" | awk '{print $3}'`, userId);
        const len = parseFloat(stat.stdout.trim());
        if (!isNaN(len) && len > 0) actualSeconds = Math.round(len * 10) / 10;
      } else {
        // No sox: fall back to fixed-length termux-microphone-record (no VAD).
        const recCmd = `termux-microphone-record -f ${tmp} -l ${maxSec} && sleep ${maxSec + 1} && termux-microphone-record -q`;
        const rec = await runTermux(recCmd, userId);
        if (rec.exitCode !== 0) throw new Error(rec.stderr || `record exit ${rec.exitCode}`);
        actualSeconds = maxSec;
        stopReason = "max";
      }
    } else {
      // VAD disabled: legacy fixed-length recording.
      const recCmd = `termux-microphone-record -f ${tmp} -l ${maxSec} && sleep ${maxSec + 1} && termux-microphone-record -q`;
      const rec = await runTermux(recCmd, userId);
      if (rec.exitCode !== 0) throw new Error(rec.stderr || `record exit ${rec.exitCode}`);
      actualSeconds = maxSec;
      stopReason = "max";
    }

    // STT step. Prefer termux-speech-to-text (uses Android engine).
    const stt = await runTermux(`termux-speech-to-text || echo "[no STT available]"`, userId);
    return {
      transcript: stt.stdout.trim(),
      seconds: actualSeconds,
      maxSeconds: maxSec,
      audioPath: tmp,
      vad,
      stopReason,
      via: "termux",
    };
  }
  throw new Error("Unknown action");
}

// Security: block fetches to internal IPs to prevent SSRF
function isSafeUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (!["http:", "https:"].includes(u.protocol)) return false;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h === "0.0.0.0") return false;
    if (h.startsWith("127.") || h.startsWith("10.") || h.startsWith("192.168.")) return false;
    if (/^169\.254\./.test(h)) return false; // link-local / metadata
    if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(h)) return false; // 172.16/12
    if (h.endsWith(".internal") || h.endsWith(".local")) return false;
    return true;
  } catch { return false; }
}

async function runHttpFetch(input: any) {
  const url = String(input.url || "");
  if (!isSafeUrl(url)) throw new Error("URL is not allowed (blocked private / invalid)");
  const method = String(input.method || "GET").toUpperCase();
  if (!["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD"].includes(method)) throw new Error("Invalid method");
  const init: RequestInit = { method };
  if (input.body && method !== "GET" && method !== "HEAD") {
    init.headers = { "Content-Type": "application/json" };
    init.body = typeof input.body === "string" ? input.body : JSON.stringify(input.body);
  }
  const r = await fetchWithTimeout(url, init);
  const text = (await r.text()).slice(0, MAX_BODY_BYTES);
  let json: any;
  try { json = JSON.parse(text); } catch {}
  return {
    status: r.status,
    ok: r.ok,
    headers: Object.fromEntries(r.headers.entries()),
    body: json ?? text.slice(0, 20000),
  };
}
