import { describe, it, expect } from "vitest";
import {
  registerSchema, loginSchema, passwordSchema, emailSchema,
  taskCreateSchema, noteCreateSchema, automationCreateSchema,
  shellExecSchema, apiKeyCreateSchema, storeInvokeSchema,
} from "@/lib/validation";

describe("validation - password", () => {
  it.each([
    ["short1A",                  false],
    ["nouppercaseonly1",         false],
    ["NOLOWERCASE1",             false],
    ["NoDigitInThisOne",         false],
    ["GoodPass123",              true],
    ["VeryLongPassword99",       true],
  ])("'%s' valid=%s", (pw, ok) => {
    const r = passwordSchema.safeParse(pw);
    expect(r.success).toBe(ok);
  });
});

describe("validation - email", () => {
  it.each([
    ["user@example.com",      true,  "user@example.com"],
    ["USER@EXAMPLE.COM",      true,  "user@example.com"],     // lower-cased
    ["  user@example.com  ",  true,  "user@example.com"],     // trimmed
    ["not-an-email",          false, null],
    ["@nope.com",             false, null],
    ["",                      false, null],
  ])("%s", (input, ok, expected) => {
    const r = emailSchema.safeParse(input);
    expect(r.success).toBe(ok);
    if (ok && r.success) expect(r.data).toBe(expected);
  });
});

describe("validation - register", () => {
  it("accepts a valid registration", () => {
    const r = registerSchema.safeParse({ name: "Ada", email: "ada@local.dev", password: "StrongPass1" });
    expect(r.success).toBe(true);
  });
  it("rejects an empty name", () => {
    const r = registerSchema.safeParse({ name: "", email: "a@b.c", password: "GoodPass123" });
    expect(r.success).toBe(false);
  });
  it("rejects oversized name", () => {
    const r = registerSchema.safeParse({ name: "x".repeat(200), email: "a@b.c", password: "GoodPass123" });
    expect(r.success).toBe(false);
  });
});

describe("validation - login", () => {
  it("trims and lowers email", () => {
    const r = loginSchema.parse({ email: " A@B.com ", password: "x" });
    expect(r.email).toBe("a@b.com");
  });
});

describe("validation - tasks", () => {
  it("defaults status/priority/tags", () => {
    const r = taskCreateSchema.parse({ title: "Do thing" });
    expect(r.status).toBe("todo");
    expect(r.priority).toBe("med");
    expect(r.tags).toBe("");
  });
  it("rejects empty title", () => {
    expect(taskCreateSchema.safeParse({ title: "" }).success).toBe(false);
  });
  it("rejects invalid status", () => {
    expect(taskCreateSchema.safeParse({ title: "x", status: "bogus" }).success).toBe(false);
  });
  it("accepts iso datetime dueAt", () => {
    expect(taskCreateSchema.safeParse({ title: "x", dueAt: new Date().toISOString() }).success).toBe(true);
  });
});

describe("validation - notes", () => {
  it("defaults", () => {
    const r = noteCreateSchema.parse({});
    expect(r.title).toBe("Untitled");
    expect(r.pinned).toBe(false);
  });
});

describe("validation - automations", () => {
  it("requires name + trigger + action + payload", () => {
    const r = automationCreateSchema.safeParse({ name: "x", trigger: "0 9 * * *", action: "chat", payload: "{}" });
    expect(r.success).toBe(true);
  });
  it("rejects unknown action", () => {
    const r = automationCreateSchema.safeParse({ name: "x", trigger: "* * * * *", action: "nuke", payload: "{}" });
    expect(r.success).toBe(false);
  });
});

describe("validation - shell", () => {
  it("defaults target to local", () => {
    expect(shellExecSchema.parse({ command: "ls" }).target).toBe("local");
  });
  it("rejects empty command", () => {
    expect(shellExecSchema.safeParse({ command: "" }).success).toBe(false);
  });
  it("rejects command over 4000 chars", () => {
    expect(shellExecSchema.safeParse({ command: "x".repeat(5000) }).success).toBe(false);
  });
});

describe("validation - api key + invoke", () => {
  it("accepts minimal key", () => {
    expect(apiKeyCreateSchema.safeParse({ key: "sk-or-abc" }).success).toBe(true);
  });
  it("rejects unknown provider override", () => {
    expect(apiKeyCreateSchema.safeParse({ key: "sk-or-abc", providerOverride: "nope" as any }).success).toBe(false);
  });
  it("invoke defaults input to {}", () => {
    expect(storeInvokeSchema.parse({ action: "x" }).input).toEqual({});
  });
});
