import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import sharp from "sharp";
import { GoogleGenAI, type ThinkingLevel } from "@google/genai";
import { z } from "zod";
import {
  RULES_CARD,
  STREAMS,
  STREAM_INFO,
  MATERIAL_TYPES,
  HANDLING_TYPES,
  CONDITIONS,
  interpretItem,
  type DetectedItem,
  type Stream,
} from "./rules.ts";

// BinCheck can use either Claude (Anthropic) or Gemini (Google) for the vision
// step. Both return the same structure; scoring never depends on the provider.
//   BINCHECK_PROVIDER=gemini | anthropic   (default: whichever key is set, Gemini first)
//   BINCHECK_PROVIDER=openai: any OpenAI-compatible chat endpoint (a local
//     model server or a model router), for evaluation. BINCHECK_OPENAI_BASE_URL,
//     BINCHECK_OPENAI_API_KEY, BINCHECK_MODEL, BINCHECK_BOX_ORDER=yxyx | xyxy.
import { mergeVerification, needsVerification } from "./vision.ts";
import { estimateVisionCost } from "./pricing.ts";

type Provider = "gemini" | "anthropic" | "openai";

export function provider(): Provider | null {
  const forced = process.env.BINCHECK_PROVIDER?.toLowerCase();
  if (forced === "gemini" || forced === "anthropic" || forced === "openai") return forced;
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)
    return "anthropic";
  return null;
}

export function hasCredentials() {
  return provider() !== null;
}

export function modelName() {
  if (provider() === "openai") return process.env.BINCHECK_MODEL ?? "local";
  return provider() === "gemini"
    ? (process.env.BINCHECK_MODEL ?? "gemini-helium")
    : (process.env.BINCHECK_MODEL ?? "claude-opus-5-5");
}

const EFFORT = (process.env.BINCHECK_EFFORT ?? "medium") as
  "low" | "medium" | "high";

// ── Output schema ────────────────────────────────────────────────────────────
// Each provider is asked for boxes in the format it was trained on: Claude in
// absolute pixels, Gemini as [ymin, xmin, ymax, xmax] normalised to 0-1000.
// Both are converted to pixel [x1, y1, x2, y2] before anything else sees them.

const baselineItemFields = {
  label: z
    .string()
    .describe(
      "Short everyday name, e.g. 'AA battery', 'banana peel', 'milk pouch'",
    ),
  material: z
    .string()
    .describe(
      "Main material, e.g. 'organic', 'PET plastic', 'multilayer plastic', 'glass'",
    ),
  belongs_to: z.enum(STREAMS),
  confidence: z
    .number()
    .describe(
      "0 to 1: how sure you are about what the item is and where it belongs",
    ),
  fix_en: z
    .string()
    .describe(
      "One short instruction for the resident, in English. Empty if the item is in the right bin.",
    ),
  fix_hi: z
    .string()
    .describe(
      "The same instruction in simple Hindi (Devanagari). Empty if the item is in the right bin.",
    ),
};

const itemFields = {
  ...baselineItemFields,
  label_hi: z.string().describe("The everyday object name in Hindi"),
  attributes: z.object({
    materialType: z.enum(MATERIAL_TYPES),
    handling: z.enum(HANDLING_TYPES),
    condition: z.enum(CONDITIONS),
  }),
};

const analysisFields = {
  image_usable: z
    .boolean()
    .describe(
      "False if the photo is not of waste, or too dark/blurred to judge",
    ),
  image_problem: z
    .string()
    .describe(
      "If not usable, what the person should do differently. Otherwise empty.",
    ),
  summary_en: z
    .string()
    .describe("One or two friendly sentences for the resident, in English"),
  summary_hi: z
    .string()
    .describe("The same summary in simple Hindi (Devanagari)"),
};

const ClaudeSchema = z.object({
  ...analysisFields,
  items: z.array(
    z.object({
      ...itemFields,
      box: z
        .array(z.number())
        .describe(
          "Bounding box [x1, y1, x2, y2] in absolute pixels of the image as given",
        ),
    }),
  ),
});

const GeminiSchema = z.object({
  ...analysisFields,
  items: z.array(
    z.object({
      ...itemFields,
      box_2d: z
        .array(z.number())
        .describe(
          "The 2D bounding box of the item as [ymin, xmin, ymax, xmax] normalized to 0-1000.",
        ),
    }),
  ),
});

