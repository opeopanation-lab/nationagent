import { withSentryConfig } from "@sentry/nextjs";

// Build ID used both for caching and for the SW URL query string. Falls back
// to a timestamp so dev never serves a stale SW.
const BUILD_ID = process.env.SENTRY_RELEASE || process.env.GIT_COMMIT || String(Date.now());

// Different hosts want different output modes:
//   - Netlify: their Next.js runtime bundles functions itself — `standalone` confuses it.
//   - Vercel:  they auto-detect; `standalone` is harmless but unnecessary.
//   - Docker / Render / Fly / bare metal: we want `standalone` for tiny self-contained images.
const isNetlify = !!process.env.NETLIFY;
const isVercel  = !!process.env.VERCEL;
const skipStandalone = isNetlify || isVercel;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: skipStandalone ? undefined : "standalone",
  poweredByHeader: false,
  compress: true,
  env: {
    NEXT_PUBLIC_BUILD_ID: BUILD_ID,
  },
  experimental: {
    instrumentationHook: true,
    serverActions: { bodySizeLimit: "2mb" },
    serverComponentsExternalPackages: [
      "@prisma/client", "bcryptjs", "node-cron", "nodemailer", "pino", "pino-pretty",
    ],
  },
};

// Wrap with Sentry. When SENTRY_DSN is missing, withSentryConfig is a near no-op
// at runtime (it only affects build output: source maps, tunneling, etc.).
const sentryEnabled = !!process.env.SENTRY_DSN;

export default sentryEnabled
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      silent: !process.env.CI,
      // Tunnel to bypass ad-blockers (clients post to /monitoring instead of sentry.io)
      tunnelRoute: "/monitoring",
      // Upload source maps but don't leak them publicly
      widenClientFileUpload: true,
      hideSourceMaps: true,
      disableLogger: true,
      // Don't fail builds when source map upload fails (e.g. missing auth token)
      errorHandler: (err) => {
        // eslint-disable-next-line no-console
        console.warn("[sentry] source map upload skipped:", err.message);
      },
    })
  : nextConfig;
