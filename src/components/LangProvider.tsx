"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";

type Lang = "en" | "hi";
interface LangCtx {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (en: string, hi: string) => string;
}

const Ctx = createContext<LangCtx>({ lang: "en", setLang: () => {}, t: (en) => en });

export function LangProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");
  useEffect(() => {
    const saved = localStorage.getItem("bincheck-lang");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after hydration
    if (saved === "hi" || saved === "en") setLangState(saved);
  }, []);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    localStorage.setItem("bincheck-lang", l);
    document.documentElement.lang = l;
  }, []);
  const t = useCallback((en: string, hi: string) => (lang === "hi" && hi ? hi : en), [lang]);
  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>;
}

export const useLang = () => useContext(Ctx);
