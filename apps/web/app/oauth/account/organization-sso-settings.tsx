"use client";

import { useCallback, useEffect, useState } from "react";
import { LoaderCircle, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";

type Props = {
  organizationId: string;
};

type Protocol = "OIDC" | "SAML";

type SsoConnection = {
  id: string;
  protocol: Protocol;
  enabled: boolean;
  enforceSso: boolean;
  jitProvisioning: boolean;
  oidcIssuer: string | null;
  oidcClientId: string | null;
  hasOidcClientSecret: boolean;
  samlEntryPoint: string | null;
  samlIssuer: string | null;
  hasSamlCertificate: boolean;
};

type SsoDomain = {
  id: string;
  normalizedDomain: string;
  verifiedAt: string | null;
};

type ScimToken = {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  expiresAt: string;
  revokedAt: string | null;
};

type Notice = { kind: "success" | "error"; text: string };

const fieldClass =
  "mt-2 h-10 w-full rounded-lg border border-white/10 bg-[#11111b] px-3 text-sm text-white outline-none placeholder:text-zinc-600 focus:border-violet-500 disabled:opacity-60";

const actionClass =
  "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.05] px-3 py-2 text-sm font-medium text-zinc-200 transition hover:bg-white/[0.09] disabled:cursor-not-allowed disabled:opacity-50";

const primaryClass =
  "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-violet-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50";

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function messageFrom(result: Record<string, unknown>, fallback: string) {
  return typeof result.error === "string" ? result.error : fallback;
}

export default function OrganizationSsoSettings({ organizationId }: Props) {
  const [connection, setConnection] = useState<SsoConnection | null>(null);
  const [domains, setDomains] = useState<SsoDomain[]>([]);
  const [tokens, setTokens] = useState<ScimToken[]>([]);
  const [protocol, setProtocol] = useState<Protocol>("OIDC");
  const [enabled, setEnabled] = useState(false);
  const [enforceSso, setEnforceSso] = useState(false);
  const [jitProvisioning, setJitProvisioning] = useState(true);
  const [oidcIssuer, setOidcIssuer] = useState("");
  const [oidcClientId, setOidcClientId] = useState("");
  const [oidcClientSecret, setOidcClientSecret] = useState("");
  const [samlEntryPoint, setSamlEntryPoint] = useState("");
  const [samlIssuer, setSamlIssuer] = useState("");
  const [samlCertificate, setSamlCertificate] = useState("");
  const [newDomain, setNewDomain] = useState("");
  const [newTokenName, setNewTokenName] = useState("");
  const [revealedToken, setRevealedToken] = useState("");
  const [dnsInstructions, setDnsInstructions] = useState<{
    record: string;
    value: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const base = `/api/v1/organizations/${encodeURIComponent(organizationId)}`;
      const [ssoResponse, tokenResponse] = await Promise.all([
        fetch(`${base}/sso`, { cache: "no-store" }),
        fetch(`${base}/scim/tokens`, { cache: "no-store" }),
      ]);
      const [ssoResult, tokenResult] = await Promise.all([
        readJson(ssoResponse),
        readJson(tokenResponse),
      ]);

      if (!ssoResponse.ok) {
        throw new Error(messageFrom(ssoResult, "Unable to load SSO settings."));
      }
      if (!tokenResponse.ok) {
        throw new Error(
          messageFrom(tokenResult, "Unable to load SCIM tokens."),
        );
      }

      const saved =
        ssoResult.connection &&
        typeof ssoResult.connection === "object" &&
        !Array.isArray(ssoResult.connection)
          ? (ssoResult.connection as SsoConnection)
          : null;
      setConnection(saved);
      setDomains(
        Array.isArray(ssoResult.domains)
          ? (ssoResult.domains as SsoDomain[])
          : [],
      );
      setTokens(
        Array.isArray(tokenResult.tokens)
          ? (tokenResult.tokens as ScimToken[])
          : [],
      );

      if (saved) {
        setProtocol(saved.protocol);
        setEnabled(saved.enabled);
        setEnforceSso(saved.enforceSso);
        setJitProvisioning(saved.jitProvisioning);
        setOidcIssuer(saved.oidcIssuer ?? "");
        setOidcClientId(saved.oidcClientId ?? "");
        setSamlEntryPoint(saved.samlEntryPoint ?? "");
        setSamlIssuer(saved.samlIssuer ?? "");
      }
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to load SSO settings.",
      });
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveConnection() {
    setWorking(true);
    setNotice(null);
    try {
      const body = {
        protocol,
        enabled,
        enforceSso,
        jitProvisioning,
        ...(protocol === "OIDC"
          ? {
              oidcIssuer,
              oidcClientId,
              ...(oidcClientSecret.trim()
                ? { oidcClientSecret: oidcClientSecret.trim() }
                : {}),
            }
          : {
              samlEntryPoint,
              samlIssuer,
              ...(samlCertificate.trim()
                ? { samlCertificate: samlCertificate.trim() }
                : {}),
            }),
      };
      const response = await fetch(
        `/api/v1/organizations/${encodeURIComponent(organizationId)}/sso`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const result = await readJson(response);
      if (!response.ok) {
        throw new Error(messageFrom(result, "Unable to save SSO settings."));
      }

      setOidcClientSecret("");
      setSamlCertificate("");
      setNotice({ kind: "success", text: "SSO settings saved." });
      await load();
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to save SSO settings.",
      });
    } finally {
      setWorking(false);
    }
  }

  async function addDomain() {
    setWorking(true);
    setNotice(null);
    try {
      const response = await fetch(
        `/api/v1/organizations/${encodeURIComponent(organizationId)}/sso/domains`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ domain: newDomain }),
        },
      );
      const result = await readJson(response);
      if (!response.ok) {
        throw new Error(messageFrom(result, "Unable to add SSO domain."));
      }

      setNewDomain("");
      setDnsInstructions({
        record: String(result.dnsRecord),
        value: String(result.dnsValue),
      });
      setNotice({
        kind: "success",
        text: "Add the TXT record shown below, then verify the domain.",
      });
      await load();
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error ? error.message : "Unable to add SSO domain.",
      });
    } finally {
      setWorking(false);
    }
  }

  async function verifyDomain(domain: SsoDomain) {
    setWorking(true);
    setNotice(null);
    try {
      const response = await fetch(
        `/api/v1/organizations/${encodeURIComponent(organizationId)}/sso/domains/${encodeURIComponent(domain.id)}`,
        { method: "POST" },
      );
      const result = await readJson(response);
      if (!response.ok) {
        throw new Error(messageFrom(result, "Unable to verify SSO domain."));
      }
      setDnsInstructions(null);
      setNotice({
        kind: "success",
        text: `${domain.normalizedDomain} verified.`,
      });
      await load();
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to verify SSO domain.",
      });
    } finally {
      setWorking(false);
    }
  }

  async function removeDomain(domain: SsoDomain) {
    if (!window.confirm(`Remove ${domain.normalizedDomain} from SSO domains?`))
      return;
    setWorking(true);
    try {
      const response = await fetch(
        `/api/v1/organizations/${encodeURIComponent(organizationId)}/sso/domains/${encodeURIComponent(domain.id)}`,
        { method: "DELETE" },
      );
      const result = await readJson(response);
      if (!response.ok) {
        throw new Error(messageFrom(result, "Unable to remove SSO domain."));
      }
      await load();
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to remove SSO domain.",
      });
    } finally {
      setWorking(false);
    }
  }

  async function createScimToken() {
    setWorking(true);
    setNotice(null);
    try {
      const response = await fetch(
        `/api/v1/organizations/${encodeURIComponent(organizationId)}/scim/tokens`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: newTokenName }),
        },
      );
      const result = await readJson(response);
      if (!response.ok) {
        throw new Error(messageFrom(result, "Unable to create SCIM token."));
      }

      setNewTokenName("");
      setRevealedToken(typeof result.token === "string" ? result.token : "");
      setNotice({
        kind: "success",
        text: "Copy the SCIM token now. It will not be shown again.",
      });
      await load();
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to create SCIM token.",
      });
    } finally {
      setWorking(false);
    }
  }

  async function revokeToken(token: ScimToken) {
    if (!window.confirm(`Revoke SCIM token "${token.name}"?`)) return;
    setWorking(true);
    try {
      const response = await fetch(
        `/api/v1/organizations/${encodeURIComponent(organizationId)}/scim/tokens/${encodeURIComponent(token.id)}`,
        { method: "DELETE" },
      );
      const result = await readJson(response);
      if (!response.ok) {
        throw new Error(messageFrom(result, "Unable to revoke SCIM token."));
      }
      await load();
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to revoke SCIM token.",
      });
    } finally {
      setWorking(false);
    }
  }

  if (loading) {
    return (
      <section className="rounded-2xl border border-white/10 bg-white/3 p-6">
        <LoaderCircle className="size-5 animate-spin text-violet-300" />
      </section>
    );
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
  const samlMetadataUrl = `${baseUrl}/api/v1/public/organizations/${encodeURIComponent(organizationId)}/sso/saml/metadata`;
  const samlAcsUrl = `${baseUrl}/api/v1/oauth/sso/saml/callback`;
  const scimBaseUrl = `${baseUrl}/api/scim/v2/organizations/${encodeURIComponent(organizationId)}`;

  return (
    <section className="space-y-5 rounded-2xl border border-white/10 bg-white/3 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-violet-300">
            <ShieldCheck className="size-4" />
            <span className="text-xs font-semibold tracking-widest">
              ENTERPRISE IDENTITY
            </span>
          </div>
          <h3 className="mt-2 text-lg font-semibold">SSO and SCIM</h3>
          <p className="mt-1 text-sm text-zinc-400">
            Configure SAML or OIDC sign-in and provision organization members.
          </p>
        </div>
        <button
          type="button"
          className={actionClass}
          onClick={() => void load()}
          disabled={working}
        >
          <RefreshCw className="size-4" />
          Refresh
        </button>
      </div>

      {notice && (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={`rounded-lg border px-3 py-2 text-sm ${
            notice.kind === "error"
              ? "border-red-500/20 bg-red-500/10 text-red-300"
              : "border-emerald-500/20 bg-emerald-500/10 text-emerald-200"
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium text-zinc-300">
          Protocol
          <select
            className={fieldClass}
            value={protocol}
            onChange={(event) => setProtocol(event.target.value as Protocol)}
            disabled={working}
          >
            <option value="OIDC">OpenID Connect</option>
            <option value="SAML">SAML 2.0</option>
          </select>
        </label>
        <div className="flex flex-wrap items-end gap-5">
          <label className="flex items-center gap-2 pb-2 text-sm text-zinc-300">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
              disabled={working}
            />
            Enable SSO
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm text-zinc-300">
            <input
              type="checkbox"
              checked={enforceSso}
              onChange={(event) => setEnforceSso(event.target.checked)}
              disabled={
                working || domains.every((domain) => !domain.verifiedAt)
              }
            />
            Enforce SSO
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm text-zinc-300">
            <input
              type="checkbox"
              checked={jitProvisioning}
              onChange={(event) => setJitProvisioning(event.target.checked)}
              disabled={working}
            />
            Just-in-time provisioning
          </label>
        </div>
      </div>

      {protocol === "OIDC" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium text-zinc-300">
            Issuer URL
            <input
              className={fieldClass}
              value={oidcIssuer}
              onChange={(event) => setOidcIssuer(event.target.value)}
              placeholder="https://idp.example.com"
              maxLength={2048}
              disabled={working}
            />
          </label>
          <label className="block text-sm font-medium text-zinc-300">
            Client ID
            <input
              className={fieldClass}
              value={oidcClientId}
              onChange={(event) => setOidcClientId(event.target.value)}
              maxLength={512}
              disabled={working}
            />
          </label>
          <label className="block text-sm font-medium text-zinc-300 sm:col-span-2">
            Client secret{" "}
            {connection?.hasOidcClientSecret
              ? "(saved; leave blank to keep)"
              : ""}
            <input
              className={fieldClass}
              type="password"
              value={oidcClientSecret}
              onChange={(event) => setOidcClientSecret(event.target.value)}
              autoComplete="new-password"
              maxLength={4096}
              disabled={working}
            />
          </label>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-zinc-300">
              Identity provider sign-in URL
              <input
                className={fieldClass}
                value={samlEntryPoint}
                onChange={(event) => setSamlEntryPoint(event.target.value)}
                maxLength={2048}
                disabled={working}
              />
            </label>
            <label className="block text-sm font-medium text-zinc-300">
              Identity provider issuer
              <input
                className={fieldClass}
                value={samlIssuer}
                onChange={(event) => setSamlIssuer(event.target.value)}
                maxLength={512}
                disabled={working}
              />
            </label>
          </div>
          <label className="block text-sm font-medium text-zinc-300">
            Identity provider signing certificate{" "}
            {connection?.hasSamlCertificate
              ? "(saved; leave blank to keep)"
              : ""}
            <textarea
              className="mt-2 min-h-32 w-full rounded-lg border border-white/10 bg-[#11111b] p-3 font-mono text-xs text-white outline-none focus:border-violet-500 disabled:opacity-60"
              value={samlCertificate}
              onChange={(event) => setSamlCertificate(event.target.value)}
              maxLength={16_384}
              disabled={working}
            />
          </label>
          <div className="rounded-lg border border-white/10 bg-black/20 p-3 text-xs text-zinc-400">
            <p>
              SP entity ID:{" "}
              <code className="break-all text-zinc-200">
                urn:knock:sso:{organizationId}
              </code>
            </p>
            <p className="mt-2">
              ACS URL:{" "}
              <code className="break-all text-zinc-200">{samlAcsUrl}</code>
            </p>
            <p className="mt-2">
              SP metadata:{" "}
              <a
                className="break-all text-violet-300 underline"
                href={samlMetadataUrl}
                target="_blank"
                rel="noreferrer"
              >
                {samlMetadataUrl}
              </a>
            </p>
          </div>
        </div>
      )}

      <button
        type="button"
        className={primaryClass}
        onClick={() => void saveConnection()}
        disabled={working}
      >
        {working && <LoaderCircle className="size-4 animate-spin" />}
        Save SSO settings
      </button>

      <div className="border-t border-white/10 pt-5">
        <h4 className="font-semibold">Verified email domains</h4>
        <p className="mt-1 text-sm text-zinc-400">
          Add the TXT record at <code>_knock-sso.&lt;domain&gt;</code>{" "}
          before enabling enforcement.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            className={`${fieldClass} mt-0 min-w-56 flex-1`}
            value={newDomain}
            onChange={(event) => setNewDomain(event.target.value)}
            placeholder="company.com"
            maxLength={253}
            disabled={working}
          />
          <button
            type="button"
            className={actionClass}
            onClick={() => void addDomain()}
            disabled={working || !newDomain.trim()}
          >
            Add domain
          </button>
        </div>

        {dnsInstructions && (
          <div className="mt-3 rounded-lg border border-violet-500/20 bg-violet-500/5 p-3 text-xs">
            <p className="text-zinc-400">TXT host</p>
            <code className="break-all text-zinc-200">
              {dnsInstructions.record}
            </code>
            <p className="mt-2 text-zinc-400">TXT value</p>
            <code className="break-all text-zinc-200">
              {dnsInstructions.value}
            </code>
          </div>
        )}

        <ul className="mt-3 divide-y divide-white/10">
          {domains.map((domain) => (
            <li
              key={domain.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
            >
              <span>
                {domain.normalizedDomain}
                <span
                  className={`ml-2 text-xs ${domain.verifiedAt ? "text-emerald-300" : "text-amber-300"}`}
                >
                  {domain.verifiedAt ? "Verified" : "Unverified"}
                </span>
              </span>
              <span className="flex gap-2">
                {!domain.verifiedAt && (
                  <button
                    type="button"
                    className={actionClass}
                    onClick={() => void verifyDomain(domain)}
                    disabled={working}
                  >
                    Verify
                  </button>
                )}
                <button
                  type="button"
                  className={actionClass}
                  onClick={() => void removeDomain(domain)}
                  disabled={working}
                  aria-label={`Remove ${domain.normalizedDomain}`}
                >
                  <Trash2 className="size-4" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="border-t border-white/10 pt-5">
        <h4 className="font-semibold">SCIM provisioning</h4>
        <p className="mt-1 break-all text-xs text-zinc-400">
          Base URL: <code>{scimBaseUrl}</code>
        </p>
        <p className="mt-1 text-xs text-zinc-500">
          Use the Users and Groups endpoints under this URL. Tokens are shown
          once and expire after one year.
        </p>

        {revealedToken && (
          <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/5 p-3">
            <p className="text-xs text-amber-200">
              Copy this token now. It will not be shown again.
            </p>
            <code className="mt-2 block break-all text-xs text-white">
              {revealedToken}
            </code>
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          <input
            className={`${fieldClass} mt-0 min-w-56 flex-1`}
            value={newTokenName}
            onChange={(event) => setNewTokenName(event.target.value)}
            placeholder="Identity provider"
            maxLength={100}
            disabled={working}
          />
          <button
            type="button"
            className={actionClass}
            onClick={() => void createScimToken()}
            disabled={working || !newTokenName.trim()}
          >
            Create token
          </button>
        </div>

        <ul className="mt-3 divide-y divide-white/10">
          {tokens.map((token) => (
            <li
              key={token.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
            >
              <span className="min-w-0">
                <span className="block">{token.name}</span>
                <code className="text-xs text-zinc-500">{token.prefix}…</code>
                <span className="ml-2 text-xs text-zinc-500">
                  {token.revokedAt
                    ? "Revoked"
                    : `Expires ${new Date(token.expiresAt).toLocaleDateString()}`}
                </span>
              </span>
              {!token.revokedAt && (
                <button
                  type="button"
                  className={actionClass}
                  onClick={() => void revokeToken(token)}
                  disabled={working}
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