const baselineClaudeSchema = z.object({
  ...analysisFields,
  items: z.array(z.object({ ...baselineItemFields, box: z.array(z.number()) })),
});
const baselineGeminiSchema = z.object({
  ...analysisFields,
  items: z.array(
    z.object({ ...baselineItemFields, box_2d: z.array(z.number()) }),
  ),
});
function baselinePrompt(boxRule: string) {
  return `You inspect photos of household waste bins in India and check source segregation.
For every distinct visible waste item (or a clump of the same thing, e.g. "mixed vegetable peels"), report what it is, which stream it belongs to, and a tight bounding box. Ignore the bin or bag itself.
Streams:
${RULES_CARD}
Rules of judgement:
- Judge where the item belongs, not where it is. The app compares that with the bin the resident declared.
- A food-soiled plastic or paper item is still "dry", but say in the fix that it should be emptied or rinsed first.
- Plastic carry bags and liners holding the waste are not items; ignore them unless loose.
- Only list what you can actually see. If something is partly hidden, lower the confidence instead of guessing.
- ${boxRule}
- Fixes are concrete and kind, at most 15 words: say where the item should go instead. Write Hindi the way people speak it, not formal Hindi.`;
}

export interface AnalysisTelemetry {
  latencyMs: number;
  calls: number;
  verification: "skipped" | "completed" | "failed";
  cropUsed?: boolean;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number | null;
}
export type Analysis = Omit<z.infer<typeof GeminiSchema>, "items"> & {
  items: DetectedItem[];
  telemetry?: AnalysisTelemetry;
};
type RawAnalysis = Analysis & { usage?: { input: number; output: number } };

function systemPrompt(boxRule: string) {
  return `You inspect photos of household waste bins in India and check source segregation.

For every distinct visible waste item (or a clump of the same thing, e.g. "mixed vegetable peels"), report its observed materialType, handling category, condition, a tentative stream, and a tight bounding box. Use unknown when you cannot see an attribute. Ordinary objects have handling ordinary; batteries, medicines, sharps, chemicals and bulbs are special_care; diapers and pads are sanitary; electronics are electronic. Food-soiled packaging has condition food_soiled; sanitary items are wrapped or unwrapped when visible. For organic waste condition is irrelevant and can be clean. For dry material, condition means visible food contamination, not whether the item is damaged. Ignore the bin or bag itself.

Streams:
${RULES_CARD}

Rules of judgement:
- Judge where the item belongs, not where it is. The app compares that with the bin the resident declared.
- A food-soiled plastic or paper item is still "dry", but say in the fix that it should be emptied or rinsed first.
- Plastic carry bags and liners holding the waste are not items; ignore them unless loose.
- Only list what you can actually see. If something is partly hidden, lower the confidence instead of guessing.
- ${boxRule}
- Fixes are concrete and kind, at most 15 words: say where the item should go instead. Write Hindi the way people speak it, not formal Hindi.`;
}

const CLAUDE_SYSTEM = systemPrompt(
  "Bounding boxes are absolute pixel coordinates [x1, y1, x2, y2] on the image exactly as given, origin at the top left.",
);
const GEMINI_SYSTEM = systemPrompt(
  "Bounding boxes are box_2d = [ymin, xmin, ymax, xmax] normalized to 0-1000.",
);

export class AnalysisError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

export interface AnalyzeOpts {
  imageBase64: string;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
  declared: Stream;
  focus?: string;
  baseline?: boolean;
  focusCrop?: string;
}

function userText(o: AnalyzeOpts) {
  const d = STREAM_INFO[o.declared];
  return `The image is ${o.width}x${o.height} pixels. The resident says this is their ${d.name} bin (${d.bin}). List every item. ${o.focus ?? ""}`;
}

async function analyzeOnce(opts: AnalyzeOpts): Promise<RawAnalysis> {
  const p = provider();
  if (p === "gemini") return analyzeWithGemini(opts);
  if (p === "anthropic") return analyzeWithClaude(opts);
  if (p === "openai") return analyzeWithOpenAI(opts);
  throw new AnalysisError("No AI provider is configured on the server.", 503);
}

