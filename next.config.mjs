import { withSentryConfig } from "@sentry/nextjs";

// Build ID used both for caching and for the SW URL query string. Falls back
// to a timestamp so dev never serves a stale SW.
const BUILD_ID = process.env.SENTRY_RELEASE || process.env.GIT_COMMIT || String(Date.now());

// Netlify's Next.js runtime bundles functions itself — `standalone` output
// confuses it. Anywhere else (Docker, Render, Fly, bare metal) we want
// standalone so the resulting image is tiny and self-contained.
const isNetlify = !!process.env.NETLIFY;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: isNetlify ? undefined : "standalone",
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
