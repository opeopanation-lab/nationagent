import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { streamChat, ProviderId } from "@/lib/providers";
import { decrypt } from "@/lib/crypto";
import { withApi, NotFoundError, HttpError } from "@/lib/errors";
import { messageCreateSchema } from "@/lib/validation";
import { rateLimitFromRequest } from "@/lib/rate-limit";
import { verifyCsrf } from "@/lib/csrf";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { captureException } from "@/lib/observability";
import { buildToolsForUser, executeTool, toolsSystemAddon } from "@/lib/tools";

function splitModel(m: string): { provider: ProviderId; model: string } {
  const parts = m.split("/");
  const provider = parts[0] as ProviderId;
  const model = parts.slice(1).join("/") || parts[0];
  return { provider, model };
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const POST = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  rateLimitFromRequest(req, "chat", { max: 30, windowMs: 60_000 });
  const u = await requireUser();
  const { content } = messageCreateSchema.parse(await req.json());

  const chat = await db.chat.findFirst({
    where: { id: params.id, userId: u.id },
    include: { messages: { orderBy: { createdAt: "asc" } } },
  });
  if (!chat) throw new NotFoundError();

  await db.message.create({ data: { chatId: chat.id, role: "user", content } });

  const { provider, model } = splitModel(chat.model);
  const stored = await db.apiKey.findFirst({ where: { userId: u.id, provider } });
  const envFallback: Record<string, string | undefined> = {
    openrouter: env.OPENROUTER_API_KEY,
    openai: env.OPENAI_API_KEY,
    anthropic: env.ANTHROPIC_API_KEY,
    groq: env.GROQ_API_KEY,
    ollama: "ollama",
  };
  const key = stored ? decrypt(stored.keyCipher) : envFallback[provider];
  if (!key) {
    throw new HttpError(
      400,
      `No API key configured for "${provider}". Add one in Settings → Models & Keys.`,
      "PROVIDER_KEY_MISSING"
    );
  }

  const tools = await buildToolsForUser(u.id);
  // Augment the system prompt with tool catalog
  const baseSystem = chat.messages.find((m) => m.role === "system")?.content
    || "You are NationAgent, a concise, helpful personal operator.";
  const systemContent = baseSystem + toolsSystemAddon(tools);

  const history = [
    { role: "system", content: systemContent },
    ...chat.messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content },
  ];

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: any) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      let finalText = "";
      const toolEvents: Array<{ id: string; name: string; args: any; result?: any }> = [];

      try {
        const gen = streamChat({
          provider, key, model, messages: history, tools,
          onToolCall: async (id, name, args) => {
            const res = await executeTool(u.id, name, args, tools);
            toolEvents.push({ id, name, args, result: res });
            return res;
          },
        });

        for await (const evt of gen) {
          send(evt);
          if (evt.type === "done") finalText = evt.finalText;
        }
      } catch (e: any) {
        logger.error({ err: e, chatId: chat.id }, "Stream failed");
        captureException(e, { userId: u.id, chatId: chat.id, model: chat.model, kind: "chat_stream" });
        send({ type: "error", message: e?.message || String(e) });
      } finally {
        // Persist the final assistant message with embedded tool trace
        try {
          let body = finalText || "";
          if (toolEvents.length > 0) {
            const trace = toolEvents.map(t => {
              const ok = t.result?.ok ? "✓" : "✗";
              const name = String(t.name || "tool").replace(/__/g, " · ");
              const payload = JSON.stringify(t.result?.ok ? t.result.output : { error: t.result?.error }, null, 2).slice(0, 4000);
              return `\n\n<details><summary>${ok} ${name} (${t.result?.ms ?? "?"}ms)</summary>\n\n\`\`\`json\n${payload}\n\`\`\`\n\n</details>`;
            }).join("");
            body = body + trace;
          }
          if (body) {
            await db.message.create({ data: { chatId: chat.id, role: "assistant", content: body } });
          }
          await db.chat.update({ where: { id: chat.id }, data: { updatedAt: new Date() } });
          if (chat.title === "New chat") {
            const newTitle = content.slice(0, 48).trim() + (content.length > 48 ? "…" : "");
            await db.chat.update({ where: { id: chat.id }, data: { title: newTitle } });
          }
        } catch (e) {
          logger.error({ err: e }, "Persist assistant turn failed");
          captureException(e, { userId: u.id, chatId: chat.id, kind: "chat_persist" });
        }
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
});
