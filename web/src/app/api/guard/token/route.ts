import { fromWebPage, issueToken } from "@/lib/guard";

// A one-time token for the requests only the user may make (resume, API billing on). Handed only to this app's own page;
// the token of `node oj.mjs` does not get one.
export async function GET(req: Request) {
  if (!fromWebPage(req)) return Response.json({ error: "web_page_only" }, { status: 403 });
  return Response.json({ token: issueToken() }, { headers: { "Cache-Control": "no-store" } });
}
