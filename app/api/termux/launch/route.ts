import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { adbLaunchTermux, termuxIntentUrl, TERMUX_FDROID_URL } from "@/lib/termux-launch";
import { withApi } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  await requireUser();
  const ua = req.headers.get("user-agent") || "";
  const isAndroid = /Android/i.test(ua);
  const intent = termuxIntentUrl();
  if (isAndroid) {
    return NextResponse.json({ ok: true, mode: "intent", url: intent, fdroid: TERMUX_FDROID_URL });
  }
  const adb = await adbLaunchTermux();
  return NextResponse.json({
    ok: adb.ok,
    mode: "adb",
    message: adb.message,
    intentUrl: intent,
    fdroid: TERMUX_FDROID_URL,
  });
});
