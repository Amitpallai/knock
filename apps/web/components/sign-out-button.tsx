"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";

export default function SignOutButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function signOut() {
    setLoading(true);

    try {
      const response = await fetch("/api/v1/platform/sign-out", {
        method: "POST",
      });

      if (!response.ok) {
        throw new Error("Sign-out failed.");
      }

      router.replace("/sign-in");
      router.refresh();
    } catch {
      setLoading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={signOut}
      disabled={loading}
      title="Sign out"
      aria-label="Sign out"
      className="flex h-9 w-full items-center gap-2 rounded-lg px-3 text-sm font-medium text-zinc-600 outline-none transition-colors hover:bg-red-50 hover:text-red-700 focus-visible:ring-2 focus-visible:ring-violet-500/60 disabled:cursor-not-allowed disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-red-500/10 dark:hover:text-red-300 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
    >
      <LogOut className="size-4 shrink-0" aria-hidden="true" />
      <span className="truncate group-data-[collapsible=icon]:hidden">
        {loading ? "Signing out..." : "Sign out"}
      </span>
    </button>
  );
}