"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { isLang, translate, type Lang } from "@/lib/i18n";

/*
 * The saved language lives in localStorage, which the server cannot see. Each
 * component reads it through useSyncExternalStore with "en" as the server
 * snapshot, so every part of the page hydrates against the English HTML the
 * server sent — even parts inside Suspense boundaries that hydrate late — and
 * switches to the saved language right after. (Reading it in one provider
 * effect broke late-hydrating boundaries: they saw the new language mid-
 * hydration and failed to match.)
 */
const KEY = "bincheck-lang";
const listeners = new Set<() => void>();

function readLang(): Lang {
  const saved = localStorage.getItem(KEY);
  return isLang(saved) ? saved : "en";
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => e.key === KEY && listener();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
const serverLang = (): Lang => "en";

function setLang(l: Lang) {
  localStorage.setItem(KEY, l);
  document.documentElement.lang = l;
  listeners.forEach((fn) => fn());
}

export function useLang() {
  const lang = useSyncExternalStore(subscribe, readLang, serverLang);
  const t = useCallback(
    (en: string, hi?: string) => translate(lang, en, hi),
    [lang],
  );
  return { lang, setLang, t };
}

/** Keeps <html lang> in step with the saved language. */
export function LangProvider({ children }: { children: React.ReactNode }) {
  const { lang } = useLang();
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return children;
}
