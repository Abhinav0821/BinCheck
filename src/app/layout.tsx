import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import { LangProvider } from "@/components/LangProvider";
import { Nav } from "@/components/Nav";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "BinCheck: catch the wrong item before it ruins the load",
  description:
    "Photograph a household bin. BinCheck spots items in the wrong stream, scores segregation, and tells the resident what to fix, in English and Hindi.",
};

export const viewport: Viewport = { themeColor: "#15803d", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <LangProvider>
          <Suspense fallback={<div className="h-[57px] border-b border-line bg-card" />}>
            <Nav />
          </Suspense>
          <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-16 pt-6">{children}</main>
          <footer className="border-t border-line py-6 text-center text-xs text-muted">
            BinCheck · built for Arbiter Hacks V1, Rethinking Waste track · rules follow India&apos;s SWM Rules 2016
          </footer>
        </LangProvider>
      </body>
    </html>
  );
}
