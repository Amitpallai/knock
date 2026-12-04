import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { deleteExpiredScheduledWorkspaces } from "@knock/auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.Knock_WORKSPACE_CLEANUP_SECRET;
  const authorization = request.headers.get("authorization");
  if (!secret || !authorization?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(authorization.slice(7));
  const expected = Buffer.from(secret);
  return (
    supplied.length === expected.length && timingSafeEqual(supplied, expected)
  );
}

export async function POST(request: NextRequest) {
  if (!process.env.Knock_WORKSPACE_CLEANUP_SECRET) {
    return NextResponse.json(
      { error: "Workspace retention cleanup is not configured." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!isAuthorized(request)) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const result = await deleteExpiredScheduledWorkspaces();
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[Knock workspace retention cleanup]", error);
    return NextResponse.json(
      { error: "Workspace retention cleanup failed." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
