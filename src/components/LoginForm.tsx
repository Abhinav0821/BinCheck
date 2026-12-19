"use client";

import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useLang } from "./LangProvider";
import { Mark } from "./Nav";

/** Collector sign-in. A plain form post, so it works before scripts load. */
export function LoginForm() {
  const { t } = useLang();
  const params = useSearchParams();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const error = params.get("error") === "1";
  const signedOut = params.get("signedOut") === "1";
  const next = params.get("next") ?? "/";

  return (
    <div className="mx-auto flex max-w-md flex-col gap-5 pt-4 sm:pt-12">
      <form
        method="post"
        action="/api/auth/login"
        onSubmit={() => setBusy(true)}
        className="panel space-y-6 p-6 sm:p-8"
      >
        <div className="flex items-center gap-3">
          <Mark />
          <div>
            <h1 className="display text-2xl leading-none">{t("Collector sign-in")}</h1>
            <p className="mt-1 text-sm text-muted">{t("BinCheck · waste segregation checks")}</p>
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-lg bg-signal-soft px-3 py-2 text-sm text-signal">
            {t("That password is not right. Check it and try again.")}
          </p>
        )}
        {signedOut && !error && (
          <p role="status" className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand">
            {t("You are signed out.")}
          </p>
        )}

        <input type="hidden" name="next" value={next} />
        <input type="hidden" name="username" value="collector" autoComplete="username" />
        <label className="field-label">
          {t("Password")}
          <span className="relative mt-1.5 block">
            <input
              name="password"
              type={show ? "text" : "password"}
              required
              autoFocus
              autoComplete="current-password"
              autoCapitalize="none"
              spellCheck={false}
              className="field mt-0 pr-20"
            />
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              className="absolute inset-y-0 right-2 my-auto h-8 rounded-md px-2 text-xs text-muted hover:text-foreground"
              aria-pressed={show}
            >
              {show ? t("Hide") : t("Show")}
            </button>
          </span>
        </label>

        <label className="flex cursor-pointer items-center gap-2.5 text-sm">
          <input type="checkbox" name="remember" defaultChecked className="h-4 w-4 accent-[var(--brand)]" />
          {t("Stay signed in on this device")}
        </label>

        <button type="submit" className="primary h-11 w-full" disabled={busy}>
          {busy ? t("Signing in…") : t("Sign in")}
        </button>
      </form>

      <div className="space-y-2 px-1 text-sm text-muted">
        <p>
          <span className="text-foreground">{t("Reviewers:")}</span> {t("the password is in the project submission.")}
        </p>
        <p>
          {t("Just looking?")}{" "}
          <Link href="/how" className="text-foreground underline underline-offset-4">
            {t("Read how BinCheck works")}
          </Link>
        </p>
      </div>
    </div>
  );
}
