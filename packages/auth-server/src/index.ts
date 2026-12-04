export {
  createSession,
  type CreateSessionInput,
} from "./sessions/create-session";

export {
  validateSession,
} from "./sessions/validate-session";

export {
  getPlatformDashboardData,
  getPlatformWorkspaceOptions,
} from "./platform/get-dashboard-data";

export {
  revokeSession,
} from "./sessions/revoke-session";
export {
  registerUser,
  type RegisterUserInput,
} from "./users/register-user";
export {
  isValidUsername,
  normalizeUsername,
} from "./users/username";

export {
  signIn,
  type SignInInput,
} from "./users/sign-in";

export {
  getRedisClient,
  closeRedisConnection,
  consumeRateLimit,
  type RateLimitInput,
  type RateLimitResult,
} from "./redis";

export {
  RateLimitExceededError,
} from "./errors/rate-limit-exceeded";

export {
  resolvePublicEnvironment,
  PublicEnvironmentResolutionError,
} from "./environments/resolve-public-environment";

export {
  createPlatformSession,
  type CreatePlatformSessionInput,
} from "./platform/create-platform-session";

export {
  validatePlatformSession,
} from "./platform/validate-platform-session";

export {
  revokePlatformSession,
} from "./platform/revoke-platform-session";

export {
  signInPlatform,
  PlatformAuthenticationError,
} from "./platform/sign-in";

export {
  registerPlatformOwner,
  PlatformOwnerRegistrationError,
} from "./platform/register-platform-owner";

export {
  createApplication,
  CreateApplicationError,
} from "./applications/create-application";

export {
  getApplicationDetails,
  GetApplicationError,
} from "./applications/get-application-details";

export {
  renameApplication,
  RenameApplicationError,
} from "./applications/rename-application";

export {
  createDomain,
  CreateDomainError,
} from "./domains/create-domain";

export {
  deleteDomain,
  DeleteDomainError,
} from "./domains/delete-domain";
export {
  requestDomainVerification,
  RequestDomainVerificationError,
} from "./domains/request-domain-verification";

export {
  verifyDomain,
  VerifyDomainError,
} from "./domains/verify-domain";


export {
  deleteApplication,
  DeleteApplicationError,
} from "./applications/delete-application";
export * from "./workspaces/members";

export {
  createWorkspace,
  WorkspaceCreationError,
} from "./workspaces/create-workspace";

export { createApiKey, listApiKeys, revokeApiKey, ApiKeyError } from "./api-keys/api-keys";

export {
  createSigningKey,
  listSigningKeys,
  rotateSigningKey,
  deactivateSigningKey,
  getEnvironmentJwks,
  SigningKeyError,
} from "./signing-keys/signing-keys";
export {
  issueAccessToken,
  verifyAccessToken,
  AccessTokenError,
  type AccessTokenClaims,
} from "./jwt/access-tokens";

export {
  registerOAuthRedirectUri,
  listOAuthRedirectUris,
  deleteOAuthRedirectUri,
  createAuthorizationCode,
  redeemAuthorizationCode,
  AuthorizationCodeError,
} from "./oauth/authorization-codes";
export {
  OAUTH_SCOPES,
  OAuthScopeError,
  normalizeOAuthScopes,
  validateOAuthScopeArray,
  type OAuthScope,
} from "./oauth/scopes";
export {
  createRefreshToken,
  rotateRefreshToken,
  revokeRefreshToken,
  RefreshTokenError,
} from "./sessions/refresh-tokens";
export {
  validateNewPassword,
  createEmailVerification,
  requestEmailVerification,
  verifyEmailAddress,
  requestPasswordReset,
  resetPassword,
} from "./users/account-security";

export {
  requestPlatformEmailVerification,
  verifyPlatformEmail,
} from "./platform/account-verification";
export {
  getUserProfile,
  updateUserProfile,
  deleteUserAccount,
  UserProfileError,
  type UpdateUserProfileInput,
} from "./users/user-profile";

export {
  listCustomerUsers,
  getCustomerUserDetails,
  UserDirectoryError,
  type ListCustomerUsersInput,
  type UserDirectoryStatus,
  setCustomerUserDisabledState,
  type SetCustomerUserDisabledStateInput,
} from "./users/user-directory";

