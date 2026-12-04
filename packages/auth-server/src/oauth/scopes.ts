export const OAUTH_SCOPES = [
  "profile:read",
  "email:read",
] as const;

export type OAuthScope = (typeof OAUTH_SCOPES)[number];

export class OAuthScopeError extends Error {
  constructor(message = "Invalid OAuth scopes.") {
    super(message);
    this.name = "OAuthScopeError";
  }
}

const ALLOWED_SCOPES = new Set<string>(OAUTH_SCOPES);

export function normalizeOAuthScopes(
  value: string | undefined,
): OAuthScope[] {
  if (value === undefined) {
    return [];
  }

  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 1000 ||
    value.trim() !== value ||
    !/^[A-Za-z0-9:._-]+(?: [A-Za-z0-9:._-]+)*$/.test(value)
  ) {
    throw new OAuthScopeError();
  }

  const scopes = value.split(" ");

  if (
    new Set(scopes).size !== scopes.length ||
    scopes.some((scope) => !ALLOWED_SCOPES.has(scope))
  ) {
    throw new OAuthScopeError(
      "The OAuth request contains an unsupported or duplicate scope.",
    );
  }

  return OAUTH_SCOPES.filter((scope) => scopes.includes(scope));
}

export function validateOAuthScopeArray(
  value: readonly unknown[],
): OAuthScope[] {
  if (!Array.isArray(value)) {
    throw new OAuthScopeError();
  }

  const scopes = value.map((scope) => {
    if (
      typeof scope !== "string" ||
      !ALLOWED_SCOPES.has(scope)
    ) {
      throw new OAuthScopeError();
    }

    return scope as OAuthScope;
  });

  if (new Set(scopes).size !== scopes.length) {
    throw new OAuthScopeError(
      "Duplicate OAuth scopes are not allowed.",
    );
  }

  return OAUTH_SCOPES.filter((scope) => scopes.includes(scope));
}
