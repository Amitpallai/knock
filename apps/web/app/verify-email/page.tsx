import { redirect } from "next/navigation";
import { getPlatformSession } from "@/lib/platform-auth";
import PlatformVerificationForm from "./verification-form";

export const dynamic = "force-dynamic";

function safeReturnTo(value?: string) {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return "/dashboard";
  }

  try {
    const url = new URL(value, "https://knock.invalid");

    if (url.origin !== "https://knock.invalid") {
      return "/dashboard";
    }

    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/dashboard";
  }
}

type PageProps = {
  searchParams: Promise<{
    token?: string;
    returnTo?: string;
  }>;
};

export default async function PlatformVerifyEmailPage({
  searchParams,
}: PageProps) {
  const [{ token, returnTo }, session] = await Promise.all([
    searchParams,
    getPlatformSession(),
  ]);

  const destination = safeReturnTo(returnTo);
  const validToken =
    typeof token === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(token)
      ? token
      : "";

  if (session && !validToken) {
    redirect(destination);
  }

  return (
    <PlatformVerificationForm
      token={validToken}
      returnTo={destination}
      email={session?.user.email ?? ""}
      authenticated={Boolean(session)}
      verified={Boolean(session?.user.emailVerifiedAt)}
    />
  );
}