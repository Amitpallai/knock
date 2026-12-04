"use client";

import { Inter } from "next/font/google";
import { useEffect, useState, type ReactNode } from "react";

const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600", "700"] });

/* ---------- social sign-on icons (inline SVG, no external assets) ---------- */
const I = {
  google: (
    <svg viewBox="0 0 24 24" className="h-6 w-6">
      <path fill="#4285F4" d="M22 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.6a4.8 4.8 0 01-2.1 3.1v2.6h3.4c2-1.8 3.1-4.5 3.1-7.6z" />
      <path fill="#34A853" d="M12 22.5c2.8 0 5.2-.9 6.9-2.5l-3.4-2.6c-.9.6-2.1 1-3.5 1-2.7 0-5-1.8-5.8-4.3H2.7v2.7A10.5 10.5 0 0012 22.5z" />
      <path fill="#FBBC05" d="M6.2 14.1a6.3 6.3 0 010-4.2V7.2H2.7a10.5 10.5 0 000 9.6z" />
      <path fill="#EA4335" d="M12 5.8c1.5 0 2.9.5 4 1.6l3-3A10.5 10.5 0 002.7 7.2l3.5 2.7C7 7.6 9.3 5.8 12 5.8z" />
    </svg>
  ),
  github: (
    <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor">
      <path d="M12 .5a11.5 11.5 0 00-3.64 22.41c.58.1.79-.250.79-.560v-2c-3.2.700-3.88-1.38-3.88-1.38-.52-1.33-1.28-1.69-1.28-1.69-1.04-.710.08-.700.08-.700 1.15.080 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.960.1-.750.4-1.25.730-1.54-2.55-.290-5.24-1.28-5.24-5.69 0-1.26.450-2.28 1.18-3.09-.120-.290-.510-1.46.110-3.05 0 0 .970-.310 3.17 1.18a11 11 0 015.78 0c2.2-1.49 3.17-1.18 3.17-1.18.620 1.59.230 2.76.110 3.05.740.81 1.18 1.83 1.18 3.09 0 4.42-2.7 5.4-5.27 5.68.410.36.780 1.06.780 2.14v3.17c0 .310.21.670.8.560A11.5 11.5 0 0012 .5z" />
    </svg>
  ),
  microsoft: (
    <svg viewBox="0 0 24 24" className="h-6 w-6">
      <rect x="2" y="2" width="9.5" height="9.5" fill="#F25022" />
      <rect x="12.5" y="2" width="9.5" height="9.5" fill="#7FBA00" />
      <rect x="2" y="12.5" width="9.5" height="9.5" fill="#00A4EF" />
      <rect x="12.5" y="12.5" width="9.5" height="9.5" fill="#FFB900" />
    </svg>
  ),
  discord: (
    <svg viewBox="0 0 24 24" className="h-6 w-6">
      <rect x="2" y="4" width="20" height="16" rx="6" fill="#5865F2" />
      <circle cx="8.5" cy="12" r="2" fill="#fff" />
      <circle cx="15.5" cy="12" r="2" fill="#fff" />
    </svg>
  ),
  x: (
    <svg viewBox="0 0 24 24" className="h-5 w-5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
      <path d="M4 4l16 16M20 4L4 20" />
    </svg>
  ),
  linkedin: (
    <svg viewBox="0 0 24 24" className="h-6 w-6">
      <rect x="2" y="2" width="20" height="20" rx="4" fill="#0A66C2" />
      <path d="M7 10v7M7 7v.1M11 17v-7M11 13c0-2 1.2-3 2.8-3s2.2 1 2.2 2.8V17" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  ),
  facebook: (
    <svg viewBox="0 0 24 24" className="h-7 w-7">
      <circle cx="12" cy="12" r="10.5" fill="#1877F2" />
      <path d="M13.5 20v-7h2.3l.4-2.8h-2.7V8.5c0-.8.3-1.4 1.4-1.4h1.4V4.6c-.3 0-1.1-.1-2.1-.1-2.1 0-3.5 1.3-3.5 3.6v2.1H8.4V13h2.3v7z" fill="#fff" />
    </svg>
  ),
  slack: (
    <svg viewBox="0 0 24 24" className="h-6 w-6">
      <rect x="10" y="2" width="4" height="9" rx="2" fill="#36C5F0" />
      <rect x="13" y="10" width="9" height="4" rx="2" fill="#2EB67D" />
      <rect x="10" y="13" width="4" height="9" rx="2" fill="#ECB22E" />
      <rect x="2" y="10" width="9" height="4" rx="2" fill="#E01E5A" />
    </svg>
  ),
  spotify: (
    <svg viewBox="0 0 24 24" className="h-7 w-7">
      <circle cx="12" cy="12" r="10.5" fill="#1DB954" />
      <g fill="none" stroke="#fff" strokeLinecap="round">
        <path d="M6.5 9.2c3.5-1 7.5-.7 10.5 1" strokeWidth="1.9" />
        <path d="M7 12.3c3-.8 6.2-.5 8.8 1" strokeWidth="1.6" />
        <path d="M7.5 15.2c2.5-.6 4.8-.4 7 .8" strokeWidth="1.4" />
      </g>
    </svg>
  ),
  twitch: (
    <svg viewBox="0 0 24 24" className="h-6 w-6">
      <path d="M4 3h17v11l-4 4h-4l-3 3v-3H4z" fill="#9146FF" />
      <path d="M12 7.5v4M16.5 7.5v4" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  ),
};

