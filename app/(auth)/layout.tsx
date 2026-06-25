export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen grid lg:grid-cols-2">
      <div className="hidden lg:flex relative overflow-hidden items-center justify-center bg-gradient-to-br from-[#1b1530] via-[#0a0a0b] to-[#0e1a2a] p-12">
        <div className="absolute -top-32 -left-32 w-96 h-96 rounded-full bg-brand/30 blur-3xl" />
        <div className="absolute -bottom-32 -right-32 w-96 h-96 rounded-full bg-cyan-500/20 blur-3xl" />
        <div className="relative max-w-md">
          <h1 className="text-4xl font-semibold tracking-tight leading-tight">Your personal AI operator.</h1>
          <p className="mt-4 text-muted">
            NationAgent runs tasks, automates routines, chats with any model, and executes shell on your machine or your phone via Termux MCP.
          </p>
          <ul className="mt-8 space-y-3 text-sm text-ink/80">
            <li>• Bring any provider — OpenRouter, OpenAI, Anthropic, Groq, Ollama</li>
            <li>• Paste a key → provider auto-detects, models auto-load</li>
            <li>• Schedule shell jobs locally or on your phone</li>
            <li>• Clean, fast, dark by default</li>
          </ul>
        </div>
      </div>
      <div className="flex items-center justify-center p-6">{children}</div>
    </div>
  );
}
