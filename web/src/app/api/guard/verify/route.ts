import { guard } from "@/lib/guard";

// G9: compare the log's hash chain, the database and the append-only file.
//   { ok, checked, firstBad: { id, at, label } | null, backupMissing, ... }   id is the row number of the first wrong row
export async function GET() {
  return Response.json(await guard.verify(), { headers: { "Cache-Control": "no-store" } });
}