type Orbit = { r: number; dur: number; rev?: boolean; icons?: { icon: ReactNode; a: number }[] };

const ORBITS: Orbit[] = [
  { r: 330, dur: 140, icons: [{ icon: I.google, a: 182 }, { icon: I.github, a: 2 }] },
  { r: 450, dur: 170, rev: true, icons: [{ icon: I.slack, a: 211 }, { icon: I.discord, a: 328 }, { icon: I.microsoft, a: 144 }, { icon: I.spotify, a: 30 }] },
  { r: 510, dur: 200, icons: [{ icon: I.linkedin, a: 188 }, { icon: I.x, a: 352 }] },
  { r: 570, dur: 230, rev: true, icons: [{ icon: I.twitch, a: 169 }, { icon: I.facebook, a: 10 }] },
  { r: 690, dur: 280 },
  { r: 810, dur: 340, rev: true },
];

const NAV = ["Products", "Docs", "Changelog", "Company", "AI", "Pricing"];
const BRANDS = ["Meta", "Browserbase", "Inngest", "David AI", "Braintrust", "Durable", "OpenRouter", "Higgsfield", "Upstash", "Cartesia"];

function Icon({ children, tone }: { children: ReactNode; tone: string }) {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white" style={{ background: tone }}>
      {children}
    </span>
  );
}

