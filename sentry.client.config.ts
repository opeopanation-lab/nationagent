// Runs in the browser.
import * as Sentry from "@sentry/nextjs";
import { baseSentryOptions } from "./lib/sentry-scrub";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NODE_ENV,
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
    tracesSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ?? 0.1),
    replaysSessionSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_REPLAY_SAMPLE_RATE ?? 0),
    replaysOnErrorSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_REPLAY_ON_ERROR_SAMPLE_RATE ?? 1),
    debug: false,
    integrations: [
      Sentry.replayIntegration({
        maskAllText: true,        // never capture text content
        maskAllInputs: true,      // never capture form inputs
        blockAllMedia: true,
      }),
    ],
    ...baseSentryOptions(),
  });
}
