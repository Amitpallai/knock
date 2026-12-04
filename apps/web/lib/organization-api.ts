import {
  OrganizationAdminError,
  OrganizationError,
  OrganizationInvitationError,
  OrganizationScimError,
  OrganizationSsoError,
} from "@knock/auth-server";
import { securityJson } from "@/lib/account-security-api";

export function organizationErrorResponse(error: unknown) {
  if (
    typeof OrganizationAdminError === "function" &&
    error instanceof OrganizationAdminError
  ) {
    const status =
      error.code === "NOT_FOUND"
        ? 404
        : error.code === "ROLE_CONFLICT" || error.code === "ROLE_IN_USE"
          ? 409
          : error.code === "FORBIDDEN"
            ? 403
            : 400;

    return securityJson({ error: error.message, code: error.code }, status);
  }

  if (error instanceof OrganizationError) {
    const status =
      error.code === "NOT_FOUND" || error.code === "USER_NOT_FOUND"
        ? 404
        : error.code === "SLUG_CONFLICT" || error.code === "ALREADY_MEMBER"
          ? 409
          : error.code === "FORBIDDEN" || error.code === "OWNER_PROTECTED"
            ? 403
            : 400;

    return securityJson({ error: error.message, code: error.code }, status);
  }

  if (error instanceof OrganizationInvitationError) {
    const status =
      error.code === "NOT_FOUND" || error.code === "USER_NOT_FOUND"
        ? 404
        : error.code === "INVITATION_EXISTS" || error.code === "ALREADY_MEMBER"
          ? 409
          : error.code === "INVITATION_EXPIRED"
            ? 410
            : error.code === "RATE_LIMITED"
              ? 429
              : error.code === "FORBIDDEN" ||
                  error.code === "EMAIL_MISMATCH" ||
                  error.code === "EMAIL_NOT_VERIFIED"
                ? 403
                : 400;

    return securityJson({ error: error.message, code: error.code }, status);
  }

  if (error instanceof OrganizationSsoError) {
    const status =
      error.code === "NOT_FOUND"
        ? 404
        : error.code === "DOMAIN_CONFLICT"
          ? 409
          : error.code === "FORBIDDEN" || error.code === "SSO_REQUIRED"
            ? 403
            : error.code === "DOMAIN_UNVERIFIED" ||
                error.code === "CONFIGURATION_INVALID"
              ? 422
              : 400;

    return securityJson({ error: error.message, code: error.code }, status);
  }

  if (error instanceof OrganizationScimError) {
    const status =
      error.code === "NOT_FOUND"
        ? 404
        : error.code === "CONFLICT"
          ? 409
          : error.code === "FORBIDDEN"
            ? 403
            : error.code === "TOKEN_EXPIRED" ||
                error.code === "TOKEN_REVOKED" ||
                error.code === "TOKEN_INVALID"
              ? 401
              : 400;

    return securityJson({ error: error.message, code: error.code }, status);
  }

  console.error("[Knock organizations API]", error);
  return securityJson(
    { error: "Unable to process the organization request." },
    500,
  );
}
