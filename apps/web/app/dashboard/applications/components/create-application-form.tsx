"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useRouter } from "next/navigation";

type SignInMethod = "password" | "email_otp" | "magic_link" | "google" | "github";
type Framework = "NEXTJS" | "REACT" | "NODE" | "OTHER";
type Workspace = { id: string; name: string; slug: string };

const signInOptions: { value: SignInMethod; title: string; icon: string }[] = [
  { value: "password", title: "Email and password", icon: "✉" },
  { value: "email_otp", title: "Email code", icon: "✉" },
  { value: "magic_link", title: "Magic link", icon: "✉" },
  { value: "google", title: "Google", icon: "G" },
  { value: "github", title: "GitHub", icon: "⌘" },
];

const typeOptions = [
  { value: "CONSUMER", title: "Consumer", icon: "◉", description: "Each user signs into their own personal account. You can add Organizations anytime." },
  { value: "B2B", title: "B2B", icon: "▣", description: "People collaborate in shared workspaces. We’ll enable Organizations for you." },
] as const;

// Above this many workspaces, radio cards turn into a dropdown.
const RADIO_CARD_LIMIT = 4;

const focusRing = "focus-visible:border-violet-500 focus-visible:ring-2 focus-visible:ring-violet-500/30";
const field = `h-10 w-full rounded-md border border-white/10 bg-[#34343c] px-3 text-sm text-white outline-none [color-scheme:dark] ${focusRing}`;
const card = "overflow-hidden rounded-xl border border-white/10 bg-[#19191d]";
const mockInput = "h-10 rounded-lg bg-[#242429] px-3 py-2 text-sm text-zinc-500";

function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-violet-500/15 text-sm font-semibold text-violet-300">
      {name.charAt(0).toUpperCase() || "?"}
    </span>
  );
}

function Badge({ n }: { n: number }) {
  return (
    <span className="flex size-6 items-center justify-center rounded-full bg-zinc-700 text-xs font-semibold">
      {n}
    </span>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <>
      <input type="checkbox" role="switch" checked={checked} onChange={onChange} aria-label={label} className="peer sr-only" />
      <span
        aria-hidden="true"
        className={`relative h-5 w-9 shrink-0 rounded-full transition peer-focus-visible:ring-2 peer-focus-visible:ring-violet-400 peer-disabled:opacity-50 ${
          checked ? "bg-violet-500" : "bg-zinc-700"
        } after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-white after:transition ${
          checked ? "after:translate-x-4" : ""
        }`}
      />
    </>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className={`size-4 shrink-0 text-zinc-400 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 8l5 5 5-5" />
    </svg>
  );
}

function WorkspaceSelect({
  id, labelId, workspaces, value, onChange, disabled,
}: {
  id: string;
  labelId: string;
  workspaces: Workspace[];
  value: string;
  onChange: (workspaceId: string) => void;
  disabled?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const selected = workspaces.find((w) => w.id === value);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  function openMenu() {
    const index = workspaces.findIndex((w) => w.id === value);
    setActiveIndex(index >= 0 ? index : 0);
    setOpen(true);
  }

  function closeMenu() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function choose(index: number) {
    const workspace = workspaces[index];
    if (!workspace) return;
    closeMenu();
    if (workspace.id !== value) onChange(workspace.id);
  }

  useEffect(() => {
    if (open) listRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(`${id}-option-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, id]);

  function onTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openMenu();
    }
  }

  function onListKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const last = workspaces.length - 1;
    switch (event.key) {
      case "ArrowDown": event.preventDefault(); setActiveIndex((i) => Math.min(i + 1, last)); break;
      case "ArrowUp": event.preventDefault(); setActiveIndex((i) => Math.max(i - 1, 0)); break;
      case "Home": event.preventDefault(); setActiveIndex(0); break;
      case "End": event.preventDefault(); setActiveIndex(last); break;
      case "Enter":
      case " ": event.preventDefault(); choose(activeIndex); break;
      case "Escape": event.preventDefault(); closeMenu(); break;
      case "Tab": setOpen(false); break;
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${labelId} ${id}`}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={onTriggerKeyDown}
        className={`flex h-14 w-full items-center gap-3 rounded-xl border border-white/10 bg-[#19191d] px-3 text-left text-sm text-white outline-none transition hover:bg-white/5 disabled:opacity-60 ${focusRing}`}
      >
        {selected && <Avatar name={selected.name} />}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{selected?.name ?? "Select a workspace"}</span>
          {selected && <span className="block truncate text-xs text-zinc-500">{selected.slug}</span>}
        </span>
        <Chevron open={open} />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-30 mt-2 w-full overflow-hidden rounded-xl border border-white/10 bg-[#222227] shadow-2xl">
          <div
            ref={listRef}
            role="listbox"
            tabIndex={-1}
            aria-labelledby={labelId}
            aria-activedescendant={`${id}-option-${activeIndex}`}
            onKeyDown={onListKeyDown}
            className="max-h-64 overflow-y-auto p-1.5 outline-none"
          >
            {workspaces.map((workspace, index) => (
              <div
                key={workspace.id}
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={workspace.id === value}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(index)}
                className={`flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-white ${index === activeIndex ? "bg-white/10" : ""}`}
              >
                <Avatar name={workspace.name} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{workspace.name}</span>
                  <span className="block truncate text-xs text-zinc-500">{workspace.slug}</span>
                </span>
                <svg aria-hidden="true" viewBox="0 0 20 20" className={`size-4 shrink-0 text-violet-400 ${workspace.id === value ? "" : "invisible"}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 10.5l4 4 8-9" />
                </svg>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function PreviewFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border border-white/10 bg-[#101013] shadow-2xl">
      {children}
      <div className="border-t border-white/5 py-3 text-center text-xs text-zinc-500">
        Secured by <span className="font-semibold text-zinc-400">Knock</span>
      </div>
    </div>
  );
}

export default function CreateApplicationForm({ workspaces }: { workspaces: Workspace[] }) {
  const router = useRouter();

  const [workspaceId, setWorkspaceId] = useState(workspaces[0]?.id ?? "");
  const [name, setName] = useState("My Application");
  const [applicationType, setApplicationType] = useState<"CONSUMER" | "B2B">("CONSUMER");
  const [signInMethods, setSignInMethods] = useState<SignInMethod[]>(["password", "email_otp", "magic_link", "google", "github"]);
  const [organizationsEnabled, setOrganizationsEnabled] = useState(false);
  const [framework, setFramework] = useState<Framework>("OTHER");
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [previewView, setPreviewView] = useState<"sign-in" | "organization">("sign-in");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const trimmedName = name.trim();
  const totalSteps = applicationType === "B2B" ? 3 : 2;
  const busy = loading || Boolean(success);
  const hasEmailSignIn = signInMethods.some((m) => ["password", "email_otp", "magic_link"].includes(m));
  const hasSocial = signInMethods.includes("google") || signInMethods.includes("github");
  const showOrgPreview =
    applicationType === "B2B" ||
    (step === 3 && organizationsEnabled && previewView === "organization");

  const slugPreview = useMemo(
    () =>
      name
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 50)
        .replace(/-+$/g, ""),
    [name],
  );

  function validate(upTo: 1 | 2 | 3): string {
    if (!workspaceId) return "Please select a workspace.";
    if (trimmedName.length < 2 || trimmedName.length > 80) return "Application name must be between 2 and 80 characters.";
    if (upTo >= 2 && signInMethods.length === 0) return "Select at least one sign-in method.";
    return "";
  }

  function advanceStep() {
    const message = validate(step === 1 ? 1 : 2);
    setError(message);
    if (!message) setStep(step === 1 ? 2 : 3);
  }

  function goBack() {
    setError("");
    if (step === 1) return router.push("/dashboard/applications");
    setStep(step === 3 ? 2 : 1);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");

    if (step < totalSteps) return advanceStep();

    const message = validate(3);
    if (message) return setError(message);

    setLoading(true);
    try {
      const response = await fetch("/api/v1/platform/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ workspaceId, name: trimmedName, applicationType, signInMethods, organizationsEnabled, framework }),
      });
      const result = await response.json();

      if (!response.ok) return setError(result.error || "Unable to create application.");

      const applicationId = result.application?.id;
      if (typeof applicationId !== "string" || !applicationId) {
        return setError("Application was created, but its setup page could not be opened.");
      }

      setSuccess("Application created. Opening your Knock setup guide...");
      router.push(`/dashboard/applications/${encodeURIComponent(applicationId)}/get-started`);
      router.refresh();
    } catch {
      setError("A network error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  if (workspaces.length === 0) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-white/10 bg-[#151519] p-8 text-center text-white">
        <h2 className="font-semibold">No workspaces available</h2>
        <p className="mx-auto mt-2 max-w-sm text-sm text-zinc-400">
          You need access to a workspace before you can create an application. Create one from the workspace menu in the header, or ask an owner to invite you.
        </p>
      </div>
    );
  }

  return (
    <div className="grid min-h-[calc(100vh-3.5rem)] bg-[#202024] text-white lg:grid-cols-2">
      <section className="flex min-w-0 flex-col px-6 py-6 sm:px-10 lg:px-[clamp(2rem,7vw,7rem)]">
        <div
          role="progressbar"
          aria-label="Application setup progress"
          aria-valuemin={1}
          aria-valuemax={totalSteps}
          aria-valuenow={step}
          aria-valuetext={`Step ${step} of ${totalSteps}`}
          className="mx-auto flex w-full max-w-[520px] items-center gap-2"
        >
          {Array.from({ length: totalSteps }, (_, index) => index + 1).map((item) => (
            <span key={item} className={`h-[3px] flex-1 rounded-full transition-colors ${item <= step ? "bg-violet-500" : "bg-zinc-700"}`} />
          ))}
        </div>

        <div className="mx-auto mt-10 w-full max-w-[520px]">
          <button type="button" onClick={goBack} disabled={busy} className="mb-8 inline-flex items-center gap-2 rounded text-sm font-medium text-zinc-400 outline-none transition hover:text-white focus-visible:ring-2 focus-visible:ring-violet-500/40 disabled:opacity-50">
            <span aria-hidden="true">←</span>
            {step === 1 ? "Applications" : "Back"}
          </button>

          <form onSubmit={handleSubmit} noValidate className="space-y-8">
            {step === 1 && (
              <>
                <section className="grid grid-cols-[28px_minmax(0,1fr)] gap-3">
                  <Badge n={1} />
                  <div>
                    <h1 className="text-base font-semibold">What type of application are you building?</h1>
                    <p className="mt-1 text-sm text-zinc-400">Select the type that best fits your use case:</p>
                    <fieldset disabled={busy} className="mt-4 grid gap-2">
                      <legend className="sr-only">Application type</legend>
                      {typeOptions.map((option) => {
                        const selected = applicationType === option.value;
                        return (
                          <label
                            key={option.value}
                            className={`flex cursor-pointer gap-3 rounded-xl border p-3 transition focus-within:ring-2 focus-within:ring-violet-500/40 ${
                              selected ? "border-violet-500/60 bg-[#19191d]" : "border-white/10 hover:border-white/20"
                            }`}
                          >
                            <input
                              type="radio"
                              name="application-type"
                              value={option.value}
                              checked={selected}
                              onChange={() => {
                                setApplicationType(option.value);
                                setOrganizationsEnabled(option.value === "B2B");
                              }}
                              className="sr-only"
                            />
                            <span className={`mt-0.5 text-lg ${selected ? "text-violet-400" : "text-zinc-400"}`} aria-hidden="true">{option.icon}</span>
                            <span>
                              <span className="block text-sm font-semibold">{option.title}</span>
                              <span className="mt-1 block max-w-sm text-xs leading-4 text-zinc-400">{option.description}</span>
                            </span>
                          </label>
                        );
                      })}
                    </fieldset>
                  </div>
                </section>

                <section className="grid grid-cols-[28px_minmax(0,1fr)] gap-3">
                  <Badge n={2} />
                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <label htmlFor="application-name" className="text-base font-semibold">Application name</label>
                      <span className="text-xs tabular-nums text-zinc-500">{name.length}/80</span>
                    </div>
                    <p className="mt-1 text-sm text-zinc-400">We generated one for you. Change it anytime.</p>
                    <input
                      id="application-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={80}
                      required
                      autoComplete="off"
                      disabled={busy}
                      aria-describedby="application-slug"
                      className={`mt-4 ${field}`}
                    />
                    <p id="application-slug" className="mt-2 text-xs text-zinc-500">
                      Slug: <code className="font-mono text-zinc-300">{slugPreview || "your-application"}</code>
                    </p>
                  </div>
                </section>

                <section className="grid grid-cols-[28px_minmax(0,1fr)] gap-3">
                  <Badge n={3} />
                  <div className="space-y-4">
                    <div>
                      <p id="workspace-label" className="text-sm font-semibold">Workspace</p>
                      {workspaces.length === 1 ? (
                        <div className={`mt-2 flex items-center gap-3 p-3 ${card}`}>
                          <Avatar name={workspaces[0]!.name} />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium">{workspaces[0]!.name}</span>
                            <span className="block truncate text-xs text-zinc-500">{workspaces[0]!.slug}</span>
                          </span>
                        </div>
                      ) : workspaces.length <= RADIO_CARD_LIMIT ? (
                        <div role="radiogroup" aria-labelledby="workspace-label" className="mt-2 grid gap-2 sm:grid-cols-2">
                          {workspaces.map((workspace) => {
                            const checked = workspace.id === workspaceId;
                            return (
                              <label
                                key={workspace.id}
                                className={`flex cursor-pointer items-center gap-2 rounded-lg border p-2.5 transition focus-within:ring-2 focus-within:ring-violet-500/40 ${
                                  checked ? "border-violet-500 bg-violet-500/10" : "border-white/10 hover:bg-white/5"
                                }`}
                              >
                                <input type="radio" name="workspace" value={workspace.id} checked={checked} disabled={busy} onChange={() => setWorkspaceId(workspace.id)} className="accent-violet-500" />
                                <span className="truncate text-sm">{workspace.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="mt-2">
                          <WorkspaceSelect id="workspace" labelId="workspace-label" workspaces={workspaces} value={workspaceId} onChange={setWorkspaceId} disabled={busy} />
                        </div>
                      )}
                    </div>
                    <div>
                      <label htmlFor="application-framework" className="text-sm font-semibold">Primary framework</label>
                      <select id="application-framework" value={framework} onChange={(e) => setFramework(e.target.value as Framework)} disabled={busy} className={`mt-2 ${field}`}>
                        <option value="NEXTJS">Next.js</option>
                        <option value="REACT">React</option>
                        <option value="NODE">Node.js</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </div>
                  </div>
                </section>
              </>
            )}

            {step === 2 && (
              <section>
                <h1 className="text-base font-semibold">Customize options</h1>
                <p className="mt-1 text-sm text-zinc-400">Choose the sign-in methods available to your users. You can change these anytime.</p>
                <fieldset disabled={busy} className={`mt-5 ${card}`}>
                  <legend className="sr-only">Sign-in options</legend>
                  <div className="divide-y divide-white/5">
                    {signInOptions.map((option) => {
                      const enabled = signInMethods.includes(option.value);
                      return (
                        <label key={option.value} className="flex cursor-pointer items-center gap-3 px-3 py-3 hover:bg-white/[0.03]">
                          <span className="flex size-6 items-center justify-center rounded-md bg-white/5 text-xs text-zinc-300" aria-hidden="true">{option.icon}</span>
                          <span className="flex-1 text-sm font-medium">{option.title}</span>
                          <Toggle
                            checked={enabled}
                            label={option.title}
                            onChange={() =>
                              setSignInMethods((cur) => (enabled ? cur.filter((m) => m !== option.value) : [...cur, option.value]))
                            }
                          />
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </section>
            )}

            {step === 3 && (
              <section>
                <h1 className="text-base font-semibold">{organizationsEnabled ? "Organizations is enabled" : "Organization setup"}</h1>
                <p className="mt-1 text-sm text-zinc-400">
                  {applicationType === "B2B"
                    ? "You’re building for teams, so your application includes multi-tenancy:"
                    : "Organizations are optional for consumer applications and can be enabled now or later."}
                </p>
                <div className={`mt-5 bg-[#111114] ${card}`}>
                  <label className="flex cursor-pointer items-center justify-between gap-3 border-b border-white/5 px-4 py-3">
                    <span className="text-sm font-semibold">Organizations (Multi-tenancy)</span>
                    <Toggle checked={organizationsEnabled} label="Enable organizations" onChange={() => setOrganizationsEnabled((v) => !v)} />
                  </label>
                  <ul className={`space-y-3 px-4 py-4 text-sm transition-opacity ${organizationsEnabled ? "text-zinc-300" : "text-zinc-500 opacity-60"}`}>
                    {["People collaborate inside shared workspaces", "Admins invite members and manage roles", "Organization support can be configured later"].map((text) => (
                      <li key={text} className="flex gap-2">
                        <span className={organizationsEnabled ? "text-violet-400" : "text-zinc-600"} aria-hidden="true">✓</span>
                        {text}
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}

            {error && (
              <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</p>
            )}
            {success && (
              <p role="status" className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">{success}</p>
            )}

            <div className="flex gap-3 pt-1">
              {step > 1 && (
                <button type="button" disabled={busy} onClick={goBack} className="h-11 flex-1 rounded-lg bg-[#34343c] px-4 text-sm font-semibold text-white outline-none transition hover:bg-[#41414a] focus-visible:ring-2 focus-visible:ring-violet-500/50 disabled:opacity-50">
                  Back
                </button>
              )}
              <button
                type={step < totalSteps ? "button" : "submit"}
                onClick={step < totalSteps ? advanceStep : undefined}
                disabled={busy}
                className="h-11 flex-1 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white outline-none transition hover:bg-violet-500 focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#202024] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {step < totalSteps ? "Next" : loading ? "Creating..." : "Create application"}
              </button>
            </div>
          </form>
        </div>
      </section>

      <aside className="relative flex min-h-[500px] items-center justify-center overflow-hidden border-t border-white/5 bg-[#19191d] px-5 py-12 lg:border-l lg:border-t-0">
        <div aria-hidden="true" className="absolute inset-[8%] border border-dashed border-white/10" />
        <div className="relative w-full max-w-[465px]">
          {applicationType !== "B2B" && step === 3 && organizationsEnabled && (
            <div className="mb-4 flex justify-center gap-2" role="group" aria-label="Preview screen">
              {(["sign-in", "organization"] as const).map((view) => (
                <button
                  key={view}
                  type="button"
                  aria-pressed={previewView === view}
                  onClick={() => setPreviewView(view)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-violet-500/50 ${
                    previewView === view ? "bg-white/10 text-white" : "text-zinc-400 hover:text-white"
                  }`}
                >
                  {view === "sign-in" ? "Sign-in" : "Organization"}
                </button>
              ))}
            </div>
          )}

          {showOrgPreview ? (
            <PreviewFrame>
              <div className="p-5">
                <h2 className="text-base font-semibold">Set up your organization</h2>
                <p className="mt-1 text-sm text-zinc-400">Enter your organization details to continue</p>
                <div className="mt-6">
                  <p className="text-sm font-semibold">Logo</p>
                  <div className="mt-2 flex items-center gap-3">
                    <div className="grid size-14 place-items-center rounded-lg border border-dashed border-white/15 text-zinc-500">↑</div>
                    <span className="rounded-md border border-white/10 px-3 py-2 text-xs">Upload</span>
                  </div>
                  <p className="mt-2 text-xs text-zinc-500">Recommended size 1:1, up to 10MB.</p>
                </div>
                <div className="mt-5">
                  <p className="text-sm font-semibold">Name</p>
                  <div className={`mt-2 ${mockInput} text-zinc-400`}>My Organization</div>
                </div>
                <div className="mt-5 flex justify-end">
                  <span className="rounded-md bg-white px-4 py-2 text-sm font-semibold text-black">Continue</span>
                </div>
              </div>
              <div className="border-t border-white/5 px-5 py-3 text-center text-xs text-zinc-400">Signed in as jane@example.com</div>
            </PreviewFrame>
          ) : (
            <PreviewFrame>
              <div className="px-6 py-8 sm:px-10">
                <h2 className="text-center text-lg font-bold break-words">Sign in to {trimmedName || "My Application"}</h2>
                <p className="mt-2 text-center text-sm text-zinc-400">Welcome back! Please sign in to continue</p>

                {signInMethods.length === 0 && (
                  <p className="mt-7 rounded-lg border border-dashed border-white/10 px-4 py-6 text-center text-sm text-zinc-500">
                    Turn on a sign-in method to see it here.
                  </p>
                )}

                <div className="mt-7 space-y-3 empty:hidden">
                  {signInMethods.includes("google") && (
                    <div className="flex h-10 items-center justify-center gap-2 rounded-lg border border-white/10 text-sm font-semibold">
                      <span aria-hidden="true" className="font-bold text-blue-400">G</span>
                      Continue with Google
                    </div>
                  )}
                  {signInMethods.includes("github") && (
                    <div className="flex h-10 items-center justify-center gap-2 rounded-lg border border-white/10 text-sm font-semibold">
                      <span aria-hidden="true">⌘</span>
                      Continue with GitHub
                    </div>
                  )}
                </div>

                {hasEmailSignIn && hasSocial && (
                  <div className="my-6 flex items-center gap-3 text-xs text-zinc-500">
                    <span className="h-px flex-1 bg-white/10" />or<span className="h-px flex-1 bg-white/10" />
                  </div>
                )}

                {hasEmailSignIn && (
                  <div className={`space-y-4 ${hasSocial ? "" : "mt-7"}`}>
                    <div>
                      <p className="mb-2 text-sm font-semibold">Email address</p>
                      <div className={mockInput}>Enter your email address</div>
                    </div>
                    {signInMethods.includes("password") && (
                      <div>
                        <p className="mb-2 text-sm font-semibold">Password</p>
                        <div className={mockInput}>Enter your password</div>
                      </div>
                    )}
                    <div className="flex h-10 items-center justify-center rounded-lg bg-white text-sm font-semibold text-black">Continue</div>
                  </div>
                )}
              </div>
              <div className="border-t border-white/5 py-3 text-center text-sm text-zinc-400">
                Don’t have an account? <span className="font-medium text-white">Sign up</span>
              </div>
            </PreviewFrame>
          )}
          <p className="mt-5 text-center text-sm text-zinc-400">This is a preview</p>
        </div>
      </aside>
    </div>
  );
}