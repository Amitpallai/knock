import type { Metadata } from "next";
import AcceptOrganizationInvitation from "./accept-organization-invitation";

export const metadata: Metadata = {
  title: "Accept organization invitation | Knock",
  description: "Accept an invitation to join an Knock organization.",
};

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AcceptOrganizationInvitationPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";

  return <AcceptOrganizationInvitation token={token} />;
}