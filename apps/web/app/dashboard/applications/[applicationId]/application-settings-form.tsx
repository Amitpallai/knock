
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type ApplicationSettingsFormProps = {
  applicationId: string;
  initialName: string;
};

export function ApplicationSettingsForm({
  applicationId,
  initialName,
}: ApplicationSettingsFormProps) {
  const router = useRouter();

  const [name, setName] = useState(initialName);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError("");
    setSuccess("");

    const trimmedName = name.trim();

    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setError("Application name must be between 2 and 80 characters.");
      return;
    }

    if (trimmedName === initialName) {
      setError("Enter a different application name.");
      return;
    }

    setLoading(true);

    try {
      const response = await fetch(
        `/api/v1/platform/applications/${encodeURIComponent(applicationId)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          credentials: "same-origin",
          body: JSON.stringify({ name: trimmedName }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        setError(result.error ?? "Unable to rename application.");
        return;
      }

      setSuccess("Application renamed successfully.");
      router.refresh();
    } catch {
      setError("A network error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="max-w-xl space-y-4 rounded-xl border p-5"
    >
      <div>
        <label
          htmlFor="application-name"
          className="text-sm font-medium"
        >
          Application name
        </label>

        <input
          id="application-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          minLength={2}
          maxLength={80}
          required
          disabled={loading}
          className="mt-2 w-full rounded-lg border border-white/15 bg-transparent px-3 py-2 text-sm outline-none focus:border-violet-500"
          placeholder="Enter application name"
        />

        <p className="mt-2 text-xs text-muted-foreground">
          Your application ID and slug will remain unchanged.
        </p>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}

      {success && (
        <p role="status" className="text-sm text-green-400">
          {success}
        </p>
      )}

      <button
        type="submit"
        disabled={loading || name.trim() === initialName}
        className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {loading ? "Saving..." : "Save changes"}
      </button>
    </form>
  );
}
