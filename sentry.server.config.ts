// Runs in the Node.js server runtime.
import * as Sentry from "@sentry/nextjs";
import { baseSentryOptions } from "./lib/sentry-scrub";

const dsn = process.env.SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV,
    release: process.env.SENTRY_RELEASE,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0.1),
    profilesSampleRate: Number(process.env.SENTRY_PROFILES_SAMPLE_RATE ?? 0),
    debug: process.env.SENTRY_DEBUG === "true",
    ...baseSentryOptions(),
  });
}
