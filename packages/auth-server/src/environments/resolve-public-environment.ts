import { prisma } from "database";

const SUPPORTED_SIGN_IN_METHODS = [
  "password",
  "email_otp",
  "magic_link",
  "google",
  "github",
] as const;

export type PublicSignInMethod =
  (typeof SUPPORTED_SIGN_IN_METHODS)[number];

export class PublicEnvironmentResolutionError extends Error {
  constructor() {
    super("Unable to resolve the application environment.");
    this.name = "PublicEnvironmentResolutionError";
  }
}

function validateSignInMethods(value: unknown): PublicSignInMethod[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new PublicEnvironmentResolutionError();
  }

  const methods: PublicSignInMethod[] = [];

  for (const method of value) {
    if (
      typeof method !== "string" ||
      !SUPPORTED_SIGN_IN_METHODS.includes(
        method as PublicSignInMethod,
      )
    ) {
      throw new PublicEnvironmentResolutionError();
    }

    if (methods.includes(method as PublicSignInMethod)) {
      throw new PublicEnvironmentResolutionError();
    }

    methods.push(method as PublicSignInMethod);
  }

  return methods;
}

export async function resolvePublicEnvironment(origin: string) {
  if (
    typeof origin !== "string" ||
    origin.length === 0 ||
    origin.length > 2048
  ) {
    throw new PublicEnvironmentResolutionError();
  }

  let parsedOrigin: URL;

  try {
    parsedOrigin = new URL(origin);
  } catch {
    throw new PublicEnvironmentResolutionError();
  }

  if (
    (parsedOrigin.protocol !== "https:" && parsedOrigin.protocol !== "http:") ||
    parsedOrigin.origin !== origin ||
    parsedOrigin.username.length > 0 ||
    parsedOrigin.password.length > 0 ||
    parsedOrigin.pathname !== "/" ||
    parsedOrigin.search.length > 0 ||
    parsedOrigin.hash.length > 0
  ) {
    throw new PublicEnvironmentResolutionError();
  }

  const hostname = parsedOrigin.hostname.toLowerCase();

  const isLocalDevelopmentHost =
    hostname === "localhost" || hostname === "127.0.0.1";

  if (parsedOrigin.protocol === "http:" && !isLocalDevelopmentHost) {
    throw new PublicEnvironmentResolutionError();
  }

  if (!isLocalDevelopmentHost && parsedOrigin.port.length > 0) {
    throw new PublicEnvironmentResolutionError();
  }

  const domains = await prisma.domain.findMany({
    where: {
      hostname,
      environment: isLocalDevelopmentHost
        ? {
            type: "DEVELOPMENT",
          }
        : undefined,
      ...(isLocalDevelopmentHost ? {} : { isVerified: true }),
    },
    select: {
      environmentId: true,
      environment: {
        select: {
          id: true,
          type: true,
          application: {
            select: {
              signInMethods: true,
            },
          },
        },
      },
    },
    take: 2,
  });

  if (domains.length !== 1) {
    throw new PublicEnvironmentResolutionError();
  }

  const match = domains[0];

  if (!match || match.environment.id !== match.environmentId) {
    throw new PublicEnvironmentResolutionError();
  }

  const signInMethods = validateSignInMethods(
    match.environment.application.signInMethods,
  );

  return {
    environmentId: match.environmentId,
    environmentType: match.environment.type,
    signInMethods,
  };
}
