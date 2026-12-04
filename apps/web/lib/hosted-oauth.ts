import {
  normalizeOAuthScopes,
  type OAuthScope,
} from "@knock/auth-server";

import { prisma } from "database";
import { NextResponse } from "next/server";
import { z } from "zod";

export type HostedOAuthRequest = {
  responseType: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope?: string;
};

export type HostedOAuthContext = {
  environmentId: string;
  environmentName: string;
  applicationName: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scopes: OAuthScope[];
  signInMethods: string[];
};

const storedContextSchema = z.object({
  environmentId: z.string().min(1).max(200),
  environmentName: z.string().min(1).max(200),
  applicationName: z.string().min(1).max(200),
  redirectUri: z.string().min(1).max(2048),
  state: z.string().min(1).max(512),
  codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  scopes: z.array(z.string().min(1).max(100)).max(30),
}).strict();

export class HostedOAuthRequestError extends Error {
  constructor(message = "Invalid or unauthorized OAuth request.") {
    super(message);
    this.name = "HostedOAuthRequestError";
  }
}

export async function restoreHostedOAuthContext(
  value: unknown,
): Promise<HostedOAuthContext> {
  const parsed = storedContextSchema.safeParse(value);

  if (!parsed.success) {
    throw new HostedOAuthRequestError();
  }

  return validateHostedOAuthRequest({
    responseType: "code",
    clientId: parsed.data.environmentId,
    redirectUri: parsed.data.redirectUri,
    state: parsed.data.state,
    codeChallenge: parsed.data.codeChallenge,
    codeChallengeMethod: "S256",
    scope: parsed.data.scopes.join(" "),
  });
}

export async function validateHostedOAuthRequest(
  input: HostedOAuthRequest,
): Promise<HostedOAuthContext> {
  if (
    input.responseType !== "code" ||
    typeof input.clientId !== "string" ||
    !input.clientId.trim() ||
    input.clientId.length > 200 ||
    typeof input.redirectUri !== "string" ||
    input.redirectUri.length === 0 ||
    input.redirectUri.length > 2048 ||
    typeof input.state !== "string" ||
    input.state.length === 0 ||
    input.state.length > 512 ||
    /[\u0000-\u001F\u007F]/.test(input.state) ||
    typeof input.codeChallenge !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.codeChallenge) ||
    input.codeChallengeMethod !== "S256" ||
    (input.scope !== undefined &&
      (typeof input.scope !== "string" || input.scope.length > 1000))
  ) {
    throw new HostedOAuthRequestError();
  }

  let scopes: OAuthScope[];

  try {
    scopes = normalizeOAuthScopes(input.scope);
  } catch {
    throw new HostedOAuthRequestError("The requested permissions are invalid.");
  }

  let parsedRedirect: URL;

  try {
    parsedRedirect = new URL(input.redirectUri);
  } catch {
    throw new HostedOAuthRequestError();
  }

  if (
    parsedRedirect.href !== input.redirectUri ||
    parsedRedirect.username ||
    parsedRedirect.password ||
    parsedRedirect.hash ||
    !(
      parsedRedirect.protocol === "https:" ||
      (
        parsedRedirect.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(
          parsedRedirect.hostname,
        )
      )
    )
  ) {
    throw new HostedOAuthRequestError();
  }

  const environment = await prisma.environment.findUnique({
    where: {
      id: input.clientId,
    },
    select: {
      id: true,
      name: true,
      application: {
        select: {
          name: true,
          signInMethods: true,
        },
      },
      redirectUris: {
        where: {
          uri: input.redirectUri,
        },
        select: {
          id: true,
        },
        take: 1,
      },
    },
  });

  if (!environment || environment.redirectUris.length !== 1) {
    throw new HostedOAuthRequestError(
      "This application or callback URL is not authorized.",
    );
  }

  const signInMethodsValue: unknown = environment.application.signInMethods;

  const supportedSignInMethods = [
    "password",
    "email_otp",
    "magic_link",
    "google",
    "github",
  ];

  if (
    !Array.isArray(signInMethodsValue) ||
    signInMethodsValue.length === 0 ||
    signInMethodsValue.some(
      (method) =>
        typeof method !== "string" ||
        !supportedSignInMethods.includes(method),
    ) ||
    new Set(signInMethodsValue).size !== signInMethodsValue.length
  ) {
    throw new HostedOAuthRequestError(
      "This application's sign-in configuration is invalid.",
    );
  }

  const signInMethods = signInMethodsValue as string[];

  return {
    environmentId: environment.id,
    environmentName: environment.name,
    applicationName: environment.application.name,
    signInMethods,
    redirectUri: input.redirectUri,
    state: input.state,
    codeChallenge: input.codeChallenge,
    scopes,
  };
}

export function createOAuthAuthorizeUrl(
  context: HostedOAuthContext,
): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: context.environmentId,
    redirect_uri: context.redirectUri,
    state: context.state,
    code_challenge: context.codeChallenge,
    code_challenge_method: "S256",
  });

  if (context.scopes.length > 0) {
    query.set("scope", context.scopes.join(" "));
  }

  return `/oauth/authorize?${query.toString()}`;
}

export function createOAuthAuthenticationResponse(
  context: HostedOAuthContext,
  result:
    | {
        mfaRequired: true;
        challengeToken: string;
        expiresIn: number;
      }
    | {
        mfaRequired: false;
        session: {
          token: string;
          session: { expiresAt: Date };
        };
      },
): NextResponse {
  if (result.mfaRequired) {
    const query = new URLSearchParams({
      response_type: "code",
      client_id: context.environmentId,
      redirect_uri: context.redirectUri,
      state: context.state,
      code_challenge: context.codeChallenge,
      code_challenge_method: "S256",
      passwordless_mfa: "1",
    });

    if (context.scopes.length > 0) {
      query.set("scope", context.scopes.join(" "));
    }

    const isProduction = process.env.NODE_ENV === "production";
    const response = NextResponse.json(
      {
        mfaRequired: true,
        redirectTo: `/oauth/sign-in?${query.toString()}`,
      },
      {
        headers: {
          "Cache-Control": "no-store",
          Pragma: "no-cache",
        },
      },
    );

    response.cookies.set({
      name: isProduction
        ? "__Host-knock_mfa_challenge"
        : "knock_mfa_challenge",
      value: result.challengeToken,
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      expires: new Date(Date.now() + result.expiresIn * 1000),
    });

    return response;
  }

  const isProduction = process.env.NODE_ENV === "production";
  const response = NextResponse.json(
    { redirectTo: createOAuthAuthorizeUrl(context) },
    {
      headers: {
        "Cache-Control": "no-store",
        Pragma: "no-cache",
      },
    },
  );

  response.cookies.set({
    name: isProduction
      ? "__Host-knock_session"
      : "knock_session",
    value: result.session.token,
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    expires: result.session.session.expiresAt,
  });

  return response;
}

export function createOAuthCallbackUrl(
  context: HostedOAuthContext,
  code: string,
): string {
  // This function is only called after the exact URI has been allowlisted.
  const callback = new URL(context.redirectUri);

  callback.searchParams.set("code", code);
  callback.searchParams.set("state", context.state);

  return callback.toString();
}

export function createOAuthErrorCallbackUrl(
  context: HostedOAuthContext,
  error: "access_denied",
): string {
  // The redirect URI must have been validated against the environment allowlist.
  const callback = new URL(context.redirectUri);

  callback.searchParams.set("error", error);
  callback.searchParams.set("state", context.state);

  return callback.toString();
}
