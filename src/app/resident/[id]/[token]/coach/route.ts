import { z } from "zod";
import { writeCoachNote, coachItems, coachInputKey } from "@/lib/coach";
import { isLang } from "@/lib/i18n";
import { inspectionStatus } from "@/lib/inspection";
import { getScan, updateScan } from "@/lib/store";

const schema = z.object({ lang: z.string() });

export async function POST(request: Request, { params }: { params: Promise<{ id: string; token: string }> }) {
  const { id, token } = await params;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success || !isLang(body.data.lang)) return Response.json({ error: "Unknown language" }, { status: 400 });
  const lang = body.data.lang;
  const scan = await getScan(id);
  if (!scan?.residentToken || scan.residentToken !== token) return Response.json({ error: "Feedback not found" }, { status: 404 });
  // No coaching until the result is final, and nothing to coach on a clean bin.
  if (inspectionStatus(scan) === "review" || !coachItems(scan).length) return Response.json({ note: null });
  const key = coachInputKey(scan);
  const cached = scan.coachKey === key ? scan.coach?.[lang] : undefined;
  if (cached) return Response.json({ note: cached });
  const note = await writeCoachNote(scan, lang);
  const matches = (current: typeof scan) => current.residentToken === token &&
    inspectionStatus(current) !== "review" && coachInputKey(current) === key;
  // Check the current record inside the same transaction that writes the cache.
  // Never return a note generated against an inspection that changed in flight.
  const latest = note.source === "ai"
    ? await updateScan(id, (current) => matches(current) ? {
        ...current,
        coachKey: key,
        coach: { ...(current.coachKey === key ? current.coach : {}), [lang]: note },
      } : current)
    : await getScan(id);
  if (!latest || !matches(latest))
    return Response.json({ error: "Inspection changed. Reload the feedback to see the latest result." }, { status: 409 });
  return Response.json({ note });
}
