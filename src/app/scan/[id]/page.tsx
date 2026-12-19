import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ResultView } from "@/components/ResultView";
import { getScan } from "@/lib/store";

export default function ScanResultPage(props: PageProps<"/scan/[id]">) {
  return (
    <Suspense fallback={<p className="text-muted">Loading result…</p>}>
      <ScanResult params={props.params} />
    </Suspense>
  );
}

async function ScanResult({ params }: { params: PageProps<"/scan/[id]">["params"] }) {
  await connection();
  const { id } = await params;
  const scan = await getScan(id);
  if (!scan) notFound();
  return (
    <div className="space-y-8">
      <header className="border-b border-line pb-6">
        <Link href="/" className="eyebrow hover:text-foreground">
          ← Collection round
        </Link>
        <h1 className="mt-3 text-5xl sm:text-6xl">Flat {scan.flat}</h1>
        <p className="mt-2 text-muted">
          {scan.society} ·{" "}
          {new Date(Date.parse(scan.createdAt) + 330 * 60_000).toISOString().slice(0, 10)}
        </p>
      </header>
      <ResultView scan={scan} />
    </div>
  );
}
