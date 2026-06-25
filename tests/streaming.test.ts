import { describe, it, expect, vi } from "vitest";
import { streamChat } from "@/lib/providers";

// Helper to build a mock streaming Response from OpenAI-style SSE chunks
function sseResponse(events: string[]) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const e of events) controller.enqueue(encoder.encode(e));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

describe("streamChat - OpenAI flow", () => {
  it("yields tokens and emits done", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(sseResponse([
      'data: {"choices":[{"index":0,"delta":{"content":"Hello"}}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{"content":" world"}}]}\n\n',
      'data: {"choices":[{"index":0,"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ]));
    const events: any[] = [];
    for await (const evt of streamChat({
      provider: "openrouter", key: "test", model: "x",
      messages: [{ role: "user", content: "hi" }],
      tools: [], onToolCall: async () => ({ ok: true, output: {}, ms: 0 }),
    })) events.push(evt);

    const tokens = events.filter(e => e.type === "token").map(e => e.text).join("");
    expect(tokens).toBe("Hello world");
    expect(events.at(-1)).toMatchObject({ type: "done", finalText: "Hello world" });
  });

  it("handles a single tool-call round-trip", async () => {
    const fetchMock = vi.spyOn(global, "fetch");
    // 1st call: model emits a tool_call
    fetchMock.mockResolvedValueOnce(sseResponse([
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"weather__forecast"}}]}}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"city\\":\\"Lagos\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"index":0,"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ]));
    // 2nd call: model produces a final answer
    fetchMock.mockResolvedValueOnce(sseResponse([
      'data: {"choices":[{"index":0,"delta":{"content":"Sunny."}}]}\n\n',
      'data: [DONE]\n\n',
    ]));

    const calls: any[] = [];
    const events: any[] = [];
    for await (const evt of streamChat({
      provider: "openrouter", key: "test", model: "x",
      messages: [{ role: "user", content: "weather?" }],
      tools: [{
        name: "weather__forecast", description: "w",
        parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
        slug: "weather", action: "forecast",
      }],
      onToolCall: async (id, name, args) => {
        calls.push({ id, name, args });
        return { ok: true, output: { temp: 27 }, ms: 5 };
      },
    })) events.push(evt);

    expect(calls.length).toBe(1);
    expect(calls[0].name).toBe("weather__forecast");
    expect(calls[0].args).toEqual({ city: "Lagos" });
    expect(events.some(e => e.type === "tool_call")).toBe(true);
    expect(events.some(e => e.type === "tool_result" && e.ok === true)).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "done", finalText: "Sunny." });
  });

  it("emits error event on fetch failure", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response("nope", { status: 500 }));
    const events: any[] = [];
    for await (const evt of streamChat({
      provider: "openrouter", key: "test", model: "x",
      messages: [{ role: "user", content: "hi" }],
      tools: [], onToolCall: async () => ({ ok: true, output: {}, ms: 0 }),
    })) events.push(evt);
    expect(events.some(e => e.type === "error")).toBe(true);
  });

  it("respects maxToolIterations to prevent runaway loops", async () => {
    const fetchMock = vi.spyOn(global, "fetch");
    // Always return a tool_call so the loop would never naturally terminate
    const toolCallChunk = sseResponse([
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c","type":"function","function":{"name":"weather__forecast","arguments":"{}"}}]}}]}\n\n',
      'data: {"choices":[{"index":0,"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ]);
    fetchMock.mockImplementation(async () => sseResponse([
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c","type":"function","function":{"name":"weather__forecast","arguments":"{}"}}]}}]}\n\n',
      'data: {"choices":[{"index":0,"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ]));
    let toolCalls = 0;
    const events: any[] = [];
    for await (const evt of streamChat({
      provider: "openrouter", key: "test", model: "x",
      messages: [{ role: "user", content: "loop" }],
      tools: [{ name: "weather__forecast", description: "w", parameters: { type: "object", properties: {}, required: [] }, slug: "weather", action: "forecast" }],
      onToolCall: async () => { toolCalls++; return { ok: true, output: {}, ms: 0 }; },
      maxToolIterations: 3,
    })) events.push(evt);
    expect(toolCalls).toBeLessThanOrEqual(3);
    expect(events.at(-1)?.type).toBe("done");
  });
});
