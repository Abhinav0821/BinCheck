import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { RULES_CARD, STREAMS, STREAM_INFO, type DetectedItem, type Stream } from "./rules";

// BinCheck can use either Claude (Anthropic) or Gemini (Google) for the vision
// step. Both return the same structure; scoring never depends on the provider.
//   BINCHECK_PROVIDER=gemini | anthropic   (default: whichever key is set, Gemini first)
type Provider = "gemini" | "anthropic";

export function provider(): Provider | null {
  const forced = process.env.BINCHECK_PROVIDER?.toLowerCase();
  if (forced === "gemini" || forced === "anthropic") return forced;
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return "anthropic";
  return null;
}

export function hasCredentials() {
  return provider() !== null;
}

export function modelName() {
  return provider() === "gemini"
    ? (process.env.BINCHECK_MODEL ?? "gemini-helium")
    : (process.env.BINCHECK_MODEL ?? "claude-opus-5-5");
}

const EFFORT = (process.env.BINCHECK_EFFORT ?? "medium") as "low" | "medium" | "high";

// ── Output schema ────────────────────────────────────────────────────────────
// Each provider is asked for boxes in the format it was trained on: Claude in
// absolute pixels, Gemini as [ymin, xmin, ymax, xmax] normalised to 0-1000.
// Both are converted to pixel [x1, y1, x2, y2] before anything else sees them.

const itemFields = {
  label: z.string().describe("Short everyday name, e.g. 'AA battery', 'banana peel', 'milk pouch'"),
  material: z.string().describe("Main material, e.g. 'organic', 'PET plastic', 'multilayer plastic', 'glass'"),
  belongs_to: z.enum(STREAMS),
  confidence: z.number().describe("0 to 1: how sure you are about what the item is and where it belongs"),
  fix_en: z.string().describe("One short instruction for the resident, in English. Empty if the item is in the right bin."),
  fix_hi: z.string().describe("The same instruction in simple Hindi (Devanagari). Empty if the item is in the right bin."),
};

const analysisFields = {
  image_usable: z.boolean().describe("False if the photo is not of waste, or too dark/blurred to judge"),
  image_problem: z.string().describe("If not usable, what the person should do differently. Otherwise empty."),
  summary_en: z.string().describe("One or two friendly sentences for the resident, in English"),
  summary_hi: z.string().describe("The same summary in simple Hindi (Devanagari)"),
};

const ClaudeSchema = z.object({
  ...analysisFields,
  items: z.array(
    z.object({
      ...itemFields,
      box: z.array(z.number()).describe("Bounding box [x1, y1, x2, y2] in absolute pixels of the image as given"),
    }),
  ),
});

const GeminiSchema = z.object({
  ...analysisFields,
  items: z.array(
    z.object({
      ...itemFields,
      box_2d: z.array(z.number()).describe("The 2D bounding box of the item as [ymin, xmin, ymax, xmax] normalized to 0-1000."),
    }),
  ),
});

export type Analysis = Omit<z.infer<typeof GeminiSchema>, "items"> & { items: DetectedItem[] };

