import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { pageOnly } from "@/lib/guard";
import { MAX_BYTES, oldResume, removeOldResume, saveOldResume } from "@/lib/old-resume";

// The old resume handed in on the onboarding page, for the user's own AI to read (lib/old-resume.ts). Only the user's own page sends it.
//   GET                      what is kept: { resume: { kind, file, text_file, bytes, at } | null }
//   POST multipart "file"    a PDF, .docx, .txt or .md, at most 5 MB          → { ok, resume, read } | 422 { error: too_big | bad_kind | empty }
//   POST json { text }       pasted text                                    → the same
//   DELETE                   take it away
export async function GET() {
  await getUser();
  return NextResponse.json({ resume: oldResume() });
}

export async function POST(req: Request) {
  const no = pageOnly(req);
  if (no) return no;
  await getUser();
  const type = req.headers.get("content-type") ?? "";
  let r;
  if (type.startsWith("multipart/form-data")) {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES + 64 * 1024) return NextResponse.json({ error: "too_big" }, { status: 422 });
    const form = await req.formData().catch(() => null);
    const f = form?.get("file");
    if (!f || typeof f === "string") return NextResponse.json({ error: "empty" }, { status: 422 });
    r = await saveOldResume({ name: f.name, bytes: Buffer.from(await f.arrayBuffer()) });
  } else {
    const b = (await req.json().catch(() => null)) as { text?: unknown } | null;
    if (!b || typeof b.text !== "string") return NextResponse.json({ error: "bad_request" }, { status: 400 });
    r = await saveOldResume({ text: b.text });
  }
  console.log(`[open-jobhunt] old resume: ${r.ok ? `kept (${r.resume.kind}${r.read ? ", text read" : ""})` : r.code}`);
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.code }, { status: 422 });
}

export async function DELETE(req: Request) {
  const no = pageOnly(req);
  if (no) return no;
  await getUser();
  removeOldResume();
  return NextResponse.json({ ok: true });
}