export async function analyzeBin(
  opts: AnalyzeOpts,
  mode: "enhanced" | "baseline" = "enhanced",
): Promise<Analysis> {
  const start = Date.now();
  const first = await analyzeOnce({ ...opts, baseline: mode === "baseline" });
  let items = first.items.map((it) =>
    mode === "baseline" ? it : interpretItem(it, opts.declared),
  );
  let calls = 1;
  let verification: AnalysisTelemetry["verification"] = "skipped";
  let inputTokens = first.usage?.input ?? 0;
  let outputTokens = first.usage?.output ?? 0;
  const suspect = items.filter((item) =>
    needsVerification(item, opts.declared),
  );
  let cropUsed = false;
  if (
    mode === "enhanced" &&
    first.image_usable &&
    (suspect.length || items.length === 0)
  ) {
    calls++;
    try {
      const focus = suspect
        .map((i) => i.box.map(Math.round).join(","))
        .join("; ");
      const focusCrop = await cropFocus(opts, suspect);
      cropUsed = !!focusCrop;
      const second = await analyzeOnce({
        ...opts,
        focusCrop,
        focus: `Independent verification pass. Inspect the entire photograph for missed waste and hazards, especially regions (pixel x1,y1,x2,y2): ${focus || "all"}. If an additional close-up image is present it is a crop of the first image: use it only for detail. Always return boxes relative to the first full photograph, never the crop. Independently identify material and condition; do not assume earlier detections are correct.`,
      });
      inputTokens += second.usage?.input ?? 0;
      outputTokens += second.usage?.output ?? 0;
      if (!second.image_usable) throw new Error("Verification image unclear");
      items = mergeVerification(items, second.items, opts.declared);
      verification = "completed";
    } catch {
      items = items.map((i) =>
        needsVerification(i, opts.declared)
          ? { ...i, needsReview: true, verification: "unavailable" }
          : i,
      );
      verification = "failed";
    }
  }
  const estimatedCostUsd = estimateVisionCost(
    modelName(), inputTokens, outputTokens, verification,
    process.env.BINCHECK_INPUT_USD_PER_MILLION,
    process.env.BINCHECK_OUTPUT_USD_PER_MILLION,
  );
  return {
    ...first,
    items,
    telemetry: {
      latencyMs: Date.now() - start,
      calls,
      verification,
      cropUsed,
      inputTokens,
      outputTokens,
      estimatedCostUsd,
    },
  };
}

// A single cropped detail keeps the second-pass cost bounded. The complete
// image accompanies it, preserving coordinates and allowing missed hazards.
async function cropFocus(opts: AnalyzeOpts, suspect: DetectedItem[]) {
  const region = [...suspect]
    .filter((i) => i.box[2] > i.box[0] && i.box[3] > i.box[1])
    .sort(
      (a, b) =>
        Number(["hazardous", "sanitary", "ewaste"].includes(b.belongs_to)) -
          Number(["hazardous", "sanitary", "ewaste"].includes(a.belongs_to)) ||
        a.confidence - b.confidence,
    )[0];
  if (!region) return undefined;
  try {
    const image = sharp(Buffer.from(opts.imageBase64, "base64"));
    const metadata = await image.metadata();
    if (metadata.width !== opts.width || metadata.height !== opts.height)
      return undefined;
    const [x1, y1, x2, y2] = region.box;
    const pad = Math.max(12, Math.round(Math.max(x2 - x1, y2 - y1) * 0.2));
    const left = Math.max(0, Math.floor(x1) - pad),
      top = Math.max(0, Math.floor(y1) - pad);
    const width = Math.min(opts.width, Math.ceil(x2) + pad) - left,
      height = Math.min(opts.height, Math.ceil(y2) + pad) - top;
    if (
      width * height > opts.width * opts.height * 0.45 ||
      width < 10 ||
      height < 10
    )
      return undefined;
    return (
      await image
        .extract({ left, top, width, height })
        .resize({
          width: 768,
          height: 768,
          fit: "inside",
          withoutEnlargement: false,
        })
        .jpeg({ quality: 90 })
        .toBuffer()
    ).toString("base64");
  } catch {
    return undefined;
  }
}

// ── Gemini ───────────────────────────────────────────────────────────────────
let gemini: GoogleGenAI | null = null;
let geminiBeta: GoogleGenAI | null = null;

