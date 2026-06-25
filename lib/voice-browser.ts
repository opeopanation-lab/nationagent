"use client";
// Browser-side voice helpers using the Web Speech API. Falls back gracefully
// when the API isn't available (Firefox without flags, some mobile browsers).

declare global {
  interface Window {
    SpeechRecognition?: any;
    webkitSpeechRecognition?: any;
  }
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === "undefined") return false;
  return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function isSpeechSynthesisSupported(): boolean {
  if (typeof window === "undefined") return false;
  return "speechSynthesis" in window;
}

export interface RecognitionHandle {
  stop: () => void;
}

export function startRecognition(opts: {
  lang?: string;
  onPartial?: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (err: string) => void;
  onEnd?: () => void;
  /** Voice activity detection: auto-stop after `silenceMs` ms below `threshold` RMS. Defaults: enabled, 1500ms, 0.015. */
  vad?: boolean;
  silenceMs?: number;
  /** RMS threshold in 0..1 range. Typical room noise ~0.005, soft speech ~0.02, normal speech 0.05+. */
  threshold?: number;
  /** Maximum total listen time in ms (hard cap). Defaults 30000. */
  maxMs?: number;
  /** Reports live RMS level [0..1] ~10x/s for UI VU meters. */
  onLevel?: (rms: number) => void;
}): RecognitionHandle {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Ctor) {
    opts.onError?.("Speech recognition not available in this browser. Install Termux MCP for phone STT.");
    return { stop: () => {} };
  }
  const rec = new Ctor();
  rec.lang = opts.lang || "en-US";
  rec.continuous = false;
  rec.interimResults = true;
  rec.maxAlternatives = 1;

  let finalTranscript = "";
  let stopped = false;
  const vad = opts.vad !== false; // default on
  const silenceMs = Math.max(300, opts.silenceMs ?? 1500);
  const threshold = Math.max(0.001, opts.threshold ?? 0.015);
  const maxMs = Math.max(1000, opts.maxMs ?? 30000);
  const startedAt = Date.now();

  // VAD setup — runs alongside SpeechRecognition. The browser's own STT will
  // also end on its internal silence detector, but it's slow and inconsistent;
  // we trigger rec.stop() ourselves as soon as our RMS-based VAD fires.
  let vadCleanup: (() => void) | null = null;
  let lastVoiceAt = Date.now();
  let maxTimer: any = null;
  let vadTimer: any = null;

  function doStop() {
    if (stopped) return;
    stopped = true;
    try { rec.stop(); } catch {}
    if (vadCleanup) try { vadCleanup(); } catch {}
    if (maxTimer) clearTimeout(maxTimer);
    if (vadTimer) clearInterval(vadTimer);
  }

  async function startVad() {
    if (!vad) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return; // permission denied: rely on the browser's built-in end-on-silence
    }
    const AC: typeof AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AC) { stream.getTracks().forEach((t) => t.stop()); return; }
    const ctx = new AC();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    vadTimer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      opts.onLevel?.(rms);
      if (rms >= threshold) lastVoiceAt = Date.now();
      else if (Date.now() - lastVoiceAt >= silenceMs) doStop();
    }, 100);
    vadCleanup = () => {
      stream.getTracks().forEach((t) => t.stop());
      try { ctx.close(); } catch {}
    };
  }

  maxTimer = setTimeout(() => doStop(), maxMs);

  rec.onresult = (e: any) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) finalTranscript += t;
      else interim += t;
    }
    if (interim) {
      lastVoiceAt = Date.now(); // text arrived → still talking
      opts.onPartial?.(interim);
    }
  };
  rec.onerror = (e: any) => opts.onError?.(e?.error || "recognition error");
  rec.onend = () => {
    if (vadCleanup) try { vadCleanup(); } catch {}
    if (maxTimer) clearTimeout(maxTimer);
    if (vadTimer) clearInterval(vadTimer);
    if (finalTranscript.trim()) opts.onFinal(finalTranscript.trim());
    opts.onEnd?.();
    void startedAt; // reserved for future telemetry
  };
  rec.start();
  void startVad();
  return { stop: () => doStop() };
}

let currentUtterance: SpeechSynthesisUtterance | null = null;

export function speak(text: string, opts: { lang?: string; rate?: number } = {}) {
  if (!isSpeechSynthesisSupported()) return false;
  cancelSpeech();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = opts.lang || "en-US";
  u.rate = opts.rate ?? 1.0;
  currentUtterance = u;
  window.speechSynthesis.speak(u);
  return true;
}

export function cancelSpeech() {
  if (!isSpeechSynthesisSupported()) return;
  try { window.speechSynthesis.cancel(); } catch {}
  currentUtterance = null;
}

export function isSpeaking(): boolean {
  if (!isSpeechSynthesisSupported()) return false;
  return window.speechSynthesis.speaking || window.speechSynthesis.pending;
}
