import type { Metadata } from "next";
import AccountPortal from "./account-portal";

export const metadata: Metadata = {
  title: "Your account | Knock",
  description: "Manage your profile and active sessions.",
};

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default function AccountPage() {
  return <AccountPortal />;
}