async function analyzeWithGemini(opts: AnalyzeOpts): Promise<RawAnalysis> {
  gemini ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  let text: string | undefined;
  let usage: RawAnalysis["usage"];
  try {
    // Some models (Pro, Robotics-ER, Gemma) are served only through
    // generateContent. Same prompt, image and schema; opt in per run with
    // BINCHECK_GEMINI_ENDPOINT=generate. BINCHECK_EFFORT=none omits thinking.
    if (process.env.BINCHECK_GEMINI_ENDPOINT === "generate") {
      // Preview models are published on v1beta only.
      geminiBeta ??= new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: { apiVersion: "v1beta" },
      });
      const response = await geminiBeta.models.generateContent({
        model: modelName(),
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { data: opts.imageBase64, mimeType: opts.mediaType } },
              ...(opts.focusCrop
                ? [{ inlineData: { data: opts.focusCrop, mimeType: "image/jpeg" } }]
                : []),
              { text: userText(opts) },
            ],
          },
        ],
        config: {
          systemInstruction: opts.baseline
            ? baselinePrompt(
                "Bounding boxes are box_2d = [ymin, xmin, ymax, xmax] normalized to 0-1000.",
              )
            : GEMINI_SYSTEM,
          responseMimeType: "application/json",
          responseJsonSchema: z.toJSONSchema(
            opts.baseline ? baselineGeminiSchema : GeminiSchema,
          ),
          ...((EFFORT as string) === "none"
            ? {}
            : { thinkingConfig: { thinkingLevel: EFFORT.toUpperCase() as ThinkingLevel } }),
        },
      });
      text = response.text;
      const u = response.usageMetadata;
      usage = {
        input: u?.promptTokenCount ?? 0,
        output: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
      };
    } else {
    const interaction = await gemini.interactions.create({
      model: modelName(),
      store: false, // household photos: do not keep the interaction server-side
      system_instruction: opts.baseline
        ? baselinePrompt(
            "Bounding boxes are box_2d = [ymin, xmin, ymax, xmax] normalized to 0-1000.",
          )
        : GEMINI_SYSTEM,
      input: [
        { type: "image", data: opts.imageBase64, mime_type: opts.mediaType },
        ...(opts.focusCrop
          ? [
              {
                type: "image" as const,
                data: opts.focusCrop,
                mime_type: "image/jpeg",
              },
            ]
          : []),
        { type: "text", text: userText(opts) },
      ],
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: z.toJSONSchema(
          opts.baseline ? baselineGeminiSchema : GeminiSchema,
        ),
      },
      generation_config: { thinking_level: EFFORT },
    });
    text = interaction.output_text;
    const u = interaction.usage;
    usage = {
      input: u?.total_input_tokens ?? 0,
      output: (u?.total_output_tokens ?? 0) + (u?.total_thought_tokens ?? 0),
    };
    }
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401 || status === 403)
      throw new AnalysisError("The server's Gemini API key is not valid.", 500);
    if (status === 429)
      throw new AnalysisError(
        "Free-tier limit reached. Wait a minute and try again.",
        429,
      );
    if (status === 400)
      throw new AnalysisError(
        `The photo could not be read: ${(err as Error).message}`,
        400,
      );
    if (status) throw new AnalysisError(`Gemini API error ${status}`);
    throw err;
  }

  const parsed = (
    opts.baseline ? baselineGeminiSchema : GeminiSchema
  ).safeParse(safeJson(text));
  if (!parsed.success)
    throw new AnalysisError(
      "The analysis came back incomplete. Please try again.",
    );

  const items = parsed.data.items.flatMap(({ box_2d, ...it }) => {
    if (box_2d.length !== 4) return [];
    const [ymin, xmin, ymax, xmax] = box_2d;
    return [
      toItem(
        it,
        [
          (xmin / 1000) * opts.width,
          (ymin / 1000) * opts.height,
          (xmax / 1000) * opts.width,
          (ymax / 1000) * opts.height,
        ],
        opts,
      ),
    ];
  });
  return { ...parsed.data, items, usage };
}