function systemPrompt(boxRule: string) {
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

const CLAUDE_SYSTEM = systemPrompt(
  "Bounding boxes are absolute pixel coordinates [x1, y1, x2, y2] on the image exactly as given, origin at the top left.",
);
const GEMINI_SYSTEM = systemPrompt("Bounding boxes are box_2d = [ymin, xmin, ymax, xmax] normalized to 0-1000.");

export class AnalysisError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

interface AnalyzeOpts {
  imageBase64: string;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
  declared: Stream;
}

function userText(o: AnalyzeOpts) {
  const d = STREAM_INFO[o.declared];
  return `The image is ${o.width}x${o.height} pixels. The resident says this is their ${d.name} bin (${d.bin}). List every item.`;
}

export async function analyzeBin(opts: AnalyzeOpts): Promise<Analysis> {
  const p = provider();
  if (p === "gemini") return analyzeWithGemini(opts);
  if (p === "anthropic") return analyzeWithClaude(opts);
  throw new AnalysisError("No AI provider is configured on the server.", 503);
}

// ── Gemini ───────────────────────────────────────────────────────────────────
let gemini: GoogleGenAI | null = null;

async function analyzeWithGemini(opts: AnalyzeOpts): Promise<Analysis> {
  gemini ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  let text: string | undefined;
  try {
    const interaction = await gemini.interactions.create({
      model: modelName(),
      store: false, // household photos: do not keep the interaction server-side
      system_instruction: GEMINI_SYSTEM,
      input: [
        { type: "image", data: opts.imageBase64, mime_type: opts.mediaType },
        { type: "text", text: userText(opts) },
      ],
      response_format: { type: "text", mime_type: "application/json", schema: z.toJSONSchema(GeminiSchema) },
      generation_config: { thinking_level: EFFORT },
    });
    text = interaction.output_text;
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401 || status === 403) throw new AnalysisError("The server's Gemini API key is not valid.", 500);
    if (status === 429) throw new AnalysisError("Free-tier limit reached. Wait a minute and try again.", 429);
    if (status === 400) throw new AnalysisError(`The photo could not be read: ${(err as Error).message}`, 400);
    if (status) throw new AnalysisError(`Gemini API error ${status}`);
    throw err;
  }

  const parsed = GeminiSchema.safeParse(safeJson(text));
  if (!parsed.success) throw new AnalysisError("The analysis came back incomplete. Please try again.");

  const items = parsed.data.items.flatMap(({ box_2d, ...it }) => {
    if (box_2d.length !== 4) return [];
    const [ymin, xmin, ymax, xmax] = box_2d;
    return [
      toItem(it, [(xmin / 1000) * opts.width, (ymin / 1000) * opts.height, (xmax / 1000) * opts.width, (ymax / 1000) * opts.height], opts),
    ];
  });
  return { ...parsed.data, items };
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

async function analyzeWithClaude(opts: AnalyzeOpts): Promise<Analysis> {
  claude ??= new Anthropic();
  let response;
  try {
    response = await claude.beta.messages.parse({
      model: modelName(),
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: EFFORT, format: betaZodOutputFormat(ClaudeSchema) },
      system: [{ type: "text", text: CLAUDE_SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: opts.mediaType, data: opts.imageBase64 } },
            { type: "text", text: userText(opts) },
          ],
        },
      ],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new AnalysisError("The server's Claude API key is not valid.", 500);
    if (err instanceof Anthropic.RateLimitError) throw new AnalysisError("Too many scans right now. Try again in a minute.", 429);
    if (err instanceof Anthropic.BadRequestError) throw new AnalysisError(`The photo could not be read: ${err.message}`, 400);
    if (err instanceof Anthropic.APIError) throw new AnalysisError(`Claude API error ${err.status ?? ""}`.trim());
    throw err;
  }

  if (response.stop_reason === "refusal") throw new AnalysisError("This photo could not be analysed.", 422);
  if (response.stop_reason === "max_tokens") throw new AnalysisError("Too many items in one photo. Try a closer shot.", 422);
  const parsed = response.parsed_output;
  if (!parsed) throw new AnalysisError("The analysis came back incomplete. Please try again.");

  const items = parsed.items.flatMap(({ box, ...it }) => (box.length === 4 ? [toItem(it, box as Box, opts)] : []));
  return { ...parsed, items };
}

// ── Shared ───────────────────────────────────────────────────────────────────
type Box = [number, number, number, number];
type ItemCore = Omit<DetectedItem, "box">;

// Normalise corner order, clamp to the image, clamp confidence.
function toItem(it: ItemCore, [ax, ay, bx, by]: Box, o: AnalyzeOpts): DetectedItem {
  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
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
