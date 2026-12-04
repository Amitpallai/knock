"use client";

import { useCallback, useEffect, useState } from "react";

type Environment = {
  id: string;
  name: string;
  type: string;
  applicationName: string;
  workspaceName: string;
};

type Policy = {
  passwordBreachProtectionEnabled: boolean;
  bruteForceProtectionEnabled: boolean;
  suspiciousLoginProtectionEnabled: boolean;
  loginNotificationsEnabled: boolean;
  trustedDevicesEnabled: boolean;
  impossibleTravelEnabled: boolean;
  ipReputationProtectionEnabled: boolean;
  botProtectionEnabled: boolean;
  adaptiveMfaEnabled: boolean;
  adaptiveMfaRiskThreshold: number;
  requireHardwareSecurityKey: boolean;
  webauthnResidentKeyPolicy: "discouraged" | "preferred" | "required";
  webauthnUserVerificationPolicy: "discouraged" | "preferred" | "required";
};

type BlockedIp = {
  id: string;
  ipAddress: string;
  reason: string;
  blockedUntil: string | null;
};

const fields =
  "h-10 rounded-lg border border-zinc-300 bg-white px-3 text-sm dark:border-white/10 dark:bg-[#151521]";

export default function SecurityPolicyManager({
  environments,
}: {
  environments: Environment[];
}) {
  const [environmentId, setEnvironmentId] = useState(environments[0]?.id ?? "");
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [blockedIps, setBlockedIps] = useState<BlockedIp[]>([]);
  const [ipAddress, setIpAddress] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const endpoint = `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/security`;

  const load = useCallback(async () => {
    if (!environmentId) return;
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load security policy.");
      setPolicy(body.policy);
      setBlockedIps(body.blockedIps ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load security policy.");
    }
  }, [endpoint, environmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(next: Partial<Policy>) {
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(next),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to update security policy.");
      setPolicy(body.policy);
      setNotice("Security policy updated.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update security policy.");
    }
  }

  async function blockIp() {
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ ipAddress, reason }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to block IP.");
      setIpAddress("");
      setReason("");
      setNotice("IP address blocked.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to block IP.");
    }
  }

  async function unblockIp(value: string) {
    await fetch(`${endpoint}?ipAddress=${encodeURIComponent(value)}`, { method: "DELETE" });
    await load();
  }

  if (environments.length === 0) return null;

  const toggles: Array<[keyof Policy, string]> = [
    ["passwordBreachProtectionEnabled", "Password breach protection"],
    ["bruteForceProtectionEnabled", "Brute-force protection"],
    ["suspiciousLoginProtectionEnabled", "Suspicious login detection"],
    ["loginNotificationsEnabled", "New-login email notifications"],
    ["trustedDevicesEnabled", "Trusted-device management"],
    ["impossibleTravelEnabled", "Impossible-travel detection"],
    ["ipReputationProtectionEnabled", "Blocked-IP enforcement"],
    ["botProtectionEnabled", "Automated-signup protection"],
    ["adaptiveMfaEnabled", "Adaptive MFA"],
    ["requireHardwareSecurityKey", "Require hardware security-key credentials"],
  ];

  return (
    <section className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 dark:border-white/10 dark:bg-white/[0.03]">
      <div className="grid gap-3 md:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">
          Environment
          <select className={fields} value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)}>
            {environments.map((environment) => (
              <option key={environment.id} value={environment.id}>
                {environment.workspaceName} / {environment.applicationName} / {environment.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
      {notice ? <p role="status" className="text-sm text-emerald-600">{notice}</p> : null}

      {policy ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {toggles.map(([key, label]) => (
              <label key={key} className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 p-3 text-sm dark:border-white/10">
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(policy[key])}
                  onChange={(event) => void save({ [key]: event.target.checked })}
                />
              </label>
            ))}
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <label className="grid gap-1 text-sm font-medium">
              Adaptive MFA risk threshold
              <input
                className={fields}
                type="number"
                min={1}
                max={100}
                value={policy.adaptiveMfaRiskThreshold}
                onChange={(event) => setPolicy({ ...policy, adaptiveMfaRiskThreshold: Number(event.target.value) })}
                onBlur={() => void save({ adaptiveMfaRiskThreshold: policy.adaptiveMfaRiskThreshold })}
              />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Passkey resident-key policy
              <select className={fields} value={policy.webauthnResidentKeyPolicy} onChange={(event) => void save({ webauthnResidentKeyPolicy: event.target.value as Policy["webauthnResidentKeyPolicy"] })}>
                <option value="discouraged">Discouraged</option>
                <option value="preferred">Preferred</option>
                <option value="required">Required</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Passkey user verification
              <select className={fields} value={policy.webauthnUserVerificationPolicy} onChange={(event) => void save({ webauthnUserVerificationPolicy: event.target.value as Policy["webauthnUserVerificationPolicy"] })}>
                <option value="discouraged">Discouraged</option>
                <option value="preferred">Preferred</option>
                <option value="required">Required</option>
              </select>
            </label>
          </div>

          <div className="grid gap-3 border-t border-zinc-200 pt-4 md:grid-cols-[1fr_2fr_auto] dark:border-white/10">
            <input className={fields} value={ipAddress} onChange={(event) => setIpAddress(event.target.value)} placeholder="IP address" />
            <input className={fields} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Block reason" />
            <button type="button" className={fields} onClick={() => void blockIp()} disabled={!ipAddress.trim() || !reason.trim()}>
              Block IP
            </button>
          </div>

          {blockedIps.length > 0 ? (
            <div className="divide-y rounded-lg border border-zinc-200 text-sm dark:border-white/10">
              {blockedIps.map((block) => (
                <div key={block.id} className="flex items-center gap-3 p-3">
                  <code>{block.ipAddress}</code>
                  <span className="text-zinc-500">{block.reason}</span>
                  <button type="button" className="ml-auto text-red-600" onClick={() => void unblockIp(block.ipAddress)}>Remove</button>
                </div>
              ))}
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-zinc-500">Loading security policy…</p>
      )}
    </section>
  );
}