// ── OpenAI-compatible endpoint (evaluation) ─────────────────────────────────
// Same prompt and schema as Gemini (0-1000 boxes). Models trained on
// [x1, y1, x2, y2] order (e.g. Qwen-VL) can keep their native order.
async function analyzeWithOpenAI(opts: AnalyzeOpts): Promise<RawAnalysis> {
  const xyxy = process.env.BINCHECK_BOX_ORDER === "xyxy";
  const boxRule = xyxy
    ? "Bounding boxes are box_2d = [x1, y1, x2, y2] (left, top, right, bottom) normalized to 0-1000."
    : "Bounding boxes are box_2d = [ymin, xmin, ymax, xmax] normalized to 0-1000.";
  const schema = opts.baseline ? baselineGeminiSchema : GeminiSchema;
  let json = JSON.stringify(z.toJSONSchema(schema));
  if (xyxy) json = json.replace("[ymin, xmin, ymax, xmax]", "[x1, y1, x2, y2]");
  const base = process.env.BINCHECK_OPENAI_BASE_URL ?? "http://127.0.0.1:8080/v1";
  const key = process.env.BINCHECK_OPENAI_API_KEY;
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({
      model: modelName(),
      temperature: 0,
      max_tokens: 8000,
      messages: [
        { role: "system", content: opts.baseline ? baselinePrompt(boxRule) : systemPrompt(boxRule) },
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: `data:${opts.mediaType};base64,${opts.imageBase64}` } },
            ...(opts.focusCrop ? [{ type: "image_url", image_url: { url: `data:image/jpeg;base64,${opts.focusCrop}` } }] : []),
            { type: "text", text: userText(opts) },
          ],
        },
      ],
      response_format: { type: "json_schema", json_schema: { name: "bin_analysis", strict: true, schema: JSON.parse(json) } },
    }),
  });
  if (!res.ok) throw new AnalysisError(`Model endpoint error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  const text: string | undefined = body.choices?.[0]?.message?.content;
  const usage = { input: body.usage?.prompt_tokens ?? 0, output: body.usage?.completion_tokens ?? 0 };
  const parsed = schema.safeParse(safeJson(text));
  if (!parsed.success) throw new AnalysisError("The analysis came back incomplete. Please try again.");
  const items = parsed.data.items.flatMap(({ box_2d, ...it }) => {
    if (box_2d.length !== 4) return [];
    const [a, b, c, d] = box_2d;
    const [x1, y1, x2, y2] = xyxy ? [a, b, c, d] : [b, a, d, c];
    return [toItem(it, [(x1 / 1000) * opts.width, (y1 / 1000) * opts.height, (x2 / 1000) * opts.width, (y2 / 1000) * opts.height], opts)];
  });
  return { ...parsed.data, items, usage };
}

function safeJson(text: string | undefined) {
  if (!text) return null;
  try {
    return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
}

// ── Claude ───────────────────────────────────────────────────────────────────
let claude: Anthropic | null = null;

async function analyzeWithClaude(opts: AnalyzeOpts): Promise<RawAnalysis> {
  claude ??= new Anthropic();
  let response;
  try {
    response = await claude.beta.messages.parse({
      model: modelName(),
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: EFFORT,
        format: betaZodOutputFormat(
          opts.baseline ? baselineClaudeSchema : ClaudeSchema,
        ),
      },
      system: [
        {
          type: "text",
          text: opts.baseline
            ? baselinePrompt(
                "Bounding boxes are absolute pixel coordinates [x1, y1, x2, y2] on the image exactly as given, origin at the top left.",
              )
            : CLAUDE_SYSTEM,
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: {
                type: "base64",
                media_type: opts.mediaType,
                data: opts.imageBase64,
              },
            },
            ...(opts.focusCrop
              ? [
                  {
                    type: "image" as const,
                    source: {
                      type: "base64" as const,
                      media_type: "image/jpeg" as const,
                      data: opts.focusCrop,
                    },
                  },
                ]
              : []),
            { type: "text", text: userText(opts) },
          ],
        },
      ],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError)
      throw new AnalysisError("The server's Claude API key is not valid.", 500);
    if (err instanceof Anthropic.RateLimitError)
      throw new AnalysisError(
        "Too many scans right now. Try again in a minute.",
        429,
      );
    if (err instanceof Anthropic.BadRequestError)
      throw new AnalysisError(
        `The photo could not be read: ${err.message}`,
        400,
      );
    if (err instanceof Anthropic.APIError)
      throw new AnalysisError(`Claude API error ${err.status ?? ""}`.trim());
    throw err;
  }

  if (response.stop_reason === "refusal")
    throw new AnalysisError("This photo could not be analysed.", 422);
  if (response.stop_reason === "max_tokens")
    throw new AnalysisError(
      "Too many items in one photo. Try a closer shot.",
      422,
    );
  const parsed = response.parsed_output;
  if (!parsed)
    throw new AnalysisError(
      "The analysis came back incomplete. Please try again.",
    );

  const items = parsed.items.flatMap(({ box, ...it }) =>
    box.length === 4 ? [toItem(it, box as Box, opts)] : [],
  );
  return {
    ...parsed,
    items,
    usage: {
      input:
        response.usage.input_tokens +
        (response.usage.cache_read_input_tokens ?? 0) +
        (response.usage.cache_creation_input_tokens ?? 0),
      output: response.usage.output_tokens,
    },
  };
}

// ── Shared ───────────────────────────────────────────────────────────────────
type Box = [number, number, number, number];
type ItemCore = Omit<DetectedItem, "box">;

// Normalise corner order, clamp to the image, clamp confidence.
function toItem(
  it: ItemCore,
  [ax, ay, bx, by]: Box,
  o: AnalyzeOpts,
): DetectedItem {
  const clamp = (n: number, lo: number, hi: number) =>
    Math.min(hi, Math.max(lo, n));
  return {
    ...it,
    box: [
      clamp(Math.min(ax, bx), 0, o.width),
      clamp(Math.min(ay, by), 0, o.height),
      clamp(Math.max(ax, bx), 0, o.width),
      clamp(Math.max(ay, by), 0, o.height),
    ],
    confidence: clamp(it.confidence, 0, 1),
  };
}
