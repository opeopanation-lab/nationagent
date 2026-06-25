// Returns the authenticated user's complete data as a JSON download.
// Sensitive material (password hash, encrypted secrets, OAuth tokens) is omitted
// or masked. The user gets back exactly what they put in.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi } from "@/lib/errors";
import { buildUserExport } from "@/lib/user-export";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const data = await buildUserExport(u.id);
  const body = JSON.stringify(data, null, 2);
  const filename = `nationagent-export-${u.email.replace(/[^a-z0-9.@-]/gi, "_")}-${new Date().toISOString().slice(0, 10)}.json`;
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
});
