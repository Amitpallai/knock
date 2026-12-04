import VerifyEmailForm from "./verify-email-form";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function safeReturnTo(value: string | undefined): string | undefined {
  if (
    !value ||
    !value.startsWith("/oauth/authorize?") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return undefined;
  }

  try {
    const parsed = new URL(value, "https://knock.invalid");

    if (
      parsed.origin !== "https://knock.invalid" ||
      parsed.pathname !== "/oauth/authorize"
    ) {
      return undefined;
    }

    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return undefined;
  }
}

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;

  return (
    <VerifyEmailForm
      token={single(params.token) ?? ""}
      returnTo={safeReturnTo(single(params.returnTo))}
    />
  );
}