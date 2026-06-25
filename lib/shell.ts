// Local sandboxed shell executor + Termux MCP client.
import { spawn } from "child_process";
import { db } from "./db";
import { decrypt } from "./crypto";
import { env } from "./env";
import { logger } from "./logger";

const DEFAULT_ALLOW = [
  "ls", "pwd", "echo", "cat", "head", "tail", "wc", "grep", "find",
  "uname", "uptime", "df", "free", "date", "whoami", "id", "ps",
  "node", "npm", "python", "python3", "git", "which", "env", "hostname",
];

export interface ShellResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  source: "local" | "termux";
}

const MAX_OUTPUT = 200_000;

export async function runLocal(command: string, opts?: { cwd?: string; timeoutMs?: number }): Promise<ShellResult> {
  const started = Date.now();
  if (typeof command !== "string" || !command.trim()) {
    return { stdout: "", stderr: "command is required", exitCode: 1, durationMs: 0, source: "local" };
  }
  const head = command.trim().split(/\s+/)[0];
  if (!env.SHELL_ALLOW_UNRESTRICTED && !DEFAULT_ALLOW.includes(head)) {
    return {
      stdout: "",
      stderr: `nationagent: command "${head}" is not in the allow-list. Set SHELL_ALLOW_UNRESTRICTED=true to disable the sandbox.`,
      exitCode: 126,
      durationMs: Date.now() - started,
      source: "local",
    };
  }
  const timeoutMs = opts?.timeoutMs ?? env.SHELL_TIMEOUT_MS;
  return await new Promise<ShellResult>((resolve) => {
    const child = spawn("/bin/sh", ["-c", command], { cwd: opts?.cwd || process.cwd() });
    let stdout = ""; let stderr = ""; let killed = false;
    const t = setTimeout(() => { killed = true; child.kill("SIGKILL"); }, timeoutMs);
    child.stdout.on("data", (d) => {
      if (stdout.length < MAX_OUTPUT) stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < MAX_OUTPUT) stderr += d.toString();
    });
    child.on("close", (code) => {
      clearTimeout(t);
      resolve({
        stdout: stdout.slice(0, MAX_OUTPUT),
        stderr: (killed ? `\n[killed: exceeded ${timeoutMs}ms]` : "") + stderr.slice(0, MAX_OUTPUT),
        exitCode: code ?? -1,
        durationMs: Date.now() - started,
        source: "local",
      });
    });
    child.on("error", (e) => {
      clearTimeout(t);
      resolve({ stdout: "", stderr: String(e?.message || e), exitCode: 1, durationMs: Date.now() - started, source: "local" });
    });
  });
}

/**
 * Termux MCP client. Looks up the user-installed "termux" connector configuration.
 * Falls back to TERMUX_MCP_URL / TERMUX_MCP_TOKEN env if the per-user install isn't present
 * (useful for single-user deployments).
 */
async function getTermuxConfig(userId?: string): Promise<{ url: string; token: string } | null> {
  if (userId) {
    const inst = await db.connectorInstall.findUnique({ where: { userId_slug: { userId, slug: "termux" } } });
    if (inst?.configCipher) {
      try {
        const cfg = JSON.parse(decrypt(inst.configCipher));
        if (cfg.url) return { url: cfg.url, token: cfg.token || "" };
      } catch (e) { logger.warn({ err: e }, "Failed to decrypt Termux config"); }
    }
  }
  const u = process.env.TERMUX_MCP_URL;
  if (u) return { url: u, token: process.env.TERMUX_MCP_TOKEN || "" };
  return null;
}

export async function runTermux(command: string, userId?: string): Promise<ShellResult> {
  const started = Date.now();
  const cfg = await getTermuxConfig(userId);
  if (!cfg) {
    return {
      stdout: "",
      stderr: "Termux MCP not configured. Install the Termux MCP app from the App Store and set the bridge URL.",
      exitCode: 127,
      durationMs: Date.now() - started,
      source: "termux",
    };
  }
  try {
    const ctl = new AbortController();
    const timeout = setTimeout(() => ctl.abort(), 30_000);
    const r = await fetch(cfg.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: { name: "shell.exec", arguments: { command } },
      }),
      signal: ctl.signal,
    });
    clearTimeout(timeout);
    if (!r.ok) throw new Error(`MCP ${r.status}: ${await r.text()}`);
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || "MCP error");
    const result = j.result || {};
    return {
      stdout: String(result.stdout ?? result.content?.[0]?.text ?? "").slice(0, MAX_OUTPUT),
      stderr: String(result.stderr ?? "").slice(0, MAX_OUTPUT),
      exitCode: Number(result.exitCode ?? 0),
      durationMs: Date.now() - started,
      source: "termux",
    };
  } catch (e: any) {
    return {
      stdout: "",
      stderr: e?.name === "AbortError" ? "Termux MCP request timed out (30s)" : String(e?.message || e),
      exitCode: 1,
      durationMs: Date.now() - started,
      source: "termux",
    };
  }
}

export async function runShell(target: "local" | "termux", command: string, userId?: string): Promise<ShellResult> {
  return target === "termux" ? await runTermux(command, userId) : await runLocal(command);
}
