import { NextResponse } from "next/server";
import { cleanCompany, guessPosting, payFields, payIn, UNKNOWN_COMPANY } from "@/app/add/posting";
import { getUser } from "@/lib/auth";
import { pageOnly, refuseKeys } from "@/lib/guard";
import { fetchPosting, JD_MAX, knownJob } from "@/lib/add";
import { cardView } from "@/lib/cards";
import { cardFor, tailor } from "@/lib/tailor-run";
import type { CustomJob } from "@/lib/types";
import { JobClosed, save } from "@/lib/want";

// adding starts the pack after the answer is sent (lib/want.ts); it may take a few minutes (P0-5)
export const maxDuration = 300;

// A pasted link or JD (PRD F16), for a job the user applies to by hand: an open job in the table becomes a card; any
// other link is read by the server (lib/page-read.ts); if it cannot be read, the JD text is pasted. Only the text is
// required (company and title are guessed when left out). No screening: no sponsorship lookup, no refusal at the daily
// goal (it still counts toward today's number). The pay range a posting states is kept with it. The same posting pasted
// twice is one card. Every failure is answered with a short code the form turns into a sentence.
// action "tailor" (the default): the page starts the user's own AI for it; "save": it only goes to the saved list. A job the
// user has already is reported with where it stands, and nothing is started twice.
export async function POST(req: Request) {
  try {
    return await add(req);
  } catch (e) {
    if (e instanceof JobClosed) return NextResponse.json({ error: "job_closed" }, { status: 409 });
    console.error("add failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}

async function add(req: Request) {
  const u = await getUser();
  const b = ((await req.json().catch(() => null)) ?? {}) as { url?: unknown; text?: unknown; company?: unknown; title?: unknown; preview?: unknown; location?: unknown; action?: unknown };
  if (b.action !== undefined && b.action !== "tailor" && b.action !== "save") return NextResponse.json({ error: "unknown action" }, { status: 400 });
  const keyBad = refuseKeys(b);   // nothing shaped like a credential is saved (lib/guard/key-shape.ts)
  if (keyBad) return keyBad;
  // looking at what a link holds changes nothing; adding the job starts the user's AI or puts it in their saved list: their own press on the page
  if (!b.preview) { const no = pageOnly(req); if (no) return no; }
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const url = str(b.url).slice(0, 600);
  const force = true;   // a job applied to by hand is never refused at the goal; it still counts
  const text = str(b.text).slice(0, JD_MAX);
  type What = { jobKey: string } | { custom: CustomJob };
  /** The job, when the user has it already: the form says where it stands before anything is pressed. */
  const mine = async (o: What) => {
    const c = await cardFor(u.id, o);
    return c ? { cardId: c.id, stage: c.stage, auto: c.auto } : {};
  };
  const put = async (kind: string, o: What) => {
    if (b.action === "save") {
      const cardId = await save(u.id, "paste", o);
      if (cardId === null) throw new Error("job not found");
      const c = await cardView(u.id, cardId);
      return NextResponse.json({ kind, cardId, stage: c?.stage ?? null, auto: c?.auto ?? null });
    }
    const r = await tailor(u.id, "paste", o, null, force);
    if ("error" in r) return NextResponse.json({ kind, error: r.error, ...(await mine(o)) }, { status: r.error === "not_found" ? 404 : 409 });
    const c = await cardView(u.id, r.cardId);
    return NextResponse.json({ kind, cardId: r.cardId, stage: c?.stage ?? null, auto: c?.auto ?? null, ...(r.already ? { already: true } : {}) });
  };
  // a link is kept on the card and opened by the user later: only a web address will do (L8)
  if (url && !/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(url)) return NextResponse.json({ error: "bad_url" }, { status: 400 });

  if (url && !text) {
    const known = await knownJob(url);
    if (known) {
      if (b.preview) return NextResponse.json({ kind: "known", job: known, ...(await mine({ jobKey: known.job_key })) });
      return put("known", { jobKey: known.job_key });
    }
    const got = await fetchPosting(url);
    if (got === "linkedin") return NextResponse.json({ kind: "need_text", why: "linkedin" });
    if (!got || got.jd_text.length < 200) return NextResponse.json({ kind: "need_text" });
    const custom = { ...got, company: got.company || UNKNOWN_COMPANY, sponsor_status: null, sponsor_detail: null };
    if (b.preview) return NextResponse.json({ kind: "fetched", custom, ...(await mine({ custom })) });
    return put("fetched", { custom });
  }

  if (text.length < 200) return NextResponse.json({ error: "need_fields" }, { status: 400 });
  const guess = guessPosting(text);
  const company = cleanCompany(str(b.company).slice(0, 120)) || cleanCompany(guess.company) || UNKNOWN_COMPANY;
  const title = str(b.title).slice(0, 160) || guess.title;
  const location = str(b.location).slice(0, 160) || null;
  // the pay range is read from the pasted text itself, with its period and currency (QA P1-9)
  const custom = { company, title, url: url || null, location, jd_text: text, sponsor_status: null, sponsor_detail: null, ...payFields(payIn(text)) };
  if (b.preview) return NextResponse.json({ kind: "text", custom, ...(await mine({ custom })) });
  return put("text", { custom });
}
