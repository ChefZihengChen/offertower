import { NextResponse } from "next/server";
import { cleanCompany, payFields, payIn } from "@/app/add/posting";
import { getUser } from "@/lib/auth";
import { fetchPosting, JD_MAX, knownJob } from "@/lib/add";
import { QuotaFull } from "@/lib/quota";
import { sponsorFor } from "@/lib/sponsor";
import { JobClosed, wantJob } from "@/lib/want";

// adding starts the pack after the answer is sent (lib/want.ts); it may take a few minutes (P0-5)
export const maxDuration = 300;

// A pasted link or JD (PRD F16): an open job in the table becomes a card; a posting on Greenhouse, Lever or Ashby is
// read; anything else needs the JD text pasted. The pay range a posting states is kept with it (app/add/posting.ts). The company's sponsorship record is looked up either way. Adding (not
// the preview) counts against today's limit and is refused with 429 past it (F22). The same posting pasted twice is
// one card. Every failure is answered with a short code the form turns into a sentence, never with the error itself.
export async function POST(req: Request) {
  try {
    return await add(req);
  } catch (e) {
    if (e instanceof QuotaFull) return NextResponse.json({ error: "quota_full", quota: e.quota }, { status: 429 });
    if (e instanceof JobClosed) return NextResponse.json({ error: "job_closed" }, { status: 409 });
    console.error("add failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}

async function add(req: Request) {
  const u = await getUser();
  const b = ((await req.json().catch(() => null)) ?? {}) as { url?: unknown; text?: unknown; company?: unknown; title?: unknown; preview?: unknown; force?: unknown };
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const url = str(b.url).slice(0, 600);
  const force = b.force === true;   // the user was asked at their goal and said "add it"
  const text = str(b.text).slice(0, JD_MAX);
  // a link is kept on the card and opened by the user later: only a web address will do (L8)
  if (url && !/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(url)) return NextResponse.json({ error: "bad_url" }, { status: 400 });

  if (url && !text) {
    const known = await knownJob(url);
    if (known) {
      if (b.preview) return NextResponse.json({ kind: "known", job: known });
      return NextResponse.json({ kind: "known", cardId: await wantJob(u.id, "paste", { jobKey: known.job_key }, force) });
    }
    const got = await fetchPosting(url);
    if (!got || got.jd_text.length < 200) return NextResponse.json({ kind: "need_text" });
    const sp = await sponsorFor(got.company, got.jd_text);
    const custom = { ...got, sponsor_status: sp.status, sponsor_detail: sp.detail };
    if (b.preview) return NextResponse.json({ kind: "fetched", custom });
    return NextResponse.json({ kind: "fetched", cardId: await wantJob(u.id, "paste", { custom }, force) });
  }

  const company = cleanCompany(str(b.company).slice(0, 120));
  const title = str(b.title).slice(0, 160);
  if (text.length < 200 || !company || !title) return NextResponse.json({ error: "need_fields" }, { status: 400 });
  const sp = await sponsorFor(company, text);
  // the pay range is read from the pasted text itself, with its period and currency (QA P1-9)
  const custom = { company, title, url: url || null, location: null, jd_text: text, sponsor_status: sp.status, sponsor_detail: sp.detail, ...payFields(payIn(text)) };
  if (b.preview) return NextResponse.json({ kind: "text", custom });
  return NextResponse.json({ kind: "text", cardId: await wantJob(u.id, "paste", { custom }, force) });
}
