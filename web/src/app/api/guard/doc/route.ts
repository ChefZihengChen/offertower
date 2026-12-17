import { apiDoc } from "@/lib/guard";

// G7: the API billing notice for /help/api and the dialog: ?lang=zh|en -> { version, markdown }. Read from docs/api-billing*.md
// whose first line carries `<!-- version: ... -->`; a new version asks the user to agree again.
export async function GET(req: Request) {
  const lang = new URL(req.url).searchParams.get("lang") === "en" ? "en" : "zh";
  const d = apiDoc(lang);
  if (!d) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json(d, { headers: { "Cache-Control": "no-store" } });
}
