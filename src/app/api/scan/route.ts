import sharp from "sharp";
import {
  analyzeBin,
  AnalysisError,
  hasCredentials,
  modelName,
} from "@/lib/analyze";
import { scoreItems, STREAMS, type Stream } from "@/lib/rules";
import { addScan, getCapture, newId, storageWritable, type ScanRecord } from "@/lib/store";
import { ANALYSIS_EDGE, measure, signature } from "@/lib/quality";

export const maxDuration = 120;

const MAX_BYTES = 8 * 1024 * 1024;
// Share a running analysis when the same durable capture is retried concurrently.
const inFlight = new Map<string, Promise<Response>>();

export async function POST(request: Request) {
  if (!hasCredentials()) {
    return Response.json(
      {
        error:
          "Scanning is off: set GEMINI_API_KEY (or ANTHROPIC_API_KEY) on the server. The dashboard still works with sample data.",
      },
      { status: 503 },
    );
  }

  // Never spend an analysis call on a result that cannot be saved.
  if (!storageWritable())
    return Response.json({ error: "Storage is not connected on this deployment yet." }, { status: 503 });
  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ error: "Invalid photo upload." }, { status: 400 });
  const captureId = String(form.get("captureId") ?? "");
  if (captureId && !/^[a-zA-Z0-9-]{15,80}$/.test(captureId))
    return Response.json({ error: "Invalid capture ID." }, { status: 400 });
  if (captureId) {
    const existing = await getCapture(captureId);
    if (existing) return Response.json(existing);
    const pending = inFlight.get(captureId);
    if (pending) return (await pending).clone();
    const operation = analyzeCapture(form, captureId);
    inFlight.set(captureId, operation);
    try {
      return (await operation).clone();
    } finally {
      inFlight.delete(captureId);
    }
  }
  return analyzeCapture(form, captureId);
}

async function analyzeCapture(form: FormData, captureId: string): Promise<Response> {
  const photo = form.get("photo");
  const declared = String(form.get("declared") ?? "") as Stream;
  const flat = String(form.get("flat") ?? "")
    .trim()
    .slice(0, 20);
  const society =
    String(form.get("society") ?? "")
      .trim()
      .slice(0, 60) || "My Society";
  const width = Number(form.get("width"));
  const height = Number(form.get("height"));

  if (!(photo instanceof File))
    return Response.json(
      { error: "Attach a photo of the bin." },
      { status: 400 },
    );
  if (!STREAMS.includes(declared))
    return Response.json(
      { error: "Choose which bin this is." },
      { status: 400 },
    );
  if (!flat)
    return Response.json(
      { error: "Enter the flat or house number." },
      { status: 400 },
    );
  if (!(
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width > 0 &&
    height > 0 &&
    width <= 10000 &&
    height <= 10000
  ))
    return Response.json({ error: "Missing image size." }, { status: 400 });
  if (photo.size > MAX_BYTES)
    return Response.json({ error: "Photo is too large." }, { status: 413 });
  const mediaType = photo.type as "image/jpeg" | "image/png" | "image/webp";
  if (!["image/jpeg", "image/png", "image/webp"].includes(mediaType)) {
    return Response.json(
      { error: "Use a JPEG, PNG or WebP photo." },
      { status: 415 },
    );
  }

  const bytes = Buffer.from(await photo.arrayBuffer());
  try {
    const metadata = await sharp(bytes, { limitInputPixels: 25_000_000 })
      .metadata()
      .catch(() => null);
    if (
      !metadata ||
      metadata.width !== width ||
      metadata.height !== height ||
      metadata.format !== mediaType.split("/")[1]
    )
      return Response.json(
        {
          error:
            "Image is invalid or dimensions do not match. Retake the photo.",
        },
        { status: 400 },
      );
    const analysis = await analyzeBin({
      imageBase64: bytes.toString("base64"),
      mediaType,
      width,
      height,
      declared,
    });
    const scored = scoreItems(analysis.items, declared, analysis.image_usable);
    const { items, score } = scored;
    const status = scored.status;
    // Fingerprint and quality are computed here from the uploaded bytes, so
    // they cannot be spoofed by the client.
    const small = await sharp(bytes)
      .resize(ANALYSIS_EDGE, ANALYSIS_EDGE, { fit: "inside" })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const fingerprint = signature(small.data, small.info.width, small.info.height);
    const q = measure(small.data, small.info.width, small.info.height);
    const createdAt = validCaptureDate(String(form.get("capturedAt") ?? ""));
    const overridden = String(form.get("qualityOverride") ?? "")
      .split(",")
      .filter((p) => ["dark", "bright", "blurry", "flat"].includes(p));
    const id = newId();
    const ext = mediaType.split("/")[1].replace("jpeg", "jpg");
    const record: ScanRecord = {
      id,
      residentToken: newId(),
      createdAt,
      captureId: captureId || undefined,
      demo: form.get("demo") === "true" || undefined,
      auditKind:
        form.get("auditKind") === "random"
          ? "random"
          : form.get("auditKind") === "priority"
            ? "priority"
            : "manual",
      auditDay: /^\d{4}-\d{2}-\d{2}$/.test(String(form.get("auditDay")))
        ? String(form.get("auditDay"))
        : undefined,
      interactionMs: validInteraction(form.get("interactionMs")),
      status,
      imageUsable: analysis.image_usable,
      imageProblem: analysis.image_problem,
      fingerprint,
      photoQuality: {
        brightness: Math.round(q.brightness * 10) / 10,
        contrast: Math.round(q.contrast * 10) / 10,
        sharpnessNorm: Math.round(q.sharpnessNorm * 1000) / 1000,
        highClip: Math.round(q.highClip * 1000) / 1000,
        overridden: overridden.length ? overridden : undefined,
      },
      telemetry: analysis.telemetry,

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
    return Response.json(await addScan(record, bytes));
  } catch (err) {
    if (err instanceof AnalysisError)
      return Response.json({ error: err.message }, { status: err.status });
    console.error(err);
    return Response.json(
      { error: "Something went wrong while analysing the photo." },
      { status: 500 },
    );
  }
}

function validCaptureDate(value: string) {
  const time = Date.parse(value);
  return new Date(
    Number.isFinite(time) && time <= Date.now() + 60_000 ? time : Date.now(),
  ).toISOString();
}
function validInteraction(value: FormDataEntryValue | null) {
  const number = Number(value);
  return value !== null &&
    Number.isFinite(number) &&
    number > 0 &&
    number < 3_600_000
    ? number
    : undefined;
}
