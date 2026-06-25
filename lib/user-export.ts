// Full per-user data export. Returns a JSON document containing everything the
// user owns. Secrets are never included raw — connector configs and OAuth tokens
// are masked. This is what a GDPR data-subject-access request returns.
import { db } from "./db";

function maskCipher(cipher: string): string {
  if (!cipher) return "";
  return `[encrypted ${cipher.length}b]`;
}

export interface UserExport {
  meta: { exportedAt: string; userId: string; version: string };
  user: { email: string; name: string; createdAt: string };
  tasks: any[];
  notes: any[];
  noteEmbeddings: { noteId: string; chunks: number; model: string; dim: number }[];
  chats: { id: string; title: string; model: string; createdAt: string; updatedAt: string; messages: any[] }[];
  automations: any[];
  shellRuns: any[];
  apiKeys: { id: string; provider: string; label: string; keyMasked: string; createdAt: string }[];
  oauthAccounts: { slug: string; accountLabel: string | null; scope: string; createdAt: string }[];
  installs: { slug: string; kind: string; enabled: boolean; configured: boolean; installedAt: string }[];
  invocations: any[];
  jobRuns: any[];
}

export async function buildUserExport(userId: string): Promise<UserExport> {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) throw new Error("User not found");

  const [tasks, notes, chats, automations, shellRuns, apiKeys, oauth, installs, invocations, jobRuns, embeds] = await Promise.all([
    db.task.findMany({ where: { userId } }),
    db.note.findMany({ where: { userId } }),
    db.chat.findMany({
      where: { userId },
      include: { messages: { orderBy: { createdAt: "asc" } } },
    }),
    db.automation.findMany({ where: { userId } }),
    db.shellRun.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 5000 }),
    db.apiKey.findMany({ where: { userId } }),
    db.oAuthAccount.findMany({ where: { userId } }),
    db.connectorInstall.findMany({ where: { userId } }),
    db.invocation.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 5000 }),
    db.jobRun.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 5000 }),
    db.noteEmbedding.groupBy({ by: ["noteId", "model", "dim"], where: { userId }, _count: { _all: true } }),
  ]);

  return {
    meta: {
      exportedAt: new Date().toISOString(),
      userId,
      version: process.env.npm_package_version || "1.0.0",
    },
    user: {
      email: user.email,
      name: user.name,
      createdAt: user.createdAt.toISOString(),
      // passwordHash deliberately omitted
    },
    tasks,
    notes,
    noteEmbeddings: embeds.map((e: any) => ({
      noteId: e.noteId,
      chunks: e._count._all,
      model: e.model,
      dim: e.dim,
    })),
    chats: chats.map((c) => ({
      id: c.id, title: c.title, model: c.model,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
      messages: c.messages.map((m) => ({
        role: m.role, content: m.content, createdAt: m.createdAt.toISOString(),
      })),
    })),
    automations,
    shellRuns,
    apiKeys: apiKeys.map((k) => ({
      id: k.id, provider: k.provider, label: k.label,
      keyMasked: k.keyMasked,   // already masked
      createdAt: k.createdAt.toISOString(),
      // keyCipher deliberately omitted; user can re-add the original key
    })),
    oauthAccounts: oauth.map((o) => ({
      slug: o.slug,
      accountLabel: o.accountLabel,
      scope: o.scope,
      createdAt: o.createdAt.toISOString(),
      // tokens deliberately omitted
    })),
    installs: installs.map((i) => ({
      slug: i.slug, kind: i.kind, enabled: i.enabled,
      configured: !!i.configCipher,  // boolean only, never the bytes
      installedAt: i.installedAt.toISOString(),
    })),
    invocations,
    jobRuns,
  };
}

/** Permanently delete the user and everything that cascades from them. */
export async function deleteUser(userId: string): Promise<{ deleted: true }> {
  // Most relations cascade via the schema; we run an explicit delete on the User row.
  await db.user.delete({ where: { id: userId } });
  return { deleted: true };
}
