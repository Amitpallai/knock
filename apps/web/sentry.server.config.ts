import * as Sentry from "@sentry/nextjs";
import {
  getSentryTraceSampleRate,
  scrubSentryEvent,
} from "./lib/sentry-config";

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: getSentryTraceSampleRate(),
  beforeSend: scrubSentryEvent,
});
