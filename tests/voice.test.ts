import { describe, it, expect, vi } from "vitest";
import { db } from "@/lib/db";
import { encrypt } from "@/lib/crypto";

async function makeUser() {
  return await db.user.create({
    data: { email: `v-${Date.now()}-${Math.random()}@x.com`, name: "V", passwordHash: "x" },
  });
}

async function installVoice(userId: string, cfg: any = {}) {
  return await db.connectorInstall.create({
    data: { userId, slug: "voice", kind: "tool", enabled: true, configCipher: encrypt(JSON.stringify(cfg)) },
  });
}

// Install a fake Termux MCP config so runTermux has a URL to hit
async function installTermux(userId: string) {
  await db.connectorInstall.create({
    data: {
      userId, slug: "termux", kind: "tool", enabled: true,
      configCipher: encrypt(JSON.stringify({ url: "http://fake-mcp.test/rpc", token: "t" })),
    },
  });
}

describe("voice tool - speak", () => {
  it("calls termux-tts-speak with the given text", async () => {
    const u = await makeUser();
    await installVoice(u.id, { ttsRate: 1.2, lang: "en-US" });
    await installTermux(u.id);

    const seenBodies: any[] = [];
    vi.spyOn(global, "fetch").mockImplementation(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      seenBodies.push(body);
      // Simulate Termux MCP returning success
      return new Response(JSON.stringify({
        jsonrpc: "2.0", id: body.id,
        result: { stdout: "", stderr: "", exitCode: 0 },
      }), { status: 200 });
    });

    const { invoke } = await import("@/lib/runtime");
    const r = await invoke(u.id, "voice", "speak", { text: "Hello from NationAgent" });

    expect(r.ok).toBe(true);
    expect(r.output.via).toBe("termux");
    // Verify the command went through MCP and contained the right pieces
    expect(seenBodies.length).toBeGreaterThan(0);
    const cmd = seenBodies[0].params.arguments.command;
    expect(cmd).toContain("termux-tts-speak");
    expect(cmd).toContain("-r 1.2");
    expect(cmd).toContain("-l en-US");
    expect(cmd).toContain("Hello from NationAgent");
  });

  it("rejects empty text", async () => {
    const u = await makeUser();
    await installVoice(u.id);
    await installTermux(u.id);
    const { invoke } = await import("@/lib/runtime");
    const r = await invoke(u.id, "voice", "speak", { text: "" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Missing text/);
  });

  it("propagates Termux MCP errors", async () => {
    const u = await makeUser();
    await installVoice(u.id);
    await installTermux(u.id);
    vi.spyOn(global, "fetch").mockImplementation(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      return new Response(JSON.stringify({
        jsonrpc: "2.0", id: body.id,
        result: { stdout: "", stderr: "TTS engine not installed", exitCode: 1 },
      }), { status: 200 });
    });
    const { invoke } = await import("@/lib/runtime");
    const r = await invoke(u.id, "voice", "speak", { text: "hi" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/TTS engine not installed/);
  });

  it("escapes single quotes in the spoken text", async () => {
    const u = await makeUser();
    await installVoice(u.id);
    await installTermux(u.id);
    const seen: any[] = [];
    vi.spyOn(global, "fetch").mockImplementation(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      seen.push(body);
      return new Response(JSON.stringify({
        jsonrpc: "2.0", id: body.id,
        result: { stdout: "", stderr: "", exitCode: 0 },
      }), { status: 200 });
    });
    const { invoke } = await import("@/lib/runtime");
    await invoke(u.id, "voice", "speak", { text: "it's working" });
    const cmd = seen[0].params.arguments.command;
    // Should not contain raw unescaped quote that would break shell
    expect(cmd).toContain("it'\\''s working");
  });
});

describe("voice tool - listen", () => {
  it("records via termux-microphone-record and returns transcript (vad off)", async () => {
    const u = await makeUser();
    await installVoice(u.id, { recordSecondsMax: 30 });
    await installTermux(u.id);
    const seen: any[] = [];
    let call = 0;
    vi.spyOn(global, "fetch").mockImplementation(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      seen.push(body.params.arguments.command);
      call++;
      // First call: record; second call: STT
      const stdout = call === 1 ? "" : "hello world this is a test";
      return new Response(JSON.stringify({
        jsonrpc: "2.0", id: body.id,
        result: { stdout, stderr: "", exitCode: 0 },
      }), { status: 200 });
    });

    const { invoke } = await import("@/lib/runtime");
    const r = await invoke(u.id, "voice", "listen", { seconds: 5, vad: false });
    expect(r.ok).toBe(true);
    expect(r.output.transcript).toBe("hello world this is a test");
    expect(r.output.seconds).toBe(5);
    expect(seen[0]).toContain("termux-microphone-record");
    expect(seen[1]).toContain("termux-speech-to-text");
  });

  it("uses sox VAD when available and reports stopReason=silence", async () => {
    const u = await makeUser();
    await installVoice(u.id, { recordSecondsMax: 30, vad: true, vadSilenceMs: 1500, vadThreshold: 2 });
    await installTermux(u.id);
    const seen: string[] = [];
    let call = 0;
    vi.spyOn(global, "fetch").mockImplementation(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      const cmd = body.params.arguments.command;
      seen.push(cmd);
      call++;
      // 1: command -v sox => yes
      // 2: sox record with silence filter => exit 0 (silence triggered stop)
      // 3: sox -n stat to read length => "Length (seconds):    3.20"
      // 4: termux-speech-to-text => "hello there"
      let stdout = "";
      if (call === 1) stdout = "yes";
      else if (call === 3) stdout = "3.20";
      else if (call === 4) stdout = "hello there";
      return new Response(JSON.stringify({
        jsonrpc: "2.0", id: body.id,
        result: { stdout, stderr: "", exitCode: 0 },
      }), { status: 200 });
    });
    const { invoke } = await import("@/lib/runtime");
    const r = await invoke(u.id, "voice", "listen", { seconds: 10 });
    expect(r.ok).toBe(true);
    expect(r.output.transcript).toBe("hello there");
    expect(r.output.vad).toBe(true);
    expect(r.output.stopReason).toBe("silence");
    expect(r.output.seconds).toBe(3.2);
    expect(r.output.maxSeconds).toBe(10);
    // The sox record command should include the silence filter args
    expect(seen[1]).toContain("sox -q -d");
    expect(seen[1]).toContain("silence 1 0.1 2%");
    expect(seen[1]).toContain("1 1.50 2%");
    expect(seen[1]).toContain("trim 0 10");
  });

  it("reports stopReason=max when sox hits the timeout", async () => {
    const u = await makeUser();
    await installVoice(u.id, { vad: true });
    await installTermux(u.id);
    let call = 0;
    vi.spyOn(global, "fetch").mockImplementation(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      call++;
      let stdout = ""; let exitCode = 0;
      // 1: sox available, 2: record (timeout = exit 124), 3: stat, 4: STT
      if (call === 1) stdout = "yes";
      else if (call === 2) { exitCode = 124; }
      else if (call === 3) stdout = "8.00";
      else if (call === 4) stdout = "long speech";
      return new Response(JSON.stringify({
        jsonrpc: "2.0", id: body.id,
        result: { stdout, stderr: "", exitCode },
      }), { status: 200 });
    });
    const { invoke } = await import("@/lib/runtime");
    const r = await invoke(u.id, "voice", "listen", { seconds: 8 });
    expect(r.ok).toBe(true);
    expect(r.output.stopReason).toBe("max");
    expect(r.output.seconds).toBe(8);
  });

  it("falls back to fixed-length recording when sox is not installed", async () => {
    const u = await makeUser();
    await installVoice(u.id, { vad: true });
    await installTermux(u.id);
    const seen: string[] = [];
    let call = 0;
    vi.spyOn(global, "fetch").mockImplementation(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      const cmd = body.params.arguments.command;
      seen.push(cmd);
      call++;
      let stdout = "";
      if (call === 1) stdout = "no"; // sox missing
      else if (call === 3) stdout = "fallback transcript";
      return new Response(JSON.stringify({
        jsonrpc: "2.0", id: body.id,
        result: { stdout, stderr: "", exitCode: 0 },
      }), { status: 200 });
    });
    const { invoke } = await import("@/lib/runtime");
    const r = await invoke(u.id, "voice", "listen", { seconds: 4 });
    expect(r.ok).toBe(true);
    expect(r.output.transcript).toBe("fallback transcript");
    expect(r.output.stopReason).toBe("max");
    expect(seen[1]).toContain("termux-microphone-record");
  });

  it("honours vad:false to force fixed-length recording", async () => {
    const u = await makeUser();
    await installVoice(u.id, { vad: true }); // config has vad on
    await installTermux(u.id);
    const seen: string[] = [];
    let call = 0;
    vi.spyOn(global, "fetch").mockImplementation(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      seen.push(body.params.arguments.command);
      call++;
      const stdout = call === 2 ? "fixed" : "";
      return new Response(JSON.stringify({
        jsonrpc: "2.0", id: body.id,
        result: { stdout, stderr: "", exitCode: 0 },
      }), { status: 200 });
    });
    const { invoke } = await import("@/lib/runtime");
    // Input overrides config: vad=false
    const r = await invoke(u.id, "voice", "listen", { seconds: 5, vad: false });
    expect(r.ok).toBe(true);
    expect(r.output.vad).toBe(false);
    expect(r.output.stopReason).toBe("max");
    // The first command should NOT be the sox-detection call - it should jump straight to recording.
    expect(seen[0]).toContain("termux-microphone-record");
    expect(seen[0]).not.toContain("command -v sox");
  });

  it("clamps record seconds to the configured max", async () => {
    const u = await makeUser();
    await installVoice(u.id, { recordSecondsMax: 10 });
    await installTermux(u.id);
    const seen: string[] = [];
    vi.spyOn(global, "fetch").mockImplementation(async (_url: any, init: any) => {
      const body = JSON.parse(init.body);
      seen.push(body.params.arguments.command);
      return new Response(JSON.stringify({
        jsonrpc: "2.0", id: body.id,
        result: { stdout: "", stderr: "", exitCode: 0 },
      }), { status: 200 });
    });
    const { invoke } = await import("@/lib/runtime");
    await invoke(u.id, "voice", "listen", { seconds: 999, vad: false });
    // Should be clamped to 10
    expect(seen[0]).toContain("-l 10");
  });
});
