export class RateLimitExceededError extends Error {
  readonly retryAfterSeconds: number;
  readonly limit: number;

  constructor(limit: number, retryAfterSeconds: number) {
    super("Too many requests. Please try again later.");

    this.name = "RateLimitExceededError";
    this.limit = limit;
    this.retryAfterSeconds = Math.max(1, retryAfterSeconds);
  }
}
