"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { LANGUAGES, isLang } from "@/lib/i18n";
import { useLang } from "./LangProvider";
import { refreshJobs, runQueue } from "@/lib/workqueue";

const icons = {
  round: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 7h2M14 7h2M8 11h2M14 11h2M8 15h2M14 15h2" />
    </>
  ),
  impact: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  method: (
    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" />
  ),
};

export function Mark() {
  return (
    <span className="relative grid h-8 w-8 place-items-center rounded-[10px] bg-brand text-on-brand shadow-[0_0_24px_-6px_var(--brand)]">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M5 7h14l-1.2 12.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8L5 7z" />
        <path d="M9 4h6M9.5 12.5l2 2 3.5-4" />
      </svg>
    </span>
  );
}

function ThemeToggle() {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync with the pre-paint theme script
    setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  }, []);
  const flip = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("bincheck-theme", next);
    } catch {}
  };
  return (
    <button
      onClick={flip}
      className="grid h-9 w-9 place-items-center rounded-full border border-line text-muted transition-colors hover:border-line-strong hover:text-foreground"
      aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      title={theme === "dark" ? "Light theme" : "Dark theme"}
    >
      {theme === "dark" ? (
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
        </svg>
      )}
    </button>
  );
}

function SignOut() {
  const { t } = useLang();
  const [signedIn, setSignedIn] = useState(false);
  const path = usePathname();
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the sign-in marker cookie
    setSignedIn(/(?:^|;\s*)bincheck_signed_in=1/.test(document.cookie));
  }, [path]);
  if (!signedIn) return null;
  return (
    <form method="post" action="/api/auth/logout">
      <button
        type="submit"
        className="grid h-9 w-9 place-items-center rounded-full border border-line text-muted transition-colors hover:border-line-strong hover:text-foreground"
        aria-label={t("Sign out")}
        title={t("Sign out")}
      >
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10" />
        </svg>
      </button>
    </form>
  );
}

export function Nav() {
  const path = usePathname();
  const { lang, setLang, t } = useLang();
  const collectorPage = path === "/" || /^\/(dashboard|scan|report)(?:\/|$)/.test(path);
  useEffect(() => {
    if (!collectorPage) return;
    const sync = () => { void refreshJobs().then(runQueue).catch(() => undefined); };
    sync();
    window.addEventListener("online", sync);
    return () => window.removeEventListener("online", sync);
  }, [collectorPage]);
  const links = [
    { href: "/", label: t("Collection round"), short: t("Round"), icon: icons.round },
    { href: "/dashboard", label: t("Impact"), short: t("Impact"), icon: icons.impact },
    { href: "/how", label: t("Methodology"), short: t("Method"), icon: icons.method },
  ];
  const isActive = (href: string) =>
    href === "/" ? path === "/" || path.startsWith("/scan") : path.startsWith(href);
  return (
    <>
      <header className="sticky top-0 z-30 border-b border-line bg-background/80 backdrop-blur-xl">
        <div className="mx-auto grid h-16 max-w-[1440px] grid-cols-[1fr_auto] items-center gap-4 px-4 sm:grid-cols-[1fr_auto_1fr] sm:px-6 lg:px-10">
          <Link href="/" className="flex items-center gap-2.5">
            <Mark />
            <span className="display text-xl">BinCheck</span>
          </Link>
          <nav
            className="hidden items-center gap-1 rounded-full border border-line bg-card p-1 text-sm sm:flex"
            aria-label="Main"
          >
            {links.map((l) => {
              const active = isActive(l.href);
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-full px-4 py-1.5 font-medium transition-colors ${active ? "bg-card-2 text-foreground shadow-[inset_0_0_0_1px_var(--line-strong)]" : "text-muted hover:text-foreground"}`}
                >
                  {l.label}
                </Link>
              );
            })}
          </nav>
          <div className="flex items-center justify-end gap-2">
            <label className="relative flex items-center">
              <span className="sr-only">{t("Language")}</span>
              <svg aria-hidden viewBox="0 0 24 24" width="15" height="15" className="pointer-events-none absolute left-3 text-muted" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <circle cx="12" cy="12" r="9" />
                <path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" />
              </svg>
              <select
                value={lang}
                onChange={(e) => isLang(e.target.value) && setLang(e.target.value)}
                title={t("Language")}
                className="h-9 cursor-pointer appearance-none rounded-full border border-line bg-transparent pl-8 pr-8 text-sm text-foreground transition-colors hover:border-line-strong"
              >
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code} className="bg-card">
                    {l.native}
                  </option>
                ))}
              </select>
              <svg aria-hidden viewBox="0 0 20 20" width="12" height="12" className="pointer-events-none absolute right-3 text-muted" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m5 8 5 5 5-5" />
              </svg>
            </label>
            <ThemeToggle />
            <SignOut />
          </div>
        </div>
      </header>
      {/* Phone: floating tab bar */}
      <nav
        aria-label="Main"
        className="fixed inset-x-4 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 rounded-full border border-line bg-card/95 p-1 shadow-[0_12px_40px_-12px_#000] backdrop-blur-xl sm:hidden"
      >
        <div className="grid grid-cols-3">
          {links.map((l) => {
            const active = isActive(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-medium transition-colors ${active ? "bg-card-2 text-foreground" : "text-muted"}`}
              >
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  {l.icon}
                </svg>
                {l.short}
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