export {
  updateCustomerUserProfile,
  requestCustomerUserPasswordReset,
  requestCustomerUserEmailVerification,
  setCustomerUserEmailVerified,
  getCustomerUserActivity,
  scheduleCustomerUserDeletion,
  restoreCustomerUser,
  purgeExpiredCustomerUsers,
  bulkSetCustomerUsersDisabledState,
  exportCustomerUsers,
  startCustomerUserImpersonation,
  issueCustomerUserImpersonationToken,
  endCustomerUserImpersonation,
  CustomerUserManagementError,
  type AdminCustomerUserProfileInput,
} from "./users/customer-user-management";

export {
  listUserSessions,
  revokeUserSession,
  revokeOtherUserSessions,
} from "./sessions/user-sessions";

export * from ".\/mfa\/enrollment";

export * from "./mfa/challenges";
export * from "./mfa/management";

export {
  signInWithSocialIdentity,
  SocialIdentityError,
  type SocialIdentityInput,
  type SocialIdentityProvider,
} from "./users/social-identity";

export * from "./users/social-account-linking";

export * from "./workspaces/permissions";

export {
  AdvancedSecurityError,
  getSecurityPolicy,
  updateSecurityPolicy,
  assertIpAllowed,
  blockIp,
  unblockIp,
  evaluateLoginRisk,
  trustDevice,
  revokeTrustedDevice,
  checkPasswordBreach,
  recordLoginEvent,
  getDeviceFingerprint,
  type SecurityPolicy,
} from "./security/advanced-security";

export * from "./organizations/organizations";
export * from "./organizations/organization-admin";
export * from "./organizations/organization-directory";
export * from "./organizations/organization-invitations";
export * from "./organizations/sso-config";
export * from "./organizations/scim";
export * from "./organizations/scim-provisioning";
export * from "./organizations/scim-groups";

export * from "./webhooks/security";

export * from "./webhooks/endpoints";
export * from "./webhooks/queue";
export * from "./webhooks/delivery";
export * from "./webhooks/delivery-operations";
export {
  requestPasswordlessSignIn,
  verifyPasswordlessSignIn,
  PasswordlessError,
  type PasswordlessMethod,
  type PasswordlessOAuthContext,
} from "./users/passwordless";
export {
  signInWithEnterpriseIdentity,
  EnterpriseIdentityError,
} from "./users/enterprise-identity";
export {
  listUserPasskeys,
  removeUserPasskey,
  startPasskeyRegistration,
  verifyPasskeyRegistration,
  startPasskeyAuthentication,
  verifyPasskeyAuthentication,
  PasskeyError,
} from "./passkeys/passkeys";

export {
  authenticateServiceAccount,
  createServiceAccount,
  listServiceAccounts,
  revokeServiceAccount,
  rotateServiceAccountSecret,
  ServiceAccountError,
} from "./service-accounts/service-accounts";

export {
  issueServiceAccountAccessToken,
  verifyServiceAccountAccessToken,
} from "./jwt/access-tokens";
export {
  listBillingPlans,
  getWorkspaceBillingOverview,
  updateWorkspaceBillingProfile,
  BillingError,
  type BillingErrorCode,
} from "./billing/billing";

export {
  receiveRazorpayBillingWebhook,
  RazorpayWebhookError,
  type RazorpayWebhookEnvelope,
} from "./billing/providers/razorpay-webhooks";
export { processRazorpaySubscriptionWebhook, RazorpaySubscriptionProcessingError } from "./billing/providers/razorpay-subscription-processor";
export { dispatchRazorpayBillingWebhook, RazorpayWebhookDispatchError } from "./billing/providers/razorpay-webhook-dispatcher";

export {
  processRazorpayPaymentWebhook,
  RazorpayPaymentProcessingError,
} from "./billing/providers/razorpay-payment-processor";

export {
  processRazorpayRefundWebhook,
  RazorpayRefundProcessingError,
} from "./billing/providers/razorpay-refund-processor";

export { createWorkspaceRefund } from "./billing/refunds";

export { cancelWorkspaceSubscription } from "./billing/subscriptions";
export { createWorkspaceSubscription } from "./billing/subscriptions";


export { renameWorkspace, RenameWorkspaceError } from "./workspaces/rename-workspace";
export {
  scheduleWorkspaceDeletion,
  cancelWorkspaceDeletion,
  deleteExpiredScheduledWorkspaces,
  WorkspaceDeletionError,
} from "./workspaces/workspace-deletion";
export {
  getWebhookDeliveryWorkerHealth,
} from "./webhooks/worker";

export {
  AuthenticationAnalyticsError,
  getAuthenticationAnalytics,
  updateAnalyticsRetention,
} from "./analytics/analytics";
