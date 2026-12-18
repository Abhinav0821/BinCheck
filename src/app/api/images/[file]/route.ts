import { promises as fs } from "fs";
import path from "path";
import { IMAGE_DIR } from "@/lib/store";

const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

export async function GET(_req: Request, ctx: RouteContext<"/api/images/[file]">) {
  const { file } = await ctx.params;
  // Only plain generated names, never a path.
  if (!/^[a-z0-9]+\.(jpg|png|webp)$/.test(file)) return new Response("Not found", { status: 404 });
  try {
    const bytes = await fs.readFile(path.join(IMAGE_DIR, file));
    return new Response(new Uint8Array(bytes), {
      headers: { "Content-Type": TYPES[file.split(".")[1]], "Cache-Control": "public, max-age=31536000, immutable" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
