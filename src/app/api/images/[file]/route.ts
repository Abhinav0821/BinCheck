import { readImage } from "@/lib/store";

const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

export async function GET(_req: Request, ctx: RouteContext<"/api/images/[file]">) {
  const { file } = await ctx.params;
  // Only plain generated names, never a path.
  if (!/^[a-z0-9]+\.(jpg|png|webp)$/.test(file)) return new Response("Not found", { status: 404 });
  const bytes = await readImage(file);
  if (!bytes) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(bytes), {
    headers: { "Content-Type": TYPES[file.split(".")[1]], "Cache-Control": "private, no-store" },
  });
}
