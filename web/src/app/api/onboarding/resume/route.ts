import { after, NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { claimBaseRefresh, claimFirstBase, firstBase, refreshBase } from "@/lib/base";
import { AiLimit, NoAiError } from "@/lib/claude";
import { getLocale } from "@/lib/locale";
import { importResume } from "@/lib/onboard";

// reading the resume, and then perhaps the first base resume after the answer is sent (lib/base.ts firstBase)
export const maxDuration = 240;

// An old resume, as a PDF (at most 5 MB) or pasted text, read into facts (PRD F2).
export async function POST(req: Request) {
  const u = await getUser();
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const file = form.get("file");
  const text = String(form.get("text") ?? "").trim().slice(0, 30000);
  let pdf: { name: string; base64: string } | undefined;
  if (file && typeof file !== "string" && file.size > 0) {
    if (file.size > 5 * 1024 * 1024) return NextResponse.json({ error: "too_big" }, { status: 400 });
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.subarray(0, 5).toString() !== "%PDF-") return NextResponse.json({ error: "not_pdf" }, { status: 400 });
    pdf = { name: file.name.slice(0, 120), base64: buf.toString("base64") };
  }
  if (!pdf && text.length < 80) return NextResponse.json({ error: "empty" }, { status: 400 });
  const locale = await getLocale();   // the questions that follow are asked in the language of the page, not of the resume
  try {
    const r = await importResume(u.id, { pdf, text: pdf ? undefined : text }, locale);
    if (r.added > 0) {
      // A resume holds enough for a first base resume: it is written quietly while the interview that the reply has
      // just opened goes on (a second resume rewrites the one there is). The interview's end writes it again.
      if (await claimFirstBase(u.id)) after(() => firstBase(u.id, locale));
      else if (await claimBaseRefresh(u.id)) after(() => refreshBase(u.id, locale));
    }
    return NextResponse.json(r);
  } catch (e) {
    if (e instanceof NoAiError) return NextResponse.json({ error: "no_ai" }, { status: 503 });
    if (e instanceof AiLimit) return NextResponse.json({ error: "ai_limit", code: e.code, purpose: e.purpose, limit: e.limit }, { status: 429 });
    // The text of the error stays in the server log and in ai_calls; the page gets a fixed code. "import_failed" is
    // the sentence "the resume could not be read: try once more, or use the chat" (ERRORS in lib/labels.ts); a page
    // that does not know the code yet shows the general "please try again" sentence, never this error.
    console.error("resume import failed", e);
    return NextResponse.json({ error: "import_failed" }, { status: 502 });
  }
}
