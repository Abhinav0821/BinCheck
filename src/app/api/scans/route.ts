import { connection } from "next/server";
import { listScans } from "@/lib/store";

export async function GET() {
  await connection(); // always read the latest scans, never a build-time copy
  return Response.json(await listScans());
}
