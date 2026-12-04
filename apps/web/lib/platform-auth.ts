import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { validatePlatformSession } from "@knock/auth-server";

const PLATFORM_SESSION_COOKIE =
  process.env.NODE_ENV === "production"
    ? "__Host-knock_platform_session"
    : "knock_platform_session";

export async function getPlatformSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PLATFORM_SESSION_COOKIE)?.value;

  if (!token) return null;

  return validatePlatformSession(token);
}

export async function getPlatformUser() {
  const session = await getPlatformSession();

  return session?.user ?? null;
}

export async function requirePlatformUser() {
  const session = await getPlatformSession();

  if (!session) {
    redirect("/sign-in");
  }

  return session.user;
}