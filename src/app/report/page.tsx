import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportView } from "@/components/ReportView";

export const metadata: Metadata = { title: "BinCheck report" };

// Society, tower and flat reports: /report?society=…&tower=A or &flat=A-101, &days=30|all
export default function ReportPage() {
  return (
    <Suspense fallback={<div className="mx-auto h-96 max-w-4xl animate-pulse rounded-2xl bg-card" />}>
      <ReportView />
    </Suspense>
  );
}
