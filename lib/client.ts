"use client";
// Client-side fetch wrapper that auto-attaches CSRF token + JSON content-type
// and normalizes API errors.

let csrfToken: string | null = null;

async function getCsrf(): Promise<string> {
  if (csrfToken) return csrfToken;
  // First, look for the cookie set by the server
  const m = document.cookie.match(/(?:^|;\s*)na_csrf=([a-f0-9]{64})/);
  if (m) { csrfToken = m[1]; return csrfToken; }
  // Otherwise request one
  const r = await fetch("/api/auth/csrf", { credentials: "same-origin" });
  const j = await r.json();
  csrfToken = j.token;
  return csrfToken!;
}

export interface ApiOptions extends Omit<RequestInit, "body"> {
  body?: any;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public payload?: any) {
    super(message);
  }
}

export async function api<T = any>(url: string, init: ApiOptions = {}): Promise<T> {
  const method = (init.method || "GET").toUpperCase();
  const headers: Record<string, string> = {
    "Accept": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  let body: BodyInit | undefined;
  if (init.body !== undefined && init.body !== null) {
    if (typeof init.body === "string") {
      body = init.body;
    } else if (init.body instanceof FormData) {
      body = init.body;
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(init.body);
    }
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    headers["x-csrf-token"] = await getCsrf();
  }

  const res = await fetch(url, { ...init, method, headers, body, credentials: "same-origin" });
  const isJson = (res.headers.get("content-type") || "").includes("application/json");
  const data: any = isJson ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) {
    const msg = (isJson && data?.error) || res.statusText || `HTTP ${res.status}`;
    throw new ApiError(res.status, msg, data?.code, data);
  }
  return data as T;
}

export const fetcher = (url: string) => api(url);
