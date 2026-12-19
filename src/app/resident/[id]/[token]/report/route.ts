import { getScan, updateScan } from "@/lib/store";
import { z } from "zod";
import { needsReuseReview } from "@/lib/inspection";
const schema = z.object({ index: z.number().int().nonnegative() });
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; token: string }> },
) {
  const { id, token } = await params;
  const data = schema.safeParse(await request.json().catch(() => null));
  if (!data.success)
    return Response.json(
      { error: "Invalid correction report" },
      { status: 400 },
    );
  const existing = await getScan(id);
  if (!existing?.residentToken || existing.residentToken !== token)
    return Response.json({ error: "Feedback not found" }, { status: 404 });
  let allowed = false;
  const updated = await updateScan(id, (scan) => {
    const item = scan.items[data.data.index];
    if (scan.residentToken !== token || needsReuseReview(scan) || !item?.counted || !item.wrong || item.excluded)
      return scan;
    allowed = true;
    const previous = scan.corrections?.find(
      (c) => c.itemIndex === data.data.index,
    );
    if (previous?.status === "verified" || previous?.status === "reported")
      return scan;
    return {
      ...scan,
      corrections: [
        ...(scan.corrections ?? []).filter(
          (c) => c.itemIndex !== data.data.index,
        ),
        {
          itemIndex: data.data.index,
          status: "reported",
          at: new Date().toISOString(),
          actor: "resident",
          method: "reported",
          note: "Resident reported correction via private link",
        },
      ],
    };
  });
  if (!updated || !allowed)
    return Response.json({ error: "Feedback not found" }, { status: 404 });
  return Response.json({
    status: updated.corrections?.find((c) => c.itemIndex === data.data.index)
      ?.status,
  });
}
