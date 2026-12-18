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
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">
        {scan.society} · Flat {scan.flat}
      </h1>
      <ResultView scan={scan} />
    </div>
  );
}
