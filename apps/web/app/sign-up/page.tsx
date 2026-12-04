import { redirect } from "next/navigation";
import { getPlatformSession } from "@/lib/platform-auth";
import SignUpForm from "./sign-up-form";

export const dynamic = "force-dynamic";

export default async function SignUpPage() {
  const session = await getPlatformSession();

  if (session) {
    redirect("/dashboard");
  }

  return <SignUpForm />;
}
