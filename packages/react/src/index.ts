export {
  KnockClient,
  KnockError,
} from "./client";

export type {
  KnockClientOptions,
  KnockScope,
  KnockUser,
  KnockSession,
} from "./client";

export {
  KnockProvider,
  useAuth,
  useUser,
  useSession,
} from "./provider";

export type {
  KnockProviderProps,
} from "./provider";

export {
  SignedIn,
  SignedOut,
  SignIn,
  SignUp,
  SignInButton,
  SignUpButton,
  SignOutButton,
  UserButton,
  UserAvatar,
  UserProfile,
} from "./components";

export type {
  KnockButtonProps,
  KnockAuthComponentProps,
  KnockChildrenProps,
  KnockUserAvatarProps,
  KnockUserProfileProps,
} from "./components";

export {
  CreateOrganization,
  EmailVerification,
  MFASetup,
  PasskeyManager,
  PasswordReset,
  Protect,
  SessionManager,
  defaultKnockLabels,
} from "./account-components";

export type {
  KnockComponentLabels,
  KnockPasskey,
  KnockSessionItem,
} from "./account-components";

export {
  OrganizationSwitcher,
  OrganizationProfile,
  OrganizationList,
  OrganizationMembers,
  OrganizationInvitations,
  OrganizationRoleManager,
  OrganizationSecuritySettings,
  OrganizationDomainManager,
  OrganizationAuditHistory,
} from "./organization-components";

export type {
  KnockOrganization,
  KnockOrganizationInvitation,
  KnockOrganizationMember,
  KnockOrganizationRole,
  KnockOrganizationPolicies,
  KnockOrganizationDomain,
  KnockOrganizationAuditEvent,
} from "./organization-components";