"use client";
import { useEffect, useState, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { Brand } from "@/components/Brand";
import { api, ApiError } from "@/lib/client";

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="skeleton h-32 w-64" />}>
      <VerifyEmailInner />
    </Suspense>
  );
}

function VerifyEmailInner() {
  const params = useSearchParams();
  const router = useRouter();
  const token = params.get("token") || "";
  const [state, setState] = useState<"working" | "ok" | "error">("working");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!token) { setState("error"); setMessage("Missing token in URL."); return; }
    api("/api/auth/verify/confirm", { method: "POST", body: { token } })
      .then(() => { setState("ok"); setTimeout(() => router.push("/dashboard"), 1500); })
      .catch((e: ApiError) => { setState("error"); setMessage(e.message); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <div className="w-full max-w-sm space-y-5 animate-fade-in text-center">
      <Brand size={32} />
      {state === "working" && (
        <>
          <Loader2 className="w-8 h-8 mx-auto text-brand animate-spin" />
          <p className="text-sm text-muted">Verifying your email…</p>
        </>
      )}
      {state === "ok" && (
        <>
          <CheckCircle2 className="w-10 h-10 mx-auto text-ok" />
          <h2 className="text-xl font-semibold">Email verified</h2>
          <p className="text-sm text-muted">Redirecting you to the dashboard…</p>
        </>
      )}
      {state === "error" && (
        <>
          <AlertCircle className="w-10 h-10 mx-auto text-err" />
          <h2 className="text-xl font-semibold">Couldn&apos;t verify</h2>
          <p className="text-sm text-muted">{message}</p>
          <Link href="/login" className="btn">Back to sign in</Link>
        </>
      )}
    </div>
  );
}
