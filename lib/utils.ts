// Server-safe helpers only. Client-side fetch helpers live in @/lib/client.
export function cn(...args: (string | false | null | undefined)[]) {
  return args.filter(Boolean).join(" ");
}
