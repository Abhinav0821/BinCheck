import { analyzeBin, AnalysisError, hasCredentials, modelName } from "@/lib/analyze";
import { scoreItems, STREAMS, type Stream } from "@/lib/rules";
import { addScan, newId, type ScanRecord } from "@/lib/store";

export const maxDuration = 120;

const MAX_BYTES = 8 * 1024 * 1024;

export async function POST(request: Request) {
  if (!hasCredentials()) {
    return Response.json(
      { error: "Scanning is off: set GEMINI_API_KEY (or ANTHROPIC_API_KEY) on the server. The dashboard still works with sample data." },
      { status: 503 },
    );
  }

  const form = await request.formData();
  const photo = form.get("photo");
  const declared = String(form.get("declared") ?? "") as Stream;
  const flat = String(form.get("flat") ?? "").trim().slice(0, 20);
  const society = String(form.get("society") ?? "").trim().slice(0, 60) || "My Society";
  const width = Number(form.get("width"));
  const height = Number(form.get("height"));

  if (!(photo instanceof File)) return Response.json({ error: "Attach a photo of the bin." }, { status: 400 });
  if (!STREAMS.includes(declared)) return Response.json({ error: "Choose which bin this is." }, { status: 400 });
  if (!flat) return Response.json({ error: "Enter the flat or house number." }, { status: 400 });
  if (!(width > 0 && height > 0)) return Response.json({ error: "Missing image size." }, { status: 400 });
  if (photo.size > MAX_BYTES) return Response.json({ error: "Photo is too large." }, { status: 413 });
  const mediaType = photo.type as "image/jpeg" | "image/png" | "image/webp";
  if (!["image/jpeg", "image/png", "image/webp"].includes(mediaType)) {
    return Response.json({ error: "Use a JPEG, PNG or WebP photo." }, { status: 415 });
  }

  const bytes = Buffer.from(await photo.arrayBuffer());
  try {
    const analysis = await analyzeBin({ imageBase64: bytes.toString("base64"), mediaType, width, height, declared });
    if (!analysis.image_usable) {
      return Response.json({ error: analysis.image_problem || "Could not see the waste clearly. Try again in better light." }, { status: 422 });
    }
    const { items, score } = scoreItems(analysis.items, declared);
    const id = newId();
    const ext = mediaType.split("/")[1].replace("jpeg", "jpg");
    const record: ScanRecord = {
      id,
      createdAt: new Date().toISOString(),
      society,
      flat,
      declared,
      image: { file: `${id}.${ext}`, width, height },
      items,
      score,
      summary_en: analysis.summary_en,
      summary_hi: analysis.summary_hi,
      model: modelName(),
    };
    await addScan(record, bytes);
    return Response.json(record);
  } catch (err) {
    if (err instanceof AnalysisError) return Response.json({ error: err.message }, { status: err.status });
    console.error(err);
    return Response.json({ error: "Something went wrong while analysing the photo." }, { status: 500 });
  }
}
