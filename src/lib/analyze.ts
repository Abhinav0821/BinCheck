import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { RULES_CARD, STREAMS, STREAM_INFO, type DetectedItem, type Stream } from "./rules";

export const MODEL = process.env.BINCHECK_MODEL ?? "claude-opus-5-5";
const EFFORT = (process.env.BINCHECK_EFFORT ?? "medium") as "low" | "medium" | "high";

const ItemSchema = z.object({
  label: z.string().describe("Short everyday name, e.g. 'AA battery', 'banana peel', 'milk pouch'"),
  material: z.string().describe("Main material, e.g. 'organic', 'PET plastic', 'multilayer plastic', 'glass'"),
  belongs_to: z.enum(STREAMS),
  box: z
    .array(z.number())
    .describe("Bounding box [x1, y1, x2, y2] in absolute pixels of the image as given"),
  confidence: z.number().describe("0 to 1: how sure you are about what the item is and where it belongs"),
  fix_en: z.string().describe("One short instruction for the resident, in English. Empty if the item is in the right bin."),
  fix_hi: z.string().describe("The same instruction in simple Hindi (Devanagari). Empty if the item is in the right bin."),
});

const AnalysisSchema = z.object({
  image_usable: z.boolean().describe("False if the photo is not of waste, or too dark/blurred to judge"),
  image_problem: z.string().describe("If not usable, what the person should do differently. Otherwise empty."),
  items: z.array(ItemSchema),
  summary_en: z.string().describe("One or two friendly sentences for the resident, in English"),
  summary_hi: z.string().describe("The same summary in simple Hindi (Devanagari)"),
});

export type Analysis = Omit<z.infer<typeof AnalysisSchema>, "items"> & { items: DetectedItem[] };

const SYSTEM = `You inspect photos of household waste bins in India and check source segregation.

For every distinct visible waste item (or a clump of the same thing, e.g. "mixed vegetable peels"), report what it is, which stream it belongs to, and a tight bounding box. Ignore the bin or bag itself.

Streams:
${RULES_CARD}

Rules of judgement:
- Judge where the item belongs, not where it is. The app compares that with the bin the resident declared.
- A food-soiled plastic or paper item is still "dry", but say in the fix that it should be emptied or rinsed first.
- Plastic carry bags and liners holding the waste are not items; ignore them unless loose.
- Only list what you can actually see. If something is partly hidden, lower the confidence instead of guessing.
- Bounding boxes are absolute pixel coordinates [x1, y1, x2, y2] on the image exactly as given, origin at the top left.
- Fixes are concrete and kind, at most 15 words: say where the item should go instead. Write Hindi the way people speak it, not formal Hindi.`;

let client: Anthropic | null = null;
function getClient() {
  client ??= new Anthropic();
  return client;
}

export function hasCredentials() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export class AnalysisError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

export async function analyzeBin(opts: {
  imageBase64: string;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
  declared: Stream;
}): Promise<Analysis> {
  const declaredInfo = STREAM_INFO[opts.declared];
  let response;
  try {
    response = await getClient().beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: EFFORT, format: betaZodOutputFormat(AnalysisSchema) },
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: opts.mediaType, data: opts.imageBase64 },
            },
            {
              type: "text",
              text: `The image is ${opts.width}x${opts.height} pixels. The resident says this is their ${declaredInfo.name} bin (${declaredInfo.bin}). List every item.`,
            },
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

  // Clamp boxes to the image and drop malformed ones rather than trusting them.
  const items: DetectedItem[] = parsed.items.flatMap((it) => {
    if (it.box.length !== 4) return [];
    let [x1, y1, x2, y2] = it.box;
    x1 = clamp(Math.min(x1, x2), 0, opts.width);
    x2 = clamp(Math.max(it.box[0], x2), 0, opts.width);
    y1 = clamp(Math.min(y1, y2), 0, opts.height);
    y2 = clamp(Math.max(it.box[1], y2), 0, opts.height);
    return [{ ...it, box: [x1, y1, x2, y2] as [number, number, number, number], confidence: clamp(it.confidence, 0, 1) }];
  });

  return { ...parsed, items };
}

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}
