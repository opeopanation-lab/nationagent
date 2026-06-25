// Catalog of installable Connectors, Skills, and Tools for the App Store.
// Each entry declares: metadata, config schema, and the runtime actions it exposes.

export type FieldType = "text" | "password" | "url" | "select" | "textarea" | "boolean";

export interface ConfigField {
  key: string;
  label: string;
  type: FieldType;
  placeholder?: string;
  required?: boolean;
  help?: string;
  options?: { value: string; label: string }[];
  default?: string | boolean;
  secret?: boolean;
}

export interface ActionDef {
  id: string;
  label: string;
  description?: string;
  inputs: ConfigField[];
}

export type CatalogKind = "connector" | "skill" | "tool";

export interface CatalogEntry {
  slug: string;
  kind: CatalogKind;
  name: string;
  tagline: string;
  description: string;
  category: string;
  icon: string;        // emoji or short text glyph
  color: string;       // hex bg
  config: ConfigField[];
  actions: ActionDef[];
  docsUrl?: string;
  /** If true, no credentials are required to use it. */
  zeroConfig?: boolean;
  /** Which OAuth provider this connector can use (lib/oauth.ts OAUTH_PROVIDERS key).
   *  Multiple connectors can share the same provider (e.g. gmail + gcal → google). */
  oauthProvider?: "github" | "slack" | "google" | "notion" | "linear" | "spotify";
}

