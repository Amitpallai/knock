import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import Link from "next/link";

export const dynamic = "force-static";

const methodPattern =
  /export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/g;
const supportedRoots = ["v1/", "scim/v2/", "webhooks/razorpay"];

const groupDescriptions: Record<string, string> = {
  auth: "End-user account, session, password, MFA, passkey, and connected-account operations.",
  billing:
    "Plans, subscriptions, billing profile, overview, and refund operations.",
  oauth:
    "OAuth authorization, token, consent, passwordless, social, SSO, and revocation flows.",
  organizations:
    "Organization membership, roles, invitations, policies, audit, verified domains, and provisioning.",
  platform:
    "Workspace and environment administration, application configuration, user management, monitoring, and webhooks.",
  public: "Public environment keys and organization SAML metadata.",
  scim: "SCIM 2.0 user and group provisioning.",
  webhooks:
    "Provider callback endpoints; these are not browser-facing application APIs.",
};

type Endpoint = {
  group: string;
  methods: string[];
  route: string;
};

function listRouteFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return listRouteFiles(entryPath);
    return entry.name === "route.ts" ? [entryPath] : [];
  });
}

function getEndpoints(): Endpoint[] {
  const apiRoot = path.resolve(process.cwd(), "../web/app/api");
  const endpoints: Endpoint[] = [];

  for (const file of listRouteFiles(apiRoot)) {
    const relativePath = path.relative(apiRoot, file).split(path.sep).join("/");
    if (
      !supportedRoots.some((root) => relativePath.startsWith(root)) ||
      relativePath.startsWith("v1/internal/")
    ) {
      continue;
    }

    const source = readFileSync(file, "utf8");
    const methods = Array.from(
      source.matchAll(methodPattern),
      (match) => match[1],
    ).filter((method): method is string => Boolean(method));
    for (const match of source.matchAll(/export\s*\{\s*([^}]+)\s*\}/g)) {
      const exportedSymbols = match[1];
      if (!exportedSymbols) continue;
      methods.push(
        ...Array.from(
          exportedSymbols.matchAll(
            /\b(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/g,
          ),
          (item) => item[1],
        ).filter((method): method is string => Boolean(method)),
      );
    }
    const uniqueMethods = [...new Set(methods)].sort();
    if (!uniqueMethods.length) continue;

    const apiPrefix = relativePath.startsWith("v1/")
      ? "/api/v1"
      : relativePath.startsWith("scim/v2/")
        ? "/api/scim/v2"
        : "/api";
    const routePath = relativePath
      .replace(/^v1\//, "")
      .replace(/^scim\/v2\//, "")
      .replace(/^webhooks\//, "webhooks/");
    const route = path.posix
      .join(apiPrefix, routePath.replace(/\/route\.ts$/, ""))
      .replace(/\[([^\]]+)\]/g, "{$1}");
    const group = relativePath.startsWith("v1/")
      ? (relativePath.split("/")[1] ?? "other")
      : relativePath.startsWith("scim/v2/")
        ? "scim"
        : "webhooks";

    endpoints.push({ group, methods: uniqueMethods, route });
  }

  return endpoints.sort(
    (left, right) =>
      left.group.localeCompare(right.group) ||
      left.route.localeCompare(right.route),
  );
}

const endpoints = getEndpoints();
const groups = [...new Set(endpoints.map((endpoint) => endpoint.group))];

export default function ApiReferencePage() {
  return (
    <main className="docs-content">
      <Link href="/reference">← SDK and API reference</Link>
      <p className="docs-eyebrow">API reference</p>
      <h1>Public HTTP endpoints</h1>
      <p>
        This method and path index is generated from the exported handlers in
        the web application, so newly added routes appear when the docs are
        built. Dynamic path segments use braces, such as{" "}
        <code>{"{organizationId}"}</code>.
      </p>
      <p>
        Authentication and authorization are route-specific: end-user session
        routes may use secure cookies, platform routes require workspace
        permissions, and public key/metadata routes are intentionally
        unauthenticated. Follow the relevant <Link href="/oauth">OAuth</Link>,{" "}
        <Link href="/enterprise">enterprise</Link>, and{" "}
        <Link href="/webhooks">webhook</Link> guides. Internal retention
        endpoints are excluded.
      </p>
      {groups.map((group) => (
        <section key={group}>
          <h2>{group.charAt(0).toUpperCase() + group.slice(1)}</h2>
          <p>
            {groupDescriptions[group] ??
              "Authentication and identity management operations."}
          </p>
          <div className="docs-reference-list">
            {endpoints
              .filter((endpoint) => endpoint.group === group)
              .map((endpoint) => (
                <section key={endpoint.route}>
                  <p>
                    <code>{endpoint.methods.join(", ")}</code>{" "}
                    <code>{endpoint.route}</code>
                  </p>
                </section>
              ))}
          </div>
        </section>
      ))}
      <p>
        This index documents implemented routes and HTTP methods; request and
        response schemas remain defined by each endpoint implementation.
      </p>
    </main>
  );
}
