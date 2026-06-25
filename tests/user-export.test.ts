import { describe, it, expect } from "vitest";
import { db } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { buildUserExport, deleteUser } from "@/lib/user-export";

async function makeUser(prefix: string) {
  return await db.user.create({
    data: { email: `${prefix}-${Date.now()}-${Math.random()}@x.com`, name: "Export", passwordHash: "secret-hash-NOT-EXPORTED" },
  });
}

describe("user export", () => {
  it("returns a complete JSON snapshot without secrets", async () => {
    const u = await makeUser("e1");
    await db.task.create({ data: { userId: u.id, title: "task 1" } });
    await db.note.create({ data: { userId: u.id, title: "n1", body: "hello" } });
    const chat = await db.chat.create({ data: { userId: u.id, title: "c1", model: "openrouter/x" } });
    await db.message.create({ data: { chatId: chat.id, role: "user", content: "hi" } });
    await db.apiKey.create({
      data: {
        userId: u.id, provider: "openrouter", label: "live",
        keyMasked: "sk-or-•••••abc", keyCipher: encrypt("sk-or-real-secret-value"),
      },
    });
    await db.oAuthAccount.create({
      data: {
        userId: u.id, slug: "github", scope: "repo", accountLabel: "@alice",
        accessTokenCipher: encrypt("ghp_real_oauth_token"),
        refreshTokenCipher: encrypt("rt_real"),
      },
    });
    await db.connectorInstall.create({
      data: { userId: u.id, slug: "weather", kind: "connector", enabled: true, configCipher: encrypt(JSON.stringify({ apiKey: "real" })) },
    });

    const x = await buildUserExport(u.id);

    expect(x.user.email).toBe(u.email);
    expect((x.user as any).passwordHash).toBeUndefined();
    expect(x.tasks.length).toBe(1);
    expect(x.notes.length).toBe(1);
    expect(x.chats.length).toBe(1);
    expect(x.chats[0].messages.length).toBe(1);

    // API key: masked only, no cipher
    expect(x.apiKeys[0].keyMasked).toContain("•");
    expect(JSON.stringify(x.apiKeys[0])).not.toContain("real-secret-value");
    expect((x.apiKeys[0] as any).keyCipher).toBeUndefined();

    // OAuth: account info only, no token
    expect(x.oauthAccounts[0].accountLabel).toBe("@alice");
    expect(JSON.stringify(x.oauthAccounts[0])).not.toContain("ghp_real_oauth_token");
    expect(JSON.stringify(x.oauthAccounts[0])).not.toContain("rt_real");

    // Installs: configured boolean only, never the cipher
    expect(x.installs[0].configured).toBe(true);
    expect(JSON.stringify(x.installs[0])).not.toContain("apiKey");
  });

  it("only includes data owned by the requesting user", async () => {
    const a = await makeUser("a");
    const b = await makeUser("b");
    await db.task.create({ data: { userId: a.id, title: "alice task" } });
    await db.task.create({ data: { userId: b.id, title: "bob task" } });
    const xa = await buildUserExport(a.id);
    expect(xa.tasks.length).toBe(1);
    expect(xa.tasks[0].title).toBe("alice task");
  });

  it("export meta contains a timestamp and the user id", async () => {
    const u = await makeUser("meta");
    const x = await buildUserExport(u.id);
    expect(x.meta.userId).toBe(u.id);
    expect(x.meta.exportedAt).toMatch(/T.*Z$/);
  });
});

describe("user delete (self-service)", () => {
  it("cascades through every owned table", async () => {
    const u = await makeUser("d1");
    await db.task.create({ data: { userId: u.id, title: "t" } });
    const n = await db.note.create({ data: { userId: u.id, title: "n", body: "v" } });
    await db.noteEmbedding.create({
      data: { userId: u.id, noteId: n.id, chunkIdx: 0, text: "v", vector: "[]", model: "m", dim: 0 },
    });
    const chat = await db.chat.create({ data: { userId: u.id, title: "c", model: "x" } });
    await db.message.create({ data: { chatId: chat.id, role: "user", content: "hi" } });
    await db.connectorInstall.create({
      data: { userId: u.id, slug: "weather", kind: "connector", enabled: true, configCipher: "" },
    });

    await deleteUser(u.id);

    expect(await db.user.findUnique({ where: { id: u.id } })).toBeNull();
    expect(await db.task.count({ where: { userId: u.id } })).toBe(0);
    expect(await db.note.count({ where: { userId: u.id } })).toBe(0);
    expect(await db.noteEmbedding.count({ where: { userId: u.id } })).toBe(0);
    expect(await db.chat.count({ where: { userId: u.id } })).toBe(0);
    expect(await db.message.count({ where: { chatId: chat.id } })).toBe(0);
    expect(await db.connectorInstall.count({ where: { userId: u.id } })).toBe(0);
  });

  it("does not touch other users", async () => {
    const victim = await makeUser("d2-victim");
    const survivor = await makeUser("d2-survivor");
    await db.note.create({ data: { userId: survivor.id, title: "keep me", body: "" } });
    await deleteUser(victim.id);
    expect(await db.user.findUnique({ where: { id: survivor.id } })).not.toBeNull();
    expect(await db.note.count({ where: { userId: survivor.id } })).toBe(1);
  });
});
