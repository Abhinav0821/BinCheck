import { connection } from "next/server";
import { promises as fs } from "node:fs";
import path from "node:path";
export async function GET() {
  await connection();
  const comparison = await fs.readFile(/* turbopackIgnore: true */ path.resolve("benchmark/models/results-helium-pro.json"), "utf8")
    .then((raw) => {
      const report = JSON.parse(raw) as { photos: Record<string, number>; systems: { name: string; members: string[]; heldout: unknown; household: unknown; safety: unknown }[] };
      return { photos: report.photos, systems: report.systems.filter((s) => s.members.length === 1).map(({ name, heldout, household, safety }) => ({ name, heldout, household, safety })) };
    }).catch(() => undefined);
  for (const file of [
    path.resolve(
      process.env.BINCHECK_BENCHMARK_DIR ?? "data/benchmark",
      "report.json",
    ),
    path.resolve("benchmark/results.json"),
  ]) {
    try {
      return Response.json(
        { ...JSON.parse(await fs.readFile(/* turbopackIgnore: true */ file, "utf8")), modelComparison: comparison },
        {
          headers: { "Cache-Control": "no-store" },
        },
      );
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT")
        return Response.json(
          { error: "Benchmark report unreadable" },
          { status: 500 },
        );
    }
  }
  return Response.json(null);
}
