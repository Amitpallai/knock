import { NextRequest } from "next/server";
import { getKnockSdk } from "@/lib/knock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return getKnockSdk().handlers().callback.GET(request);
}