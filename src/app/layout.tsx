import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import { LangProvider } from "@/components/LangProvider";
import { Nav } from "@/components/Nav";
import "./globals.css";

const head = Bricolage_Grotesque({
  variable: "--font-head",
  subsets: ["latin"],
  axes: ["opsz", "wdth"],
});
const body = Geist({ variable: "--font-body", subsets: ["latin"] });
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "BinCheck · adaptive waste prevention",
  description:
    "Prioritize waste inspections, identify contamination, verify corrections and measure prevention.",
};

export const viewport: Viewport = {
  themeColor: "#0b0e0d",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// Applies the saved theme before first paint (dark is the default).
const themeScript = `try{if(localStorage.getItem("bincheck-theme")==="light")document.documentElement.dataset.theme="light"}catch(e){}`;

const devSwReset = `if("serviceWorker" in navigator)navigator.serviceWorker.getRegistrations().then(function(r){if(!r.length)return;Promise.all(r.map(function(x){return x.unregister()})).then(function(){return caches.keys()}).then(function(k){return Promise.all(k.filter(function(n){return n.indexOf("bincheck-shell")===0}).map(function(n){return caches.delete(n)}))}).then(function(){location.reload()})}).catch(function(){})`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-theme="dark"
      suppressHydrationWarning
      className={`${head.variable} ${body.variable} ${mono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {process.env.NODE_ENV === "development" && (
          // A service worker left over from a production run would keep serving
          // stale JS in development; remove it (and its cache) and reload once.
          <script dangerouslySetInnerHTML={{ __html: devSwReset }} />
        )}
      </head>
      <body className="flex min-h-full flex-col">
        <LangProvider>
          <Suspense fallback={<div className="h-16 border-b border-line" />}>
            <Nav />
          </Suspense>
          <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-28 pt-6 sm:px-6 sm:pb-20 sm:pt-8 lg:px-10">
            {children}
          </main>
          <footer className="hidden border-t border-line sm:block">
            <div className="mx-auto flex max-w-[1440px] items-center justify-between px-6 py-5 text-xs text-muted lg:px-10">
              <span>BinCheck · Arbiter Hacks V1 · Rethinking Waste</span>
              <span className="eyebrow">India SWM Rules 2026</span>
            </div>
          </footer>
        </LangProvider>
      </body>
    </html>
  );
}
