import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { inspectionStatus, needsReuseReview } from "@/lib/inspection";
import { getScan } from "@/lib/store";
import { ResidentView } from "@/components/ResidentView";
export const metadata = {
  title: "Your BinCheck feedback",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};
export default function ResidentPage({
  params,
}: {
  params: Promise<{ id: string; token: string }>;
}) {
  return (
    <Suspense fallback={<p>Loading your feedback…</p>}>
      <Feedback params={params} />
    </Suspense>
  );
}
async function Feedback({
  params,
}: {
  params: Promise<{ id: string; token: string }>;
}) {
  await connection();
  const { id, token } = await params;
  const scan = await getScan(id);
  if (!scan?.residentToken || scan.residentToken !== token) notFound();
  const items = scan.items.flatMap((item, index) =>
    !needsReuseReview(scan) && item.wrong && item.counted && !item.excluded
      ? [
          {
            index,
            label: item.label,
            labelHi: item.label_hi ?? item.label,
            fixEn: item.fix_en,
            fixHi: item.fix_hi,
            harm: item.harm,
            status: scan.corrections?.find((c) => c.itemIndex === index)
              ?.status,
          },
        ]
      : [],
  );
  return (
    <ResidentView
      id={id}
      token={token}
      declared={scan.declared}
      items={items}
      reviewRequired={inspectionStatus(scan) === "review"}
    />
  );
}
