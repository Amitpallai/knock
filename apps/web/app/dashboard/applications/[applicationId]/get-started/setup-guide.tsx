"use client";

import { useState } from "react";

type Framework = "NEXTJS" | "REACT" | "NODE" | "OTHER";
type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

const managers: PackageManager[] = ["npm", "pnpm", "yarn", "bun"];

function installCommand(manager: PackageManager, packageName: string) {
  const commands: Record<PackageManager, string> = {
    npm: `npm install ${packageName}`,
    pnpm: `pnpm add ${packageName}`,
    yarn: `yarn add ${packageName}`,
    bun: `bun add ${packageName}`,
  };

  return commands[manager];
}

function snippets(framework: Framework, environmentId: string, baseUrl: string) {
  if (framework === "NEXTJS") {
    return {
      packageName: "@knock/nextjs",
      env: `Knock_BASE_URL=${baseUrl}\nKnock_ENVIRONMENT_ID=${environmentId}\nKnock_REDIRECT_URI=https://your-app.example.com/auth/callback\nKnock_COOKIE_SECRET=replace-with-a-random-secret-of-at-least-32-characters`,
      code: `import { createKnockNextjs } from "@knock/nextjs";

export const Knock = createKnockNextjs({
  baseUrl: process.env.Knock_BASE_URL!,
  environmentId: process.env.Knock_ENVIRONMENT_ID!,
  redirectUri: process.env.Knock_REDIRECT_URI!,
  cookieSecret: process.env.Knock_COOKIE_SECRET!,
  scopes: ["profile:read"],
});`,
      note: "Keep these values server-side. Register the exact redirect URI in the Knock dashboard, then add the SDK route handlers for sign-in, sign-up, callback, refresh, and sign-out.",
    };
  }

  if (framework === "REACT") {
    return {
      packageName: "@knock/react",
      env: `VITE_KNOCK_BASE_URL=${baseUrl}\nVITE_KNOCK_ENVIRONMENT_ID=${environmentId}\nVITE_KNOCK_REDIRECT_URI=https://your-app.example.com/auth/callback`,
      code: `import { KnockProvider } from "@knock/react";

export function Providers({ children }) {
  return (
    <KnockProvider
      baseUrl={import.meta.env.VITE_KNOCK_BASE_URL}
      environmentId={import.meta.env.VITE_KNOCK_ENVIRONMENT_ID}
      redirectUri={import.meta.env.VITE_KNOCK_REDIRECT_URI}
      scopes={["profile:read"]}
    >
      {children}
    </KnockProvider>
  );
}`,
      note: "For Create React App, replace the VITE_ prefix with REACT_APP_. Register the exact callback URL in the Knock dashboard.",
    };
  }

  return {
    packageName: "@knock/node",
    env: `KNOCK_BASE_URL=${baseUrl}\nKNOCK_ENVIRONMENT_ID=${environmentId}`,
    code: `import { createKnockNode } from "@knock/node";

const Knock = createKnockNode({
  baseUrl: process.env.KNOCK_BASE_URL,
  environmentId: process.env.KNOCK_ENVIRONMENT_ID,
});

const claims = await Knock.verifyAccessToken(bearerToken);
if (!claims) throw new Error("Unauthorized");

const user = await Knock.getUser(bearerToken);`,
    note: "Keep these values in server-side environment variables. Verify every bearer token before trusting its claims.",
  };
}

function CodeBlock({
  title,
  value,
}: {
  title: string;
  value: string;
}) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");

  async function copy() {
    setCopyError("");
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopyError("Clipboard access failed. Select and copy the text instead.");
    }
  }

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <h2 className="text-sm font-medium">{title}</h2>
        <button
          type="button"
          onClick={() => void copy()}
          className="text-xs text-muted-foreground hover:text-foreground"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {copyError ? (
        <p role="status" className="px-4 pt-3 text-xs text-red-600">
          {copyError}
        </p>
      ) : null}
      <pre className="overflow-x-auto p-4 text-xs leading-6">
        <code>{value}</code>
      </pre>
    </section>
  );
}

export default function ApplicationSetupGuide({
  appName,
  environmentId,
  initialFramework,
  initialBaseUrl,
}: {
  appName: string;
  environmentId: string;
  initialFramework: string;
  initialBaseUrl: string;
}) {
  const [framework, setFramework] = useState<Framework>(
    initialFramework === "NEXTJS" ||
      initialFramework === "REACT" ||
      initialFramework === "NODE"
      ? initialFramework
      : "OTHER",
  );
  const [manager, setManager] = useState<PackageManager>("pnpm");
  const [baseUrl, setBaseUrl] = useState(initialBaseUrl);

  const setup = snippets(framework, environmentId, baseUrl || "https://your-knock-domain");

  return (
    <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-5">
        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="font-semibold">1. Choose your framework</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            We’ll show the matching Knock SDK setup for {appName}.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {([
              ["NEXTJS", "Next.js"],
              ["REACT", "React"],
              ["NODE", "Node.js"],
              ["OTHER", "Other"],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={framework === value}
                onClick={() => setFramework(value)}
                className={`rounded-lg border px-3 py-2 text-sm ${
                  framework === value
                    ? "border-violet-500 bg-violet-500/10 text-violet-600"
                    : "border-border hover:bg-muted"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">2. Install the Knock SDK</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Choose your package manager and run the command.
              </p>
            </div>
            <select
              aria-label="Package manager"
              value={manager}
              onChange={(event) => setManager(event.target.value as PackageManager)}
              className="rounded-lg border border-border bg-background px-3 py-2 text-sm"
            >
              {managers.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
          </div>
          <div className="mt-4">
            <CodeBlock
              title="Terminal"
              value={installCommand(manager, setup.packageName)}
            />
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="font-semibold">3. Configure your environment</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Use the Development environment to get started. Never expose
            server-side secrets in browser code.
          </p>
          <label className="mt-4 block text-sm font-medium" htmlFor="knock-base-url">
            Knock base URL
          </label>
          <input
            id="knock-base-url"
            type="url"
            placeholder="https://auth.your-domain.com"
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value.trim())}
            className="mt-2 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
          />
          <div className="mt-4">
            <CodeBlock title="Environment variables" value={setup.env} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            The Development environment ID is included above. Configure the
            base URL for your Knock deployment before using the example.
          </p>
        </section>

        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="font-semibold">4. Add Knock to your application</h2>
          <p className="mt-1 text-sm text-muted-foreground">{setup.note}</p>
          <div className="mt-4">
            <CodeBlock title="Example" value={setup.code} />
          </div>
        </section>
      </div>

      <aside className="h-fit rounded-2xl border border-border bg-card p-5 lg:sticky lg:top-6">
        <h2 className="font-semibold">Development environment</h2>
        <p className="mt-1 text-sm text-muted-foreground">{appName}</p>
        <p className="mt-5 text-xs font-medium text-muted-foreground">
          ENVIRONMENT ID
        </p>
        <code className="mt-2 block break-all rounded-lg bg-muted p-3 text-xs">
          {environmentId}
        </code>
        <p className="mt-4 text-xs leading-5 text-muted-foreground">
          Use this ID for local development. Production and Staging have
          separate environment IDs and credentials.
        </p>
      </aside>
    </div>
  );
}
