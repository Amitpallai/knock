import { getPlatformSession } from "@/lib/platform-auth";
import { redirect } from "next/navigation";
import SignInForm from "./sign-in-form";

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

type SignInPageProps = {
  searchParams: Promise<{ returnTo?: string }>;
};

export default async function SignInPage({
  searchParams,
}: SignInPageProps) {
  const [{ returnTo }, session] = await Promise.all([
    searchParams,
    getPlatformSession(),
  ]);

  const destination = safeReturnTo(returnTo);

  if (session) {
    redirect(destination);
  }

  return <SignInForm returnTo={destination} />;
}