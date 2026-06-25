// Helpers to launch Termux automatically.

/**
 * Android intent URL that opens Termux. When clicked on a phone, the OS opens Termux directly.
 * If `command` is provided AND the user has Termux:Tasker installed and the script is allowed
 * in ~/.termux/tasker, it will execute that script. Otherwise it just opens the app.
 */
export function termuxIntentUrl(opts?: { script?: string; args?: string }) {
  // Base: launch the main TermuxActivity.
  // intent:// scheme is the safest cross-Android way to launch a specific package.
  const base = "intent://#Intent;scheme=android-app;package=com.termux;component=com.termux/.app.TermuxActivity;end";
  if (!opts?.script) return base;
  // RUN_COMMAND intent (executed by Termux:Tasker / RUN_COMMAND service)
  const params = new URLSearchParams({
    "com.termux.RUN_COMMAND_PATH": `/data/data/com.termux/files/home/.termux/tasker/${opts.script}`,
    "com.termux.RUN_COMMAND_BACKGROUND": "false",
  });
  if (opts.args) params.set("com.termux.RUN_COMMAND_ARGUMENTS", opts.args);
  return `intent://#Intent;action=com.termux.RUN_COMMAND;package=com.termux;component=com.termux/com.termux.app.RunCommandService;${[...params].map(([k,v])=>`S.${k}=${encodeURIComponent(v)}`).join(";")};end`;
}

/** Google Play fallback if Termux isn't installed */
export const TERMUX_FDROID_URL = "https://f-droid.org/packages/com.termux/";

/** Try to launch Termux on the host running NationAgent via ADB (when configured). */
export async function adbLaunchTermux(): Promise<{ ok: boolean; message: string }> {
  const adbHost = process.env.ADB_HOST;
  if (!adbHost) return { ok: false, message: "ADB_HOST not configured" };
  // Best-effort exec via local `adb` binary connected to the phone (USB or wireless)
  const { spawn } = await import("child_process");
  return await new Promise((resolve) => {
    const child = spawn("adb", ["-s", adbHost, "shell", "am", "start", "-n", "com.termux/.app.TermuxActivity"]);
    let out = ""; let err = "";
    child.stdout.on("data", d => out += d);
    child.stderr.on("data", d => err += d);
    child.on("close", code => resolve({ ok: code === 0, message: code === 0 ? out.trim() || "Launched" : (err.trim() || `exit ${code}`) }));
    child.on("error", e => resolve({ ok: false, message: String(e?.message || e) }));
  });
}
