#!/usr/bin/env node
import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stderr, stdout } from "node:process";

const frameworks = new Set(["react", "nextjs", "node"]);

function parseArgs(args) {
  const options = { flags: new Set() };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--force" || arg === "--help") {
      options.flags.add(arg);
    } else if (arg.startsWith("--")) {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`Missing value for ${arg}.`);
      }
      options[arg.slice(2)] = value;
      index += 1;
    } else if (!options.command) {
      options.command = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  return options;
}

function templateFor(framework) {
  if (framework === "react") {
    return {
      filename: "knock-provider.tsx",
      dependencies: "npm install @knock/react",
      content: `"use client";

import type { ReactNode } from "react";
import { KnockProvider } from "@knock/react";

export function AuthProvider({ children }: { children: ReactNode }) {
  return (
    <KnockProvider
      baseUrl="https://auth.example.com"
      environmentId="YOUR_ENVIRONMENT_ID"
      redirectUri="https://your-app.example.com/auth/callback"
      scopes={["profile:read", "email:read"]}
    >
      {children}
    </KnockProvider>
  );
}
`,
    };
  }

  if (framework === "nextjs") {
    return {
      filename: "knock.config.ts",
      dependencies: "npm install @knock/nextjs",
      content: `import { createKnockNextjs } from "@knock/nextjs";

export const Knock = createKnockNextjs({
  baseUrl: process.env.Knock_BASE_URL!,
  environmentId: process.env.Knock_ENVIRONMENT_ID!,
  redirectUri: process.env.Knock_REDIRECT_URI!,
  cookieSecret: process.env.Knock_COOKIE_SECRET!,
  scopes: ["profile:read", "email:read"],
});
`,
    };
  }

  return {
    filename: "knock.server.ts",
    dependencies: "npm install @knock/node",
    content: `import { createKnockNode } from "@knock/node";

export const Knock = createKnockNode({
  baseUrl: process.env.Knock_BASE_URL!,
  environmentId: process.env.Knock_ENVIRONMENT_ID!,
});
`,
  };
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return false;
    }
    throw error;
  }
}

async function initialize(options) {
  let framework = options.framework;
  if (!framework && stdin.isTTY) {
    const prompt = createInterface({ input: stdin, output: stdout });
    try {
      framework = await prompt.question("Framework (react, nextjs, node): ");
    } finally {
      prompt.close();
    }
  }
  if (!frameworks.has(framework)) {
    throw new Error("Choose --framework react, nextjs, or node.");
  }

  const template = templateFor(framework);
  const output = resolve(options.output ?? template.filename);
  if (!options.flags.has("--force") && (await exists(output))) {
    throw new Error(`${output} already exists. Use --force to replace it.`);
  }
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, template.content, "utf8");

  const envExample = resolve(dirname(output), ".env.knock.example");
  if (
    framework !== "react" &&
    (options.flags.has("--force") || !(await exists(envExample)))
  ) {
    await writeFile(
      envExample,
      [
        "Knock_BASE_URL=https://auth.example.com",
        "Knock_ENVIRONMENT_ID=YOUR_ENVIRONMENT_ID",
        "Knock_REDIRECT_URI=https://your-app.example.com/auth/callback",
        ...(framework === "nextjs"
          ? [
              "Knock_COOKIE_SECRET=generate-a-random-secret-at-least-32-characters",
            ]
          : []),
        "",
      ].join("\n"),
      "utf8",
    );
  }

  stdout.write(
    `Created ${output}\nInstall dependencies with: ${template.dependencies}\n`,
  );
}

async function checkEnvironment() {
  const required = ["Knock_BASE_URL", "Knock_ENVIRONMENT_ID"];
  const missing = required.filter((name) => !process.env[name]?.trim());
  if (missing.length) {
    throw new Error(`Missing environment variables: ${missing.join(", ")}`);
  }
  try {
    const url = new URL(process.env.Knock_BASE_URL);
    if (
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      !(
        url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      )
    ) {
      throw new Error("Use an HTTPS origin (HTTP is allowed for localhost).");
    }
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? `Invalid Knock_BASE_URL: ${error.message}`
        : "Invalid Knock_BASE_URL.",
    );
  }
  if (
    process.env.Knock_COOKIE_SECRET &&
    process.env.Knock_COOKIE_SECRET.length < 32
  ) {
    throw new Error(
      "Knock_COOKIE_SECRET must contain at least 32 characters.",
    );
  }
  stdout.write("Knock environment configuration looks valid.\n");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.command === "init") return initialize(options);
  if (options.command === "check") return checkEnvironment();
  if (options.command === "help" || options.flags.has("--help")) {
    stdout.write(
      "Knock CLI\n\n  knock init --framework <react|nextjs|node> [--output path] [--force]\n  knock check\n",
    );
    return;
  }
  throw new Error("Usage: knock <init|check|help>");
}

main().catch((error) => {
  const message =
    error instanceof Error ? error.message : "Knock CLI failed.";
  stderr.write(`Error: ${message}\n`);
  process.exitCode = 1;
});
