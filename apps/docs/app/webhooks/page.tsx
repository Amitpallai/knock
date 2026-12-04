import Link from "next/link";

export default function WebhooksGuidePage() {
  return (
    <main className="docs-content">
      <Link href="/">← Knock docs</Link>
      <p className="docs-eyebrow">Event delivery</p>
      <h1>Webhooks</h1>
      <p>
        Webhooks are delivered asynchronously. Receivers should acknowledge
        quickly, process idempotently, and tolerate retries and duplicate
        events.
      </p>

      <h2>Verify a signature</h2>
      <p>
        Each delivery includes <code>X-Knock-Event-Id</code>,
        <code> X-Knock-Event</code>, <code>X-Knock-Timestamp</code>, and{" "}
        <code>X-Knock-Signature</code> headers. The signature is
        <code> v1=hex(HMAC-SHA256(secret, timestamp + "." + rawBody))</code>.
        Verify against the exact raw request bytes before parsing JSON, use a
        constant-time comparison, and reject timestamps outside a short
        tolerance window.
      </p>
      <pre>
        <code>{`const signed = \`\${timestamp}.\${rawBody}\`;
const expected = "v1=" + createHmac("sha256", secret)
  .update(signed, "utf8")
  .digest("hex");
if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) {
  throw new Error("Invalid webhook signature");
}`}</code>
      </pre>

      <h2>Retries and dead letters</h2>
      <ul>
        <li>
          Return a 2xx response only after the receiver has durably accepted the
          event.
        </li>
        <li>Make handling idempotent using the event ID.</li>
        <li>
          Investigate failed deliveries in dashboard delivery history; request
          and response data is redacted.
        </li>
        <li>
          Retry a failed delivery when appropriate. Replay creates a new
          delivery and may cause the receiver to process the event again.
        </li>
      </ul>
      <p>
        Configure <code>Knock_WEBHOOK_ENCRYPTION_KEY</code> before creating
        endpoints. Run the delivery worker as a long-lived service:
        <code> pnpm --filter @knock/auth-server webhooks:worker</code>.
        Monitor its lease and the endpoint health metrics, including p95
        latency.
      </p>
      <p>
        See the <Link href="/production">operations checklist</Link> for worker
        supervision, retention, alerting, and recovery.
      </p>
    </main>
  );
}
