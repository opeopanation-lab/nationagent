import { z } from "zod";

const PASSWORD_MIN = 10;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters`)
  .refine((v) => /[A-Z]/.test(v) && /[a-z]/.test(v) && /[0-9]/.test(v), {
    message: "Password must contain upper, lower, and a digit",
  });

// Trim + lowercase first so users can paste emails with stray whitespace
export const emailSchema = z
  .string()
  .max(320)
  .transform((v) => v.trim().toLowerCase())
  .pipe(z.string().email());
export const nameSchema = z.string().min(1).max(120).trim();

export const registerSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(1024),
});

export const taskCreateSchema = z.object({
  title: z.string().min(1).max(500),
  description: z.string().max(10_000).optional().nullable(),
  status: z.enum(["todo", "doing", "done"]).default("todo"),
  priority: z.enum(["low", "med", "high"]).default("med"),
  tags: z.string().max(500).default(""),
  dueAt: z.string().datetime().optional().nullable().or(z.literal("")),
});

export const taskUpdateSchema = taskCreateSchema.partial();

export const noteCreateSchema = z.object({
  title: z.string().min(1).max(300).default("Untitled"),
  body: z.string().max(100_000).default(""),
  pinned: z.boolean().default(false),
});

export const noteUpdateSchema = noteCreateSchema.partial();

// Trigger may be either a cron expression or "webhook:<endpointId>".
// node-cron validation of the cron-flavor lives at the API boundary (cron.validate);
// here we only enforce shape and length.
export const automationCreateSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).optional().nullable(),
  trigger: z.string().min(1).max(200),
  action: z.enum(["chat", "shell", "webhook", "invoke"]),
  payload: z.string().max(10_000),
  enabled: z.boolean().default(true),
  maxAttempts: z.number().int().min(1).max(10).default(3),
});

export const automationUpdateSchema = automationCreateSchema.partial();

export const chatCreateSchema = z.object({
  title: z.string().max(300).optional(),
  model: z.string().max(200).optional(),
});

export const messageCreateSchema = z.object({
  content: z.string().min(1).max(50_000),
});

export const shellExecSchema = z.object({
  command: z.string().min(1).max(4000),
  target: z.enum(["local", "termux"]).default("local"),
});

export const apiKeyCreateSchema = z.object({
  key: z.string().min(4).max(2000),
  label: z.string().max(100).optional(),
  providerOverride: z.enum([
    // Chat / embedding LLM providers
    "openrouter", "openai", "anthropic", "groq", "ollama",
    // Reranker providers (cross-encoder for RAG)
    "cohere", "voyage", "jina",
  ]).optional(),
});

export const storeInvokeSchema = z.object({
  action: z.string().min(1).max(100),
  input: z.record(z.any()).default({}),
});

export const storeConfigSchema = z.object({
  config: z.record(z.any()),
  enabled: z.boolean().optional(),
});
