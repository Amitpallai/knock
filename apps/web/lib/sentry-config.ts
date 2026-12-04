type EventWithRequest = {
  request?: {
    headers?: unknown;
    cookies?: unknown;
    data?: unknown;
    url?: string;
  };
};

export function getSentryTraceSampleRate(
  raw = process.env.SENTRY_TRACES_SAMPLE_RATE,
): number {
  if (!raw) return 0.1;

  const rate = Number(raw);
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw new Error("SENTRY_TRACES_SAMPLE_RATE must be between 0 and 1.");
  }
  return rate;
}

export function scrubSentryEvent<T extends EventWithRequest>(event: T): T {
  if (event.request) {
    event.request.headers = undefined;
    event.request.cookies = undefined;
    event.request.data = undefined;
    if (event.request.url) {
      event.request.url = event.request.url.split(/[?#]/, 1)[0];
    }
  }
  return event;
}
