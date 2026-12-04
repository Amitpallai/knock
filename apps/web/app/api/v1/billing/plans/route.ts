import { listBillingPlans } from "@knock/auth-server";
import { securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const plans = await listBillingPlans();

    return securityJson({ plans });
  } catch {
    console.error("[Knock billing plans] Request failed.");
    return securityJson(
      { error: "Unable to load billing plans." },
      500,
    );
  }
}