export default function Page() {
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem("theme"); } catch {}
    const initial = saved === "dark" || saved === "light" ? saved : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    setTheme(initial);
  }, []);

  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try { localStorage.setItem("theme", next); } catch {}
  };

  return (
    <main data-theme={theme} className={`${inter.className} theme min-h-screen bg-[var(--page)] transition-colors duration-300`}>
      <style>{`
        .theme { --page:#f1f1f2; --card:#fff; --float:#fff; --border:#e5e5e8; --orbit:#e9eaee; --text:#0a0a0b; --text2:#3f3f46; --muted:#52525b; --subtle:#9a9aa3; --btn:#000; --btn-fg:#fff; --ghost:#f4f4f5; --badge:#fff; --glow:124,108,255; --glow-a:.42; color-scheme:light; }
        .theme[data-theme="dark"] { --page:#050507; --card:#0e0e13; --float:#17171e; --border:#26262f; --orbit:#23232c; --text:#fafafa; --text2:#d4d4d8; --muted:#a1a1aa; --subtle:#71717a; --btn:#fff; --btn-fg:#0a0a0b; --ghost:#1a1a22; --badge:#1b1b23; --glow:124,108,255; --glow-a:.35; color-scheme:dark; }
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes spin-rev { to { transform: rotate(-360deg); } }
        @keyframes breathe { 0%,100% { opacity:.55; transform:translate(-50%,-50%) scale(1); } 50% { opacity:.95; transform:translate(-50%,-50%) scale(1.15); } }
        @keyframes bob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-5px); } }
        @keyframes rise { from { opacity:0; transform: translateY(14px); } to { opacity:1; transform:none; } }
        .orbit { position:absolute; left:50%; top:50%; border-radius:9999px; border:1px solid var(--orbit); animation: spin var(--d) linear infinite; }
        .orbit.rev { animation-name: spin-rev; }
        .arc { position:absolute; inset:-1px; border-radius:9999px;
          background: conic-gradient(from 0deg, transparent 0 86%, #8b7bff 100%);
          -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 1.5px), #000 calc(100% - 1.5px));
                  mask: radial-gradient(farthest-side, transparent calc(100% - 1.5px), #000 calc(100% - 1.5px)); }
        .slot { position:absolute; left:50%; top:50%; width:0; height:0; }
        .badge { position:absolute; left:-28px; top:-28px; width:56px; height:56px; border-radius:9999px; background:var(--badge); color:var(--text);
          display:flex; align-items:center; justify-content:center;
          box-shadow: 0 6px 20px rgba(0,0,0,.12), 0 0 0 1px var(--border);
          animation: spin-rev var(--d) linear infinite; }
        .badge.rev { animation-name: spin; }
        .glow { position:absolute; left:50%; top:76%; width:520px; height:300px; border-radius:9999px;
          background: radial-gradient(closest-side, rgba(var(--glow),var(--glow-a)), rgba(var(--glow),0)); filter: blur(30px);
          animation: breathe 6s ease-in-out infinite; }
        .stage { mask-image: linear-gradient(to bottom, transparent 0, #000 14%, #000 74%, transparent 90%);
                 -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 14%, #000 74%, transparent 90%); }
        .c1 { animation: bob 5s ease-in-out infinite; }
        .c2 { animation: bob 5s ease-in-out .6s infinite; }
        .c3 { animation: bob 5s ease-in-out 1.2s infinite; }
        .hero > * { animation: rise .7s cubic-bezier(.2,.7,.2,1) both; }
        .hero > *:nth-child(2) { animation-delay: .08s; } .hero > *:nth-child(3) { animation-delay: .16s; }
        .hero > *:nth-child(4) { animation-delay: .24s; } .hero > *:nth-child(5) { animation-delay: .32s; }
        @media (max-width: 900px) { .stage { display:none; } }
        @media (prefers-reduced-motion: reduce) { .orbit,.badge,.glow,.c1,.c2,.c3,.hero > * { animation: none !important; } }
      `}</style>

      <section className="relative mx-auto flex min-h-[890px] max-w-full flex-col overflow-hidden  bg-[var(--card)] transition-colors duration-300">
        {/* animated background */}
        <div className="stage pointer-events-none absolute inset-0" aria-hidden>
          <div className="absolute left-1/2 top-[45%]">
            {ORBITS.map((o, i) => (
              <div
                key={o.r}
                className={`orbit ${o.rev ? "rev" : ""}`}
                style={{ width: o.r * 2, height: o.r * 2, marginLeft: -o.r, marginTop: -o.r, ["--d" as string]: `${o.dur}s` }}
              >
                {i % 2 === 0 && <div className="arc" />}
                {o.icons?.map((it, k) => (
                  <div key={k} className="slot" style={{ transform: `rotate(${it.a}deg) translateX(${o.r}px) rotate(${-it.a}deg)` }}>
                    <div className={`badge ${o.rev ? "rev" : ""}`} style={{ ["--d" as string]: `${o.dur}s` }}>
                      {it.icon}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="glow" />
        </div>

        {/* nav */}
        <nav className="relative z-10 mx-4 mt-4 flex items-center justify-between rounded-2xl border border-[var(--border)] bg-[var(--card)] px-[18px] py-[14px] shadow-[0_8px_24px_rgba(20,24,40,.05)] lg:mx-[152px]">
          <a href="/" className="flex items-center gap-2 text-[21px] font-semibold tracking-tight text-[var(--text)]">
            <svg viewBox="0 0 24 24" className="h-6 w-6">
              <circle cx="12" cy="12" r="4" fill="#6C47FF" />
              <path d="M20.2 4.8l-3.3 3.3a6.6 6.6 0 010 7.8l3.3 3.3a1 1 0 001.5 0 1 1 0 000-1.4" fill="none" />
              <path d="M19.6 3.6l-3 3a6.5 6.5 0 010 10.8l3 3c.4.4 1 .4 1.4 0 .4-.4.4-1 0-1.4l-2.3-2.3a9.5 9.5 0 000-9.4l2.3-2.3c.4-.4.4-1 0-1.4a1 1 0 00-1.4 0z" fill="currentColor" />
            </svg>
            Knock
          </a>
          <ul className="hidden items-center gap-7 text-[14px] text-[var(--muted)] md:flex">
            {NAV.map((n) => (
              <li key={n}>
                <a href="#" className="transition-colors hover:text-[var(--text)]">{n}</a>
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggle}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              title={theme === "dark" ? "Light mode" : "Dark mode"}
              className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--ghost)] text-[var(--text2)] transition-colors hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6C47FF]"
            >
              {theme === "dark" ? (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
              ) : (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z" /></svg>
              )}
            </button>
            <a href="/sign-in" className="rounded-lg border border-[var(--border)] bg-[var(--ghost)] px-3.5 py-2 text-[13px] font-medium text-[var(--text2)] hover:opacity-80">Sign in</a>
            <a href="/sign-up" className="rounded-lg bg-[var(--btn)] px-4 py-2 text-[13px] font-medium text-[var(--btn-fg)] hover:opacity-85">Sign up</a>
          </div>
        </nav>

        {/* hero */}
        <div className="hero relative z-10 mx-auto mt-[88px] flex max-w-[640px] flex-col items-center px-5 text-center">
          <div className="flex items-center gap-5 text-[14px] text-[var(--muted)]">
            <span className="flex items-center gap-1.5">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="#6C47FF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></svg>
              SOC 2 Type 2 compliant
            </span>
            <span className="flex items-center gap-1.5">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="#6C47FF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></svg>
              CCPA compliant
            </span>
          </div>

          <h1 className="mt-5 text-[44px] font-semibold leading-[1.08] tracking-[-0.035em] text-[var(--text)] sm:text-[60px]">
            Everything you need for authentication
          </h1>
          <p className="mt-5 max-w-[420px] text-[16px] leading-[1.55] text-[var(--muted)]">
            More than APIs. The complete user layer for modern apps.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <a href="/sign-up" className="rounded-xl bg-[var(--btn)] px-[17px] py-[11px] text-[14px] font-medium text-[var(--btn-fg)] transition-transform hover:-translate-y-0.5">Start building free</a>
            <a href="https://clerk.com/mcp" className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-[17px] py-[11px] text-[14px] font-medium text-[var(--text2)] transition-colors hover:bg-[var(--ghost)]">Install the MCP</a>
          </div>

          {/* feature stack */}
          <div className="relative mt-[44px] h-[170px] w-[360px] text-left">
            <div className="c1 absolute inset-x-0 top-0 z-30 flex items-center gap-3 rounded-xl bg-[var(--float)] px-3 py-2.5 shadow-[0_10px_30px_rgba(80,60,200,.14)] ring-1 ring-[var(--border)]">
              <Icon tone="#ef4444">!</Icon>
              <div>
                <p className="text-[13px] font-medium text-[var(--text)]">Fraudulent sign-ups detected</p>
                <p className="mt-0.5 text-[11px] text-[var(--muted)]">bad_actor+1@example.com · Blocked Aug 4 at 14:09</p>
              </div>
            </div>
            <div className="c2 absolute left-5 right-5 top-[58px] z-20 flex items-center gap-3 rounded-xl bg-[var(--float)] px-3 py-2.5 shadow-[0_10px_30px_rgba(80,60,200,.12)] ring-1 ring-[var(--border)]">
              <Icon tone="#6C47FF">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="4" y="5" width="16" height="11" rx="1.5" /><path d="M2 19h20" /></svg>
              </Icon>
              <div className="flex-1">
                <p className="text-[13px] font-medium text-[var(--text)]">MacBook Pro · Chrome</p>
                <p className="mt-0.5 text-[11px] text-[var(--muted)]">San Francisco, CA</p>
              </div>
              <span className="rounded-md border border-[var(--border)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">Sign out</span>
            </div>
            <div className="c3 absolute left-10 right-10 top-[108px] z-10 flex items-center gap-3 rounded-xl bg-[var(--float)] px-3 py-2.5 shadow-[0_10px_30px_rgba(80,60,200,.10)] ring-1 ring-[var(--border)]">
              <Icon tone="#22c55e">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l4.5 4.5L19 7" /></svg>
              </Icon>
              <div className="min-w-0">
                <p className="text-[12px] font-medium text-[var(--text)]">Security alert</p>
                <p className="truncate text-[11px] text-[var(--subtle)]">Your security passcode is 764676</p>
              </div>
            </div>
          </div>
        </div>

        {/* trusted by */}
        <div className="relative z-10 mt-auto px-6 pb-10 pt-10 text-center">
          <p className="text-[13px] text-[var(--subtle)]">Trusted around the world · Free for your first 50,000 monthly retained users</p>
          <ul className="mx-auto mt-7 flex max-w-[1100px] flex-wrap items-center justify-center gap-x-10 gap-y-4 text-[19px] font-semibold tracking-tight text-[var(--subtle)]">
            {BRANDS.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      </section>
    </main>
  );
}