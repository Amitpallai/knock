import { NextRequest } from "next/server";
import { getKnockSdk } from "@/lib/knock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return getKnockSdk().handlers().refresh.POST(request);
}