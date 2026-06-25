# Termux MCP bridge for NationAgent

NationAgent's shell executor speaks a tiny **JSON-RPC 2.0** dialect compatible with the
[Model Context Protocol](https://modelcontextprotocol.io/) tool-call shape. To run
commands on your Android phone, install Termux and run a small Node bridge that exposes
a `shell.exec` tool over HTTP.

## 1. Install Termux

Get **Termux** from F-Droid (the Play Store version is outdated):
<https://f-droid.org/packages/com.termux/>

Then in Termux:

```sh
pkg update && pkg install nodejs git openssh
termux-setup-storage     # optional, if you want access to /sdcard
```

## 2. Drop in the bridge

Create `~/mcp/server.js`:

```js
const http = require("http");
const { spawn } = require("child_process");

const TOKEN = process.env.MCP_TOKEN || "change-me";
const PORT  = Number(process.env.PORT) || 8080;

http.createServer((req, res) => {
  if (req.method !== "POST") return res.writeHead(405).end();
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return res.writeHead(401).end();
  let body = "";
  req.on("data", c => body += c);
  req.on("end", async () => {
    const msg = JSON.parse(body);
    const { id, method, params } = msg;
    if (method === "tools/list") {
      return res.end(JSON.stringify({ jsonrpc: "2.0", id, result: {
        tools: [{ name: "shell.exec", description: "Run a shell command in Termux",
          inputSchema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } }]
      }}));
    }
    if (method === "tools/call" && params?.name === "shell.exec") {
      const cmd = params.arguments?.command || "";
      const child = spawn("/data/data/com.termux/files/usr/bin/sh", ["-c", cmd]);
      let stdout = "", stderr = "";
      child.stdout.on("data", d => stdout += d);
      child.stderr.on("data", d => stderr += d);
      child.on("close", code => {
        res.end(JSON.stringify({ jsonrpc: "2.0", id, result: { stdout, stderr, exitCode: code }}));
      });
      return;
    }
    res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "method not found" }}));
  });
}).listen(PORT, () => console.log(`MCP bridge on :${PORT}`));
```

Run it:

```sh
MCP_TOKEN=supersecret node ~/mcp/server.js
```

## 3. Expose to your laptop

Easiest: SSH reverse tunnel from the phone to your laptop:

```sh
ssh -R 8080:localhost:8080 user@laptop-ip
```

Or use Tailscale / ngrok / Cloudflare Tunnel — whatever you prefer.

## 4. Tell NationAgent about it

In `nationagent/.env`:

```env
TERMUX_MCP_URL="http://localhost:8080"
TERMUX_MCP_TOKEN="supersecret"
```

Restart `npm run dev`. In the **Shell** page, toggle to **Termux** and run:

```sh
termux-battery-status
```

You should see the phone's battery JSON come back.

### Useful Termux commands

- `termux-battery-status` — battery JSON
- `termux-notification -t "hi" -c "from NationAgent"` — send a notification
- `termux-clipboard-get` / `termux-clipboard-set`
- `termux-sms-list -l 5` (requires Termux:API + permission)
- `termux-location -p network` — coarse location
