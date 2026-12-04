import ResetPasswordForm from "./reset-password-form";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function safeOAuthReturnTo(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    !value.startsWith("/oauth/sign-in?") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return "";
  }

  try {
    const parsed = new URL(value, "https://knock.invalid");

    if (
      parsed.origin !== "https://knock.invalid" ||
      parsed.pathname !== "/oauth/sign-in"
    ) {
      return "";
    }

    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return "";
  }
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";
  const returnTo = safeOAuthReturnTo(params.returnTo);

  return <ResetPasswordForm token={token} returnTo={returnTo} />;
}