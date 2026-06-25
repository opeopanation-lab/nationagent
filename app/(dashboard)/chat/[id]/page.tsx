"use client";
import useSWR from "swr";
import { useState, useRef, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Send, Loader2, ArrowLeft, Bot, User as UserIcon, Settings2, Wrench, CheckCircle2, AlertCircle, ChevronRight, Mic, MicOff, Volume2, VolumeX } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { fetcher, api, ApiError } from "@/lib/client";
import { Modal } from "@/components/Modal";
import { Markdown } from "@/components/Markdown";
import { isSpeechRecognitionSupported, isSpeechSynthesisSupported, startRecognition, speak, cancelSpeech, type RecognitionHandle } from "@/lib/voice-browser";

type Msg = { id: string; role: string; content: string; createdAt: string };
type Chat = { id: string; title: string; model: string; messages: Msg[] };

interface ToolEvent {
  id: string;
  name: string;
  args: any;
  result?: { ok: boolean; output: any; error?: string; ms: number };
}

interface StreamingState {
  text: string;
  tools: ToolEvent[];
  done: boolean;
}

async function getCsrfToken(): Promise<string> {
  const m = document.cookie.match(/(?:^|;\s*)na_csrf=([a-f0-9]{64})/);
  if (m) return m[1];
  const r = await fetch("/api/auth/csrf", { credentials: "same-origin" });
  return (await r.json()).token;
}

export default function ChatThread({ params }: { params: { id: string } }) {
  const router = useRouter();
  const { data, mutate, isLoading } = useSWR<{ chat: Chat }>(`/api/chats/${params.id}`, fetcher);
  const { data: modelsAll } = useSWR<{ providers: any[] }>("/api/models", fetcher);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [streaming, setStreaming] = useState<StreamingState | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [provFilter, setProvFilter] = useState("openrouter");
  const { data: provModels } = useSWR<{ models: string[] }>(settingsOpen ? `/api/models?provider=${provFilter}` : null, fetcher);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const chat = data?.chat;
  const visibleMsgs = useMemo(
    () => chat?.messages.filter(m => m.role !== "system") || [],
    [chat]
  );

  // Voice state
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [micLevel, setMicLevel] = useState(0); // 0..1 RMS for VU meter
  const recHandle = useRef<RecognitionHandle | null>(null);
  const lastSpokenId = useRef<string | null>(null);
  const sttSupported = typeof window !== "undefined" && isSpeechRecognitionSupported();
  const ttsSupported = typeof window !== "undefined" && isSpeechSynthesisSupported();

  // Persist voice preferences
  useEffect(() => {
    if (typeof window === "undefined") return;
    const v = localStorage.getItem("na_auto_speak");
    if (v === "true") setAutoSpeak(true);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    localStorage.setItem("na_auto_speak", String(autoSpeak));
    if (!autoSpeak) cancelSpeech();
  }, [autoSpeak]);

  // Auto-speak newest assistant message (only when stream completes — not while streaming)
  useEffect(() => {
    if (!autoSpeak || !ttsSupported || streaming) return;
    const last = visibleMsgs[visibleMsgs.length - 1];
    if (!last || last.role !== "assistant") return;
    if (lastSpokenId.current === last.id) return;
    lastSpokenId.current = last.id;
    // Strip markdown for cleaner TTS
    const plain = last.content
      .replace(/```[\s\S]*?```/g, " ")           // drop code blocks
      .replace(/<details[\s\S]*?<\/details>/g, " ") // drop tool traces
      .replace(/[#*_`>|~]/g, "")
      .replace(/\[(.*?)\]\(.*?\)/g, "$1")
      .slice(0, 3000);
    speak(plain);
  }, [visibleMsgs.length, streaming, autoSpeak, ttsSupported, visibleMsgs]);

  function toggleMic() {
    if (listening) {
      recHandle.current?.stop();
      setListening(false);
      setInterim("");
      return;
    }
    if (!sttSupported) {
      toast.error("Speech recognition not available in this browser. Install Voice + Termux MCP from the App Store for phone STT.");
      return;
    }
    setListening(true);
    setInterim("");
    cancelSpeech(); // stop TTS while user is speaking
    recHandle.current = startRecognition({
      vad: true,
      silenceMs: 1500,
      maxMs: 30000,
      onLevel: (rms) => setMicLevel(rms),
      onPartial: (t) => setInterim(t),
      onFinal: (t) => {
        setInput((cur) => (cur ? cur + " " : "") + t);
        setInterim("");
      },
      onEnd: () => { setListening(false); setInterim(""); setMicLevel(0); },
      onError: (err) => {
        if (err !== "aborted" && err !== "no-speech") toast.error(`Mic: ${err}`);
        setListening(false);
        setInterim("");
        setMicLevel(0);
      },
    });
  }

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [visibleMsgs.length, streaming?.text, streaming?.tools.length]);

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const c = input.trim();
    if (!c || !chat || sending) return;
    setSending(true);
    const tmpU: Msg = { id: `tmp-u-${Date.now()}`, role: "user", content: c, createdAt: new Date().toISOString() };
    mutate({ chat: { ...chat, messages: [...chat.messages, tmpU] } }, false);
    setInput("");
    setStreaming({ text: "", tools: [], done: false });

    const ctl = new AbortController();
    abortRef.current = ctl;
    try {
      const token = await getCsrfToken();
      const r = await fetch(`/api/chats/${chat.id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": token },
        body: JSON.stringify({ content: c }),
        signal: ctl.signal,
        credentials: "same-origin",
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({ error: r.statusText }));
        throw new ApiError(r.status, err.error || r.statusText, err.code);
      }
      if (!r.body) throw new Error("No stream body");

      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let acc: StreamingState = { text: "", tools: [], done: false };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith("data:")) continue;
          let evt: any;
          try { evt = JSON.parse(line.slice(5).trim()); } catch { continue; }

          if (evt.type === "token") {
            acc = { ...acc, text: acc.text + evt.text };
          } else if (evt.type === "tool_call") {
            acc = { ...acc, tools: [...acc.tools, { id: evt.id, name: evt.name, args: evt.args }] };
          } else if (evt.type === "tool_result") {
            acc = {
              ...acc,
              tools: acc.tools.map(t => t.id === evt.id ? { ...t, result: { ok: evt.ok, output: evt.output, error: evt.error, ms: evt.ms } } : t),
            };
          } else if (evt.type === "done") {
            acc = { ...acc, text: evt.finalText || acc.text, done: true };
          } else if (evt.type === "error") {
            toast.error(evt.message);
            acc = { ...acc, done: true };
          }
          setStreaming({ ...acc });
        }
      }
      // Refresh persisted history (server saved the final message)
      await mutate();
      setStreaming(null);
    } catch (e: any) {
      if (e?.name !== "AbortError") {
        const msg = e instanceof ApiError && e.code === "PROVIDER_KEY_MISSING"
          ? "Add a model API key in Settings → Models & Keys first."
          : (e?.message || String(e));
        toast.error(msg);
      }
      mutate();
      setStreaming(null);
    } finally {
      setSending(false);
      abortRef.current = null;
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  async function changeModel(m: string) {
    if (!chat) return;
    mutate({ chat: { ...chat, model: m } }, false);
    try { await api(`/api/chats/${chat.id}`, { method: "PATCH", body: { model: m } }); mutate(); toast.success("Model updated"); }
    catch (e: any) { toast.error(e.message); mutate(); }
  }

  if (isLoading || !chat) {
    return <div className="space-y-3"><div className="skeleton h-10 w-1/3" />{[...Array(4)].map((_, i) => <div key={i} className="skeleton h-16" />)}</div>;
  }

  return (
    <div className="flex flex-col h-[calc(100vh-7rem)]">
      <div className="flex items-center justify-between mb-3 gap-2">
        <button className="btn-ghost" onClick={() => router.push("/chat")}><ArrowLeft className="w-4 h-4" /> <span className="hidden sm:inline">Back</span></button>
        <div className="text-center min-w-0 flex-1 px-3">
          <div className="font-medium truncate">{chat.title}</div>
          <div className="text-xs text-muted truncate">{chat.model}</div>
        </div>
        <button className="btn" onClick={() => setSettingsOpen(true)}><Settings2 className="w-4 h-4" /> <span className="hidden sm:inline">Model</span></button>
      </div>

      <div className="flex-1 overflow-y-auto space-y-4 pr-1">
        {visibleMsgs.length === 0 && !streaming && (
          <div className="text-center text-muted py-12">
            <Bot className="w-8 h-8 mx-auto mb-2" />
            <p>Say hi to your agent. Installed App Store apps become tools the agent can call.</p>
          </div>
        )}
        {visibleMsgs.map(m => <MessageBubble key={m.id} message={m} />)}
        {streaming && (
          <StreamingBubble state={streaming} />
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={send} className="mt-3 card p-2 flex items-end gap-2">
        {(sttSupported || ttsSupported) && (
          <button
            type="button"
            onClick={toggleMic}
            disabled={sending || !sttSupported}
            title={sttSupported ? (listening ? "Stop listening" : "Hold to talk") : "Not supported in this browser"}
            className={cn(
              "btn shrink-0",
              listening && "bg-err text-white border-transparent animate-pulse-soft"
            )}
            aria-label={listening ? "Stop recording" : "Start recording"}
          >
            {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
        )}
        <div className="flex-1 relative">
          <textarea className="textarea resize-none min-h-[44px] max-h-40 w-full" rows={1} maxLength={50000}
            value={input + (interim ? (input ? " " : "") + interim : "")}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder={listening ? "Listening…" : "Message your agent…"}
            disabled={sending} />
          {interim && (
            <div className="absolute bottom-1 right-2 text-[10px] text-brand italic pointer-events-none">listening…</div>
          )}
          {listening && (
            <div className="absolute bottom-1 left-2 flex items-end gap-0.5 h-3 pointer-events-none" aria-hidden>
              {[0.05, 0.15, 0.3, 0.5, 0.75].map((t, i) => (
                <span key={i}
                  className={cn("w-0.5 rounded-sm transition-all duration-75",
                    micLevel >= t ? "bg-brand" : "bg-fg/15")}
                  style={{ height: `${4 + i * 2}px` }} />
              ))}
            </div>
          )}
        </div>
        {ttsSupported && (
          <button
            type="button"
            onClick={() => { setAutoSpeak(v => !v); if (autoSpeak) cancelSpeech(); }}
            title={autoSpeak ? "Auto-speak: ON — click to disable" : "Auto-speak replies"}
            className={cn("btn shrink-0", autoSpeak && "text-brand border-brand/40")}
            aria-label="Toggle auto speak"
          >
            {autoSpeak ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
        )}
        {sending ? (
          <button type="button" className="btn-danger" onClick={stop} aria-label="Stop">
            <span className="w-3 h-3 bg-current rounded-sm" />
          </button>
        ) : (
          <button className="btn-primary" disabled={!input.trim()} aria-label="Send">
            <Send className="w-4 h-4" />
          </button>
        )}
      </form>
      <div className="text-[10px] text-muted text-center mt-1 flex items-center justify-center gap-3 flex-wrap">
        <span><span className="kbd">Enter</span> to send · <span className="kbd">Shift+Enter</span> for newline</span>
        {sttSupported && <span>· 🎙️ click mic to dictate</span>}
        {ttsSupported && <span>· 🔊 auto-speak {autoSpeak ? "on" : "off"}</span>}
      </div>

      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Pick a model"
        footer={<button className="btn" onClick={() => setSettingsOpen(false)}>Close</button>}>
        <div className="flex gap-1 p-1 bg-panel2 border border-border rounded-lg mb-3 flex-wrap">
          {modelsAll?.providers?.map((p: any) => (
            <button key={p.id} onClick={() => setProvFilter(p.id)}
              className={cn("px-2.5 py-1 rounded-md text-xs", provFilter === p.id ? "bg-brand text-brand-fg" : "text-muted hover:text-ink")}>
              {p.label}{p.hasKey ? " ✓" : ""}
            </button>
          ))}
        </div>
        <div className="max-h-72 overflow-y-auto space-y-1">
          {(provModels?.models || []).map(m => {
            const full = `${provFilter}/${m}`;
            return (
              <button key={m} onClick={() => { changeModel(full); setSettingsOpen(false); }}
                className={cn("w-full text-left px-3 py-2 rounded-lg text-sm font-mono hover:bg-panel2 border break-all",
                  chat.model === full ? "border-brand bg-brand-soft" : "border-transparent")}>
                {m}
              </button>
            );
          })}
        </div>
      </Modal>
    </div>
  );
}

function MessageBubble({ message }: { message: Msg }) {
  const isUser = message.role === "user";
  return (
    <div className={cn("flex gap-3 animate-fade-in", isUser && "justify-end")}>
      {!isUser && <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-brand to-cyan-400 grid place-items-center shrink-0"><Bot className="w-4 h-4 text-black" /></div>}
      <div className={cn(
        "max-w-[85%] rounded-2xl px-4 py-2.5 leading-relaxed text-sm break-words min-w-0",
        isUser
          ? "bg-brand text-brand-fg rounded-br-sm whitespace-pre-wrap"
          : "bg-panel border border-border rounded-bl-sm"
      )}>
        {isUser
          ? message.content
          : <Markdown>{message.content}</Markdown>}
      </div>
      {isUser && <div className="w-8 h-8 rounded-lg bg-panel2 border border-border grid place-items-center shrink-0"><UserIcon className="w-4 h-4 text-muted" /></div>}
    </div>
  );
}

function StreamingBubble({ state }: { state: StreamingState }) {
  return (
    <div className="flex gap-3 animate-fade-in">
      <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-brand to-cyan-400 grid place-items-center shrink-0"><Bot className="w-4 h-4 text-black" /></div>
      <div className="max-w-[85%] space-y-2 min-w-0 flex-1">
        {state.tools.map(t => <ToolCallCard key={t.id} tool={t} />)}
        {(state.text || !state.done) && (
          <div className="bg-panel border border-border rounded-2xl rounded-bl-sm px-4 py-2.5 text-sm leading-relaxed break-words min-w-0">
            {state.text && <Markdown streaming={!state.done}>{state.text}</Markdown>}
            {!state.done && <span className="inline-block w-2 h-3 bg-brand ml-0.5 animate-pulse-soft align-middle" />}
          </div>
        )}
        {!state.done && state.text === "" && state.tools.every(t => t.result) && (
          <div className="bg-panel border border-border rounded-2xl rounded-bl-sm px-4 py-3 flex gap-1">
            <span className="w-1.5 h-1.5 bg-muted rounded-full animate-pulse-soft" />
            <span className="w-1.5 h-1.5 bg-muted rounded-full animate-pulse-soft" style={{ animationDelay: "150ms" }} />
            <span className="w-1.5 h-1.5 bg-muted rounded-full animate-pulse-soft" style={{ animationDelay: "300ms" }} />
          </div>
        )}
      </div>
    </div>
  );
}

function ToolCallCard({ tool }: { tool: ToolEvent }) {
  const [open, setOpen] = useState(false);
  const pending = !tool.result;
  const ok = tool.result?.ok;
  return (
    <div className={cn(
      "card overflow-hidden text-xs animate-fade-in",
      pending ? "border-brand/40 bg-brand/5" : ok ? "border-ok/30" : "border-err/30"
    )}>
      <button onClick={() => setOpen(o => !o)} className="w-full px-3 py-2 flex items-center gap-2 hover:bg-panel2/50">
        {pending ? <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" />
          : ok ? <CheckCircle2 className="w-3.5 h-3.5 text-ok" />
          : <AlertCircle className="w-3.5 h-3.5 text-err" />}
        <Wrench className="w-3 h-3 text-muted" />
        <span className="font-mono text-xs truncate flex-1 text-left">{tool.name.replace("__", " · ")}</span>
        {tool.result && <span className="text-[10px] text-muted">{tool.result.ms}ms</span>}
        <ChevronRight className={cn("w-3 h-3 text-muted transition", open && "rotate-90")} />
      </button>
      {open && (
        <div className="border-t border-border bg-panel2/30 p-3 space-y-2">
          {Object.keys(tool.args || {}).length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted mb-1">Input</div>
              <pre className="font-mono text-[11px] whitespace-pre-wrap break-words max-h-32 overflow-auto bg-bg/50 rounded p-2">{JSON.stringify(tool.args, null, 2)}</pre>
            </div>
          )}
          {tool.result && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted mb-1">{ok ? "Output" : "Error"}</div>
              <pre className={cn("font-mono text-[11px] whitespace-pre-wrap break-words max-h-48 overflow-auto rounded p-2", ok ? "bg-bg/50" : "bg-err/10 text-err")}>
                {ok ? JSON.stringify(tool.result.output, null, 2) : tool.result.error}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
