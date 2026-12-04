"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Props = {
  applicationId: string;
  applicationName: string;
};

export function DeleteApplication({ applicationId, applicationName }: Props) {
  const router = useRouter();

  const [confirmationName, setConfirmationName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  const matchesName = confirmationName.trim() === applicationName;

  async function handleDelete(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!matchesName || loading) {
      return;
    }

    setError("");
    setLoading(true);

    try {
      const response = await fetch(
        `/api/v1/platform/applications/${encodeURIComponent(applicationId)}`,
        {
          method: "DELETE",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            confirmationName: confirmationName.trim(),
          }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        setError(
          result.error || "Unable to delete this application. Please try again.",
        );
        return;
      }

      router.replace("/dashboard/applications");
      router.refresh();
    } catch {
      setError("A network error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function closeDialog() {
    if (loading) return;

    setDialogOpen(false);
    setConfirmationName("");
    setError("");
  }

  return (
    <section className="space-y-4 rounded-xl border border-red-500/30 p-5">
      <div>
        <h2 className="text-xl font-semibold text-red-600">
          Danger zone
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Permanently remove this application and all of its associated data.
        </p>
      </div>

      <button
        type="button"
        onClick={() => setDialogOpen(true)}
        className="rounded-lg border border-red-500/40 px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-500/10"
      >
        Delete application
      </button>

      {dialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeDialog();
            }
          }}
        >
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-application-title"
            aria-describedby="delete-application-description"
            className="w-full max-w-lg space-y-5 rounded-xl border bg-background p-6 shadow-xl"
          >
            <div>
              <h3
                id="delete-application-title"
                className="text-xl font-semibold text-red-600"
              >
                Permanently delete application?
              </h3>

              <p
                id="delete-application-description"
                className="mt-2 text-sm text-muted-foreground"
              >
                You are about to permanently delete{" "}
                <strong className="text-foreground">{applicationName}</strong>.
                This action cannot be undone.
              </p>
            </div>

            <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-4">
              <p className="text-sm font-medium text-red-600">
                The following data will also be deleted:
              </p>

              <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-muted-foreground">
                <li>All environments and their domains</li>
                <li>API keys and signing keys</li>
                <li>Users, sessions, and verification tokens</li>
                <li>Organizations and webhooks</li>
                <li>Application audit logs</li>
              </ul>
            </div>

            <form onSubmit={handleDelete} className="space-y-4">
              <div>
                <label
                  htmlFor="delete-application-confirmation"
                  className="text-sm font-medium"
                >
                  Type <strong>{applicationName}</strong> to confirm.
                </label>

                <input
                  id="delete-application-confirmation"
                  autoComplete="off"
                  value={confirmationName}
                  onChange={(event) => setConfirmationName(event.target.value)}
                  disabled={loading}
                  required
                  className="mt-2 w-full rounded-lg border bg-transparent px-3 py-2 text-sm outline-none focus:border-red-500"
                  placeholder={applicationName}
                />
              </div>

              {error && (
                <p role="alert" className="text-sm text-red-500">
                  {error}
                </p>
              )}

              <div className="flex flex-col-reverse justify-end gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={closeDialog}
                  disabled={loading}
                  className="rounded-lg border px-4 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={!matchesName || loading}
                  className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loading ? "Deleting..." : "Permanently delete"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}
