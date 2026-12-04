import * as Sentry from "@sentry/nextjs";
import {
  getSentryTraceSampleRate,
  scrubSentryEvent,
} from "./lib/sentry-config";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: getSentryTraceSampleRate(
    process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE,
  ),
  beforeSend: scrubSentryEvent,
});
