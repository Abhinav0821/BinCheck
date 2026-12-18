"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLang } from "./LangProvider";

export function Nav() {
  const path = usePathname();
  const { lang, setLang, t } = useLang();
  const links = [
    { href: "/", label: t("Scan a bin", "बिन जाँचें") },
    { href: "/dashboard", label: t("Society dashboard", "सोसाइटी डैशबोर्ड") },
    { href: "/how", label: t("How scoring works", "स्कोर कैसे बनता है") },
  ];
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-card/90 backdrop-blur">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <span aria-hidden className="grid h-7 w-7 place-items-center rounded-md bg-brand text-sm text-white">
            ✓
          </span>
          BinCheck
        </Link>
        <nav className="flex flex-1 flex-wrap gap-1 text-sm">
          {links.map((l) => {
            const active = l.href === "/" ? path === "/" || path.startsWith("/scan") : path.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={`rounded-md px-3 py-1.5 ${active ? "bg-brand/10 font-medium text-brand" : "text-muted hover:text-foreground"}`}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>
        <div className="flex overflow-hidden rounded-md border border-line text-sm" role="group" aria-label="Language">
          {(["en", "hi"] as const).map((l) => (
            <button
              key={l}
              onClick={() => setLang(l)}
              aria-pressed={lang === l}
              className={`px-3 py-1 ${lang === l ? "bg-foreground text-white" : "bg-card text-muted"}`}
            >
              {l === "en" ? "EN" : "हिं"}
            </button>
          ))}
        </div>
      </div>
    </header>
  );
}
