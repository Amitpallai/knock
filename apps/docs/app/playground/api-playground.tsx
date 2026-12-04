"use client";

import { useState } from "react";

type JsonValue = unknown;

export default function ApiPlayground() {
  const [baseUrl, setBaseUrl] = useState("https://auth.example.com");
  const [environmentId, setEnvironmentId] = useState("");
  const [response, setResponse] = useState<JsonValue>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function sendRequest() {
    setError("");
    setResponse(null);
    setLoading(true);
    try {
      if (!environmentId.trim() || environmentId.length > 200) {
        throw new Error("Enter a valid environment ID.");
      }

      let origin: URL;
      try {
        origin = new URL(baseUrl);
      } catch {
        throw new Error("Enter a valid absolute API URL.");
      }
      const local =
        origin.hostname === "localhost" || origin.hostname === "127.0.0.1";
      if (
        (origin.protocol !== "https:" &&
          !(origin.protocol === "http:" && local)) ||
        origin.username ||
        origin.password ||
        origin.pathname !== "/" ||
        origin.search ||
        origin.hash
      ) {
        throw new Error(
          "Use an HTTPS origin (HTTP is allowed only on localhost).",
        );
      }

      const endpoint = new URL(
        `/api/v1/public/environments/${encodeURIComponent(environmentId.trim())}/jwks`,
        origin.origin,
      );
      const result = await fetch(endpoint, {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        mode: "cors",
      });
      const body = await result.text();
      let parsed: JsonValue;
      try {
        parsed = JSON.parse(body);
      } catch {
        parsed = body;
      }
      if (!result.ok) {
        throw new Error(
          `Request failed with HTTP ${result.status}: ${JSON.stringify(parsed)}`,
        );
      }
      setResponse(parsed);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to complete the request.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="docs-playground" aria-label="Public JWKS request">
      <label>
        Knock API origin
        <input
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
          placeholder="https://auth.example.com"
          autoComplete="url"
          spellCheck={false}
        />
      </label>
      <label>
        Environment ID
        <input
          value={environmentId}
          onChange={(event) => setEnvironmentId(event.target.value)}
          placeholder="env_..."
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <p>
        <code>GET /api/v1/public/environments/{"{environmentId}"}/jwks</code>
      </p>
      <button
        type="button"
        onClick={() => void sendRequest()}
        disabled={loading || !environmentId.trim()}
      >
        {loading ? "Requesting…" : "Send GET request"}
      </button>
      {error ? <pre role="alert">{error}</pre> : null}
      {response !== null ? (
        <pre aria-live="polite">{JSON.stringify(response, null, 2)}</pre>
      ) : null}
    </section>
  );
}
