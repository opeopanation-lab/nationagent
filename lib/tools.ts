// Translates the App Store catalog into LLM tool/function specs and
// dispatches tool calls back to the runtime.
import { db } from "./db";
import { CATALOG, getEntry, ConfigField } from "./catalog";
import { invoke } from "./runtime";

export interface Tool {
  /** OpenAI/OpenRouter/Groq style "function" spec; identical structure works for Anthropic. */
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, any>;
    required: string[];
  };
  /** Original catalog slug + action this tool maps to */
  slug: string;
  action: string;
}

function fieldToJsonSchema(f: ConfigField) {
  if (f.type === "boolean") return { type: "boolean", description: f.help };
  if (f.type === "select") return { type: "string", enum: f.options?.map((o) => o.value), description: f.help };
  return { type: "string", description: f.help };
}

/** Build LLM tool specs for every installed + enabled connector action this user owns. */
export async function buildToolsForUser(userId: string): Promise<Tool[]> {
  const installs = await db.connectorInstall.findMany({
    where: { userId, enabled: true },
  });
  const tools: Tool[] = [];
  for (const inst of installs) {
    const entry = getEntry(inst.slug);
    if (!entry) continue;
    for (const action of entry.actions) {
      const props: Record<string, any> = {};
      const required: string[] = [];
      for (const inp of action.inputs) {
        props[inp.key] = fieldToJsonSchema(inp);
        if (inp.required) required.push(inp.key);
      }
      // Tool name must match ^[a-zA-Z0-9_-]+$ for OpenAI
      const name = `${inst.slug}__${action.id}`.replace(/[^a-zA-Z0-9_-]/g, "_");
      tools.push({
        name,
        description: `${entry.name}: ${action.label}. ${action.description || entry.description}`,
        parameters: { type: "object", properties: props, required },
        slug: inst.slug,
        action: action.id,
      });
    }
  }
  return tools;
}

/** Execute a tool call the model produced. */
export async function executeTool(
  userId: string,
  toolName: string,
  args: Record<string, any>,
  tools: Tool[]
): Promise<{ ok: boolean; output: any; error?: string; ms: number }> {
  const tool = tools.find((t) => t.name === toolName);
  if (!tool) return { ok: false, output: null, error: `Unknown tool: ${toolName}`, ms: 0 };
  const res = await invoke(userId, tool.slug, tool.action, args || {});
  return { ok: res.ok, output: res.output, error: res.error, ms: res.ms };
}

// Build the "system" reminder we append so the model uses tools
export function toolsSystemAddon(tools: Tool[]) {
  if (tools.length === 0) {
    return "\nYou have no external tools available. Answer from your own knowledge.";
  }
  const list = tools.map((t) => `- ${t.name}: ${t.description}`).join("\n");
  return `\nYou have access to the following tools. Call them whenever the user's request can be better answered by real data, actions, or external systems. Prefer tools over guessing.\n\n${list}`;
}
