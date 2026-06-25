# Voice — speech in and out

NationAgent supports voice both in the browser (zero setup) and on Android via Termux MCP (one-time setup).

## Browser (instant)

If your browser supports the Web Speech API (Chrome, Edge, Safari, mobile Chrome/Safari), the chat composer shows:

- 🎙️ **Mic button** — click once to start dictating, click again or wait for silence to stop. Interim text streams into the composer in real time.
- 🔊 **Speaker button** — toggles auto-speak. When on, every assistant reply is read aloud through the device. Markdown is stripped first (no "asterisk asterisk hello asterisk asterisk").

Preferences persist via `localStorage` per browser. The mic button is hidden when STT isn't available; the speaker button is hidden when synthesis isn't available.

## Phone (via Termux MCP)

For higher-quality speech on Android — and for the agent to **call voice as a tool** during an automation or chat — install:

1. **Termux** from F-Droid → `pkg install termux-api`
2. **Termux:API** companion app from F-Droid
3. The MCP bridge from `docs/TERMUX_MCP.md`
4. App Store → install **Termux MCP** with the bridge URL/token
5. App Store → install **Voice** (zero-config)

Test it:

```
App Store → Voice → Run tab → "speak" → text: "Hello from NationAgent"
```

You should hear the message through the phone speaker. The action shells out to:

```sh
termux-tts-speak -r 1.0 -l en-US 'Hello from NationAgent'
```

`listen` action with **Voice Activity Detection (VAD)** enabled (the default) shells out to:

```sh
# 1. Probe for sox
command -v sox >/dev/null 2>&1 && echo yes || echo no
# 2. Record until silence (auto-stops when you stop speaking) — hard cap at maxSec
timeout 12 sox -q -d -r 16000 -c 1 /tmp/na-rec.wav silence 1 0.1 2% 1 1.50 2% trim 0 10
# 3. Measure actual length
sox /tmp/na-rec.wav -n stat 2>&1 | grep "Length" | awk '{print $3}'
# 4. STT
termux-speech-to-text
```

The response now includes `stopReason: "silence" | "max"` so the agent (and the UI) knows whether the user wrapped up naturally or hit the time cap. If `sox` isn't installed (`pkg install sox`), the listener transparently falls back to the legacy fixed-length recording:

```sh
termux-microphone-record -f /tmp/na-rec.wav -l 8
termux-speech-to-text
```

You can force the fixed-length path explicitly by passing `{"vad": false}` to the action or unchecking VAD in the connector config.

### Browser VAD

The browser mic button also runs RMS-based VAD against the live `MediaStream` via `AnalyserNode`. It auto-stops the `SpeechRecognition` instance after **1.5 s of silence below 0.015 RMS** (sensible for typical laptop mics) or **30 s maximum** — whichever comes first. A tiny VU meter in the composer shows live mic level so users can see whether they're being picked up. If the user denies mic permission for the VAD analyser, recognition still ends on the browser's own internal silence detector, just less aggressively.

## Tool calling from the agent

Once installed, the **Voice** tool becomes available to any LLM that supports tool calling. Ask:

> "Read me my open tasks out loud"

The agent will call `tasks` (to list) then `voice.speak` with the formatted result. No additional config.

## Configuration

In App Store → Voice → Configure:

| Field | Default | Purpose |
|---|---|---|
| `ttsRate` | `1.0` | Speech rate (0.5 slow → 2.0 fast) |
| `lang` | `en-US` | BCP-47 language code |
| `recordSecondsMax` | `30` | Hard cap on `listen` recording length |
| `vad` | `true` | Voice activity detection — auto-stop on silence |
| `vadSilenceMs` | `1500` | Silence (ms) required before auto-stop |
| `vadThreshold` | `2` | RMS threshold as % of full-scale (0.1 – 20) |

Per-call overrides on the `listen` action: `vad`, `silenceMs`, `seconds` (= maxSeconds).

## Privacy

- Browser STT runs server-side at Google/Apple/Microsoft (depending on browser). NationAgent never sees the raw audio.
- Termux STT uses Android's on-device recognizer by default. The raw audio file stays on the phone (`/data/data/com.termux/files/usr/tmp/…`).
- Auto-speak is **off by default**; the user must toggle it per chat.