export const CATALOG: CatalogEntry[] = [
  // ─────────────── CONNECTORS ───────────────
  {
    slug: "github",
    kind: "connector",
    oauthProvider: "github",
    name: "GitHub",
    tagline: "Repos, issues, pull requests",
    description: "Access your GitHub repos, list issues, create issues, view PRs. Sign in with GitHub, or paste a personal access token.",
    category: "Developer",
    icon: "🐙",
    color: "#1f2328",
    docsUrl: "https://github.com/settings/tokens",
    config: [
      { key: "token", label: "Personal access token (or use OAuth)", type: "password", secret: true,
        help: "Create at github.com/settings/tokens — needs at least 'repo' scope. Not needed if you sign in with GitHub." },
    ],
    actions: [
      { id: "list_repos",   label: "List my repos",      inputs: [] },
      { id: "list_issues",  label: "List repo issues",   inputs: [
          { key: "repo", label: "owner/repo", type: "text", required: true, placeholder: "vercel/next.js" },
          { key: "state", label: "State", type: "select", default: "open",
            options: [{ value: "open", label: "open" }, { value: "closed", label: "closed" }, { value: "all", label: "all" }] }] },
      { id: "create_issue", label: "Create issue",       inputs: [
          { key: "repo", label: "owner/repo", type: "text", required: true },
          { key: "title", label: "Title", type: "text", required: true },
          { key: "body",  label: "Body",  type: "textarea" }] },
    ],
  },
  {
    slug: "slack",
    kind: "connector",
    oauthProvider: "slack",
    name: "Slack",
    tagline: "Post to channels, DMs",
    description: "Send messages to Slack — connect with OAuth to post to any channel, or paste an incoming webhook.",
    category: "Communication",
    icon: "💬",
    color: "#4a154b",
    docsUrl: "https://api.slack.com/messaging/webhooks",
    config: [
      { key: "webhook", label: "Incoming webhook URL (or use OAuth)", type: "url", secret: true,
        placeholder: "https://hooks.slack.com/services/T000/B000/xxxx" },
      { key: "defaultChannel", label: "Default channel (OAuth)", type: "text",
        placeholder: "#general or C0123456" },
    ],
    actions: [
      { id: "post_message", label: "Post message", inputs: [
        { key: "channel", label: "Channel (OAuth only)", type: "text" },
        { key: "text", label: "Text", type: "textarea", required: true } ] },
    ],
  },
  {
    slug: "discord",
    kind: "connector",
    name: "Discord",
    tagline: "Post to a channel via webhook",
    description: "Send rich messages to a Discord channel.",
    category: "Communication",
    icon: "🎮",
    color: "#5865f2",
    docsUrl: "https://support.discord.com/hc/en-us/articles/228383668",
    config: [
      { key: "webhook", label: "Channel webhook URL", type: "url", required: true, secret: true },
      { key: "username", label: "Username override", type: "text", default: "NationAgent" },
    ],
    actions: [
      { id: "post_message", label: "Post message", inputs: [
        { key: "content", label: "Content", type: "textarea", required: true } ] },
    ],
  },
  {
    slug: "notion",
    kind: "connector",
    oauthProvider: "notion",
    name: "Notion",
    tagline: "Query databases, append pages",
    description: "Read Notion databases and append blocks to pages. Sign in with Notion (recommended) or paste an internal integration token.",
    category: "Productivity",
    icon: "📓",
    color: "#191919",
    docsUrl: "https://www.notion.so/my-integrations",
    config: [
      { key: "token", label: "Internal integration token (or use OAuth)", type: "password", secret: true,
        placeholder: "secret_…",
        help: "Only needed if you don't sign in with Notion above." },
    ],
    actions: [
      { id: "search", label: "Search pages", inputs: [
        { key: "query", label: "Query", type: "text", required: true } ] },
    ],
  },
  {
    slug: "linear",
    kind: "connector",
    oauthProvider: "linear",
    name: "Linear",
    tagline: "Issues, projects, teams",
    description: "Query and create Linear issues. Sign in with Linear (recommended) or paste a personal API key.",
    category: "Productivity",
    icon: "📐",
    color: "#5e6ad2",
    docsUrl: "https://linear.app/settings/api",
    config: [
      { key: "apiKey", label: "Personal API key (or use OAuth)", type: "password", secret: true,
        help: "Only needed if you don't sign in with Linear above." },
    ],
    actions: [
      { id: "my_issues", label: "My open issues", inputs: [] },
    ],
  },
  {
    slug: "spotify",
    kind: "connector",
    oauthProvider: "spotify",
    name: "Spotify",
    tagline: "Now playing, playback control",
    description: "Get your currently playing track, play/pause, skip, browse your playlists.",
    category: "Communication",
    icon: "🎵",
    color: "#1db954",
    docsUrl: "https://developer.spotify.com/dashboard",
    config: [],
    actions: [
      { id: "now_playing", label: "What's playing", inputs: [] },
      { id: "play", label: "Resume playback", inputs: [] },
      { id: "pause", label: "Pause playback", inputs: [] },
      { id: "next", label: "Skip to next track", inputs: [] },
      { id: "previous", label: "Previous track", inputs: [] },
      { id: "playlists", label: "List my playlists", inputs: [] },
    ],
  },
  {
    slug: "gmail",
    kind: "connector",
    oauthProvider: "google",
    name: "Gmail",
    tagline: "Send mail via Gmail",
    description: "Send emails through Gmail. Sign in with Google for one-click access, or fall back to an app password.",
    category: "Communication",
    icon: "✉️",
    color: "#ea4335",
    docsUrl: "https://myaccount.google.com/apppasswords",
    config: [
      { key: "address", label: "Gmail address (only if using app password)", type: "text", placeholder: "you@gmail.com" },
      { key: "appPassword", label: "App password (or use OAuth)", type: "password", secret: true,
        help: "Generate at myaccount.google.com/apppasswords (requires 2FA). Not needed if you sign in with Google." },
    ],
    actions: [
      { id: "send", label: "Send email", inputs: [
        { key: "to", label: "To", type: "text", required: true },
        { key: "subject", label: "Subject", type: "text", required: true },
        { key: "body", label: "Body", type: "textarea", required: true } ] },
    ],
  },
  {
    slug: "gcal",
    kind: "connector",
    oauthProvider: "google",
    name: "Google Calendar",
    tagline: "Events, busy times",
    description: "Read upcoming events. Sign in with Google for live access, or paste an ICS URL.",
    category: "Productivity",
    icon: "📅",
    color: "#4285f4",
    config: [
      { key: "icsUrl", label: "Calendar ICS URL (or use OAuth)", type: "url",
        help: "Get this from Calendar settings → 'Secret address in iCal format'. Not needed if you sign in with Google." },
    ],
    actions: [
      { id: "upcoming", label: "Upcoming events", inputs: [
        { key: "days", label: "Days ahead", type: "text", default: "7" } ] },
    ],
  },
  {
    slug: "weather",
    kind: "connector",
    name: "Weather",
    tagline: "Forecasts via Open-Meteo",
    description: "Free weather forecasts — no API key required.",
    category: "Utility",
    icon: "⛅",
    color: "#0ea5e9",
    zeroConfig: true,
    config: [
      { key: "defaultCity", label: "Default city", type: "text", default: "Lagos", placeholder: "Lagos" },
    ],
    actions: [
      { id: "forecast", label: "Get forecast", inputs: [
        { key: "city", label: "City", type: "text", required: true } ] },
    ],
  },
  {
    slug: "websearch",
    kind: "connector",
    name: "Web Search",
    tagline: "DuckDuckGo, no key needed",
    description: "Run web searches via DuckDuckGo's instant answer + HTML endpoints.",
    category: "Utility",
    icon: "🔎",
    color: "#de5833",
    zeroConfig: true,
    config: [],
    actions: [
      { id: "search", label: "Search", inputs: [
        { key: "query", label: "Query", type: "text", required: true } ] },
    ],
  },
  {
    slug: "filesystem",
    kind: "connector",
    name: "Filesystem",
    tagline: "List, read files in a sandboxed dir",
    description: "Browse and read files under a configured sandbox directory.",
    category: "Developer",
    icon: "📁",
    color: "#737373",
    config: [
      { key: "root", label: "Sandbox root path", type: "text", required: true, placeholder: "/home/user/agent-data" },
    ],
    actions: [
      { id: "list", label: "List directory", inputs: [
        { key: "path", label: "Subpath", type: "text", default: "." } ] },
      { id: "read", label: "Read file", inputs: [
        { key: "path", label: "File path", type: "text", required: true } ] },
    ],
  },

  // ─────────────── SKILLS (LLM prompt-packs) ───────────────
  {
    slug: "summarize",
    kind: "skill",
    name: "Summarize",
    tagline: "Condense any text",
    description: "Turn long text into crisp bullets or a one-paragraph TL;DR.",
    category: "Writing",
    icon: "✂️",
    color: "#7c5cff",
    zeroConfig: true,
    config: [
      { key: "style", label: "Default style", type: "select", default: "bullets",
        options: [{ value: "bullets", label: "Bullets" }, { value: "paragraph", label: "Paragraph" }, { value: "exec", label: "Executive" }] },
    ],
    actions: [
      { id: "run", label: "Summarize text", inputs: [
        { key: "text", label: "Text", type: "textarea", required: true } ] },
    ],
  },
  {
    slug: "translate",
    kind: "skill",
    name: "Translate",
    tagline: "Any language → any language",
    description: "Translate text between languages while preserving tone.",
    category: "Writing",
    icon: "🌐",
    color: "#10b981",
    zeroConfig: true,
    config: [
      { key: "target", label: "Default target language", type: "text", default: "English" },
    ],
    actions: [
      { id: "run", label: "Translate", inputs: [
        { key: "text", label: "Text", type: "textarea", required: true },
        { key: "to",   label: "Target language", type: "text", required: true } ] },
    ],
  },
  {
    slug: "researcher",
    kind: "skill",
    name: "Web Researcher",
    tagline: "Search + synthesize",
    description: "Search the web and summarize results into a briefing.",
    category: "Research",
    icon: "🧠",
    color: "#f59e0b",
    zeroConfig: true,
    config: [],
    actions: [
      { id: "run", label: "Research a topic", inputs: [
        { key: "topic", label: "Topic", type: "text", required: true } ] },
    ],
  },
  {
    slug: "notes-search",
    kind: "skill",
    name: "Notes Search",
    tagline: "Semantic search over your notes",
    description: "Vector search across your notes using embeddings. Auto-indexes notes in the background. The agent can call this to recall things you've written.",
    category: "Research",
    icon: "🔍",
    color: "#fbbf24",
    zeroConfig: true,
    config: [
      { key: "limit", label: "Default max results", type: "text", default: "5" },
      { key: "rerank", label: "Cross-encoder rerank (true/false) — needs a Cohere/Voyage/Jina key OR uses your chat LLM as judge", type: "text", default: "false" },
      { key: "candidateK", label: "Reranker candidate pool size (0 = auto, max 100)", type: "text", default: "0" },
    ],
    actions: [
      { id: "search", label: "Search notes",
        description: "Returns top matching note chunks ranked by semantic similarity. Set rerank=true to add a cross-encoder pass for higher precision.",
        inputs: [
          { key: "query", label: "Query", type: "text", required: true },
          { key: "limit", label: "Max results", type: "text" },
          { key: "rerank", label: "Rerank top results", type: "text", default: "false" },
        ] },
      { id: "reindex", label: "Reindex all notes",
        description: "Drop and rebuild embeddings for every note (use after switching providers).",
        inputs: [] },
    ],
  },
  {
    slug: "code-reviewer",
    kind: "skill",
    name: "Code Reviewer",
    tagline: "Spot bugs, style, perf",
    description: "Reviews pasted code for bugs, style, perf, and security.",
    category: "Developer",
    icon: "🧐",
    color: "#22d3ee",
    zeroConfig: true,
    config: [],
    actions: [
      { id: "run", label: "Review code", inputs: [
        { key: "code", label: "Code", type: "textarea", required: true },
        { key: "lang", label: "Language", type: "text", default: "auto" } ] },
    ],
  },

  // ─────────────── TOOLS ───────────────
  {
    slug: "voice",
    kind: "tool",
    name: "Voice",
    tagline: "Speech in/out via phone or browser",
    description: "Voice input/output. On the phone (via Termux MCP) uses termux-microphone-record + termux-speech-to-text + termux-tts-speak. In the browser falls back to the Web Speech API.",
    category: "Device",
    icon: "🎙️",
    color: "#22d3ee",
    zeroConfig: true,
    config: [
      { key: "ttsRate", label: "TTS rate (0.5 - 2.0)", type: "text", default: "1.0" },
      { key: "lang", label: "Language code", type: "text", default: "en-US" },
      { key: "recordSecondsMax", label: "Max record seconds", type: "text", default: "30" },
      { key: "vad", label: "Voice activity detection (auto-stop on silence)", type: "text", default: "true" },
      { key: "vadSilenceMs", label: "Silence ms before auto-stop", type: "text", default: "1500" },
      { key: "vadThreshold", label: "Silence threshold % (0.1 - 20)", type: "text", default: "2" },
    ],
    actions: [
      { id: "speak", label: "Speak text on device",
        description: "Plays the text through the device speaker via TTS.",
        inputs: [ { key: "text", label: "Text", type: "textarea", required: true } ] },
      { id: "listen", label: "Record + transcribe",
        description: "Records from the device microphone and returns the transcribed text. With VAD enabled it auto-stops when you stop speaking.",
        inputs: [
          { key: "seconds", label: "Max seconds to record", type: "text", default: "8" },
          { key: "vad", label: "VAD on (true/false)", type: "text", default: "true" },
          { key: "silenceMs", label: "Silence ms before stop", type: "text", default: "1500" },
        ] },
    ],
  },
  {
    slug: "termux",
    kind: "tool",
    name: "Termux MCP",
    tagline: "Run shell on your Android phone",
    description: "Run commands on your phone via an MCP bridge in Termux. NationAgent can auto-launch Termux on the device.",
    category: "Device",
    icon: "📱",
    color: "#0f9d58",
    docsUrl: "/settings#termux",
    config: [
      { key: "url",   label: "MCP bridge URL", type: "url", required: true, placeholder: "http://192.168.1.42:8080" },
      { key: "token", label: "Shared token",   type: "password", required: true, secret: true },
    ],
    actions: [
      { id: "exec", label: "Run shell command", inputs: [
        { key: "command", label: "Command", type: "text", required: true } ] },
      { id: "open", label: "Open Termux on device", inputs: [] },
    ],
  },
  {
    slug: "shell-local",
    kind: "tool",
    name: "Local Shell",
    tagline: "Sandboxed local commands",
    description: "Execute shell commands on the machine running NationAgent.",
    category: "Device",
    icon: "💻",
    color: "#262626",
    zeroConfig: true,
    config: [
      { key: "unrestricted", label: "Disable allow-list (dangerous)", type: "boolean", default: false },
    ],
    actions: [
      { id: "exec", label: "Run command", inputs: [
        { key: "command", label: "Command", type: "text", required: true } ] },
    ],
  },
  {
    slug: "http",
    kind: "tool",
    name: "HTTP Fetch",
    tagline: "Make HTTP requests",
    description: "GET/POST any URL and return the response.",
    category: "Utility",
    icon: "🌍",
    color: "#0ea5e9",
    zeroConfig: true,
    config: [],
    actions: [
      { id: "fetch", label: "Fetch URL", inputs: [
        { key: "url", label: "URL", type: "url", required: true },
        { key: "method", label: "Method", type: "select", default: "GET",
          options: ["GET", "POST", "PUT", "DELETE", "PATCH"].map(v => ({ value: v, label: v })) },
        { key: "body", label: "Body (JSON)", type: "textarea" } ] },
    ],
  },
  {
    slug: "cron",
    kind: "tool",
    name: "Scheduler",
    tagline: "Cron-style triggers for automations",
    description: "Built-in scheduler that fires your automations on a cron expression.",
    category: "Automation",
    icon: "⏱️",
    color: "#a78bfa",
    zeroConfig: true,
    config: [],
    actions: [],
  },
];

export function getEntry(slug: string) {
  return CATALOG.find(c => c.slug === slug);
}
