import { z } from "zod";
import { updateScan, type ScanRecord } from "@/lib/store";
import { scoreItems, STREAMS, type DetectedItem } from "@/lib/rules";
import { needsReuseReview, isVerified, inspectionStatus, hasOpenContaminants } from "@/lib/inspection";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("review"),
    index: z.number().int().nonnegative(),
    decision: z.enum(["classify", "exclude"]),
    stream: z.enum(STREAMS).optional(),
    condition: z
      .enum(["clean", "food_soiled", "unwrapped", "wrapped", "unknown"])
      .optional(),
  }),
  z.object({
    action: z.literal("add"),
    label: z.string().trim().min(1).max(100),
    stream: z.enum(STREAMS),
    condition: z.enum([
      "clean",
      "food_soiled",
      "unwrapped",
      "wrapped",
      "unknown",
    ]),
  }),
  z.object({
    action: z.literal("correction"),
    index: z.number().int().nonnegative(),
    status: z.enum(["reported", "verified", "unresolved"]),
    safeHandover: z.boolean().optional(),
    note: z.string().trim().max(300).default(""),
  }),
  z.object({ action: z.literal("notice"), sent: z.boolean() }),
  z.object({ action: z.literal("complete_manual"), attested: z.literal(true) }),
  z.object({
    action: z.literal("mass"),
    totalGrams: z.number().positive().max(100000),
    contaminantGrams: z.number().nonnegative().max(100000),
  }),
]);
class Invalid extends Error {}
export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const result = actionSchema.safeParse(await request.json().catch(() => null));
  if (!result.success)
    return Response.json(
      { error: "Invalid inspection update." },
      { status: 400 },
    );
  const action = result.data;
  try {
    const scan = await updateScan(id, (current) => {
      const at = new Date().toISOString();
      if (action.action === "notice") {
        if (action.sent && (inspectionStatus(current) === "review" || !current.residentToken || !hasOpenContaminants(current)))
          throw new Invalid("Finish the inspection before confirming a resident notice.");
        return { ...current, noticeSentAt: action.sent ? current.noticeSentAt ?? at : undefined };
      }
      if (action.action === "complete_manual") {
        const reused = needsReuseReview(current);
        if (reused && current.items.some((item, index) => !item.excluded && item.verification !== "human" && !isVerified(current, index)))
          throw new Invalid("Confirm or exclude every item in person before resolving the reused-photo alert.");
        if (
          current.items.some(
            (i) =>
              !i.excluded &&
              i.verification !== "human" &&
              (!i.counted || current.imageUsable === false),
          )
        )
          throw new Invalid(
            "Confirm or exclude all unresolved detections before completing manual inspection.",
          );
        const result = scoreItems(current.items, current.declared, true);
        const reviewed = {
          ...current,
          ...result,
          manualInspection: true,
          reuseReviewedAt: reused ? at : current.reuseReviewedAt,
          imageProblem: current.imageProblem?.startsWith("Possible reused photo:") ? undefined : current.imageProblem,
          coach: undefined,
          coachKey: undefined,
          noticeSentAt: undefined,
        };
        if (
          !result.score.itemsCounted &&
          current.items.every((i) => i.excluded)
        )
          return {
            ...reviewed,
            status: "clear",
            score: { ...result.score, score: 100, grade: "A" },
          };
        return reviewed;
      }
      if (action.action === "mass") {
        if (action.contaminantGrams > action.totalGrams)
          throw new Invalid("Contaminant mass cannot exceed total mass.");
        return {
          ...current,
          massAudit: {
            totalGrams: action.totalGrams,
            contaminantGrams: action.contaminantGrams,
            at,
          },
        };
      }
      if (action.action === "correction") {
        if (needsReuseReview(current)) throw new Invalid("Resolve the reused-photo alert before recording a correction.");
        const item = current.items[action.index];
        if (!item?.wrong || !item.counted)
          throw new Invalid(
            "Confirm the contaminant before reporting a correction.",
          );
        if (
          action.status === "verified" &&
          item.harm === 3 &&
          !action.safeHandover
        )
          throw new Invalid("Confirm safe authorized handover first.");
        const previous = current.corrections?.find(
          (c) => c.itemIndex === action.index,
        );
        if (previous?.status === "verified" && action.status !== "verified")
          throw new Invalid("This correction is already verified.");
        if (previous?.status === "verified") return current;
        return {
          ...current,
          corrections: [
            ...(current.corrections ?? []).filter(
              (c) => c.itemIndex !== action.index,
            ),
            {
              itemIndex: action.index,
              status: action.status,
              at,
              actor: action.status === "reported" ? "resident" : "collector",
              method: action.status === "reported" ? "reported" : "human",
              note: action.note,
            },
          ],
        };
      }
      const items: DetectedItem[] = [...current.items];
      const index = action.action === "add" ? items.length : action.index;
      const previous = current.items[index] ?? null;
      if (action.action === "review" && !previous)
        throw new Invalid("Item not found.");
      if (
        current.corrections?.some(
          (c) => c.itemIndex === index && c.status === "verified",
        )
      )
        throw new Invalid("A verified correction cannot be reclassified.");
      if (action.action === "review" && action.decision === "exclude") {
        items[index] = {
          ...previous!,
          excluded: true,
          needsReview: false,
          verification: "human",
        };
      } else {
        const stream = action.stream;
        if (!stream) throw new Invalid("Choose a destination stream.");
        const condition = action.condition ?? "clean";
        const handling =
          stream === "hazardous"
            ? "special_care"
            : stream === "sanitary"
              ? "sanitary"
              : stream === "ewaste"
                ? "electronic"
                : "ordinary";
        items[index] = {
          ...(previous ?? {
            label: action.action === "add" ? action.label : "Item",
            material: "Human identified",
            box: [0, 0, 0, 0],
            fix_en: "",
            fix_hi: "",
          }),
          belongs_to: stream,
          attributes: {
            materialType:
              stream === "wet"
                ? "organic"
                : stream === "dry"
                  ? "composite"
                  : "other",
            handling,
            condition,
          },
          confidence: 1,
          needsReview: false,
          excluded: false,
          verification: "human",
        };
      }
      // For an unclear image, manual observations are permitted only through
      // the explicit human inspection path; remaining AI items stay unresolved.
      const updated = scoreItems(
        items,
        current.declared,
        current.imageUsable !== false || current.manualInspection === true,
      );
      return {
        ...current,
        ...updated,
        coach: undefined,
        coachKey: undefined,
        noticeSentAt: undefined,
        corrections: (current.corrections ?? []).filter(
          (c) => c.itemIndex !== index,
        ),
        reviewLog: [
          ...(current.reviewLog ?? []),
          {
            itemIndex: index,
            at,
            previous,
            decision:
              action.action === "add" ? "manual added" : action.decision,
          },
        ],
      } satisfies ScanRecord;
    });
    if (!scan)
      return Response.json({ error: "Inspection not found." }, { status: 404 });
    return Response.json(scan);
  } catch (err) {
    if (err instanceof Invalid)
      return Response.json({ error: err.message }, { status: 409 });
    console.error(err);
    return Response.json(
      { error: "Could not save inspection update." },
      { status: 500 },
    );
  }
}
