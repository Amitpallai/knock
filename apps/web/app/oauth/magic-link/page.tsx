import MagicLinkVerification from "./verification-form";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function MagicLinkPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";

  return <MagicLinkVerification token={token} />;
}
