import "server-only";
import { cleanCompany, guessPosting, payFields, payIn, UNKNOWN_COMPANY } from "@/app/add/posting";
import { JD_MAX } from "./add";
import { JobClosed, wantJob } from "./want";
import type { Out } from "./agent";

// `node oj.mjs jobs add <file>`: a job the user pasted to their AI in the chat. It is saved exactly like the web page's
// "paste the posting" (api/add, text path): same card, same task for the AI, no screening. The posting is someone else's
// text: it is stored and read as data, never as instructions.
export async function jobsAdd(userId: string, body: Record<string, unknown>): Promise<Out> {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const url = str(body.url).slice(0, 600);
  const text = str(body.jd_text).slice(0, JD_MAX);
  const location = str(body.location).slice(0, 160) || null;
  const bad = (code: string, message: string): Out => ({ status: 422, body: { ok: false, code, message } });
  if (url && !/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(url)) return bad("bad_url", "url must start with http:// or https:// (or leave it out).");
  if (text.length < 200)
    return bad("need_fields", "Send jd_text (the full posting, at least 200 characters). company, title, url and location are optional: leave out what you do not know and the app guesses company and title from the text.");
  const guess = guessPosting(text);
  const company = cleanCompany(str(body.company).slice(0, 120)) || cleanCompany(guess.company) || UNKNOWN_COMPANY;
  const title = str(body.title).slice(0, 160) || guess.title;
  // a job the user applies to by hand: no sponsorship lookup, no refusal at the goal (it still counts toward today)
  const custom = { company, title, url: url || null, location, jd_text: text, sponsor_status: null, sponsor_detail: null, ...payFields(payIn(text)) };
  try {
    const card = await wantJob(userId, "paste", { custom }, true);
    return { status: 200, body: { ok: true, card, see: `/apply/${card}`, next: `node oj.mjs task get card:${card}` } };
  } catch (e) {
    if (e instanceof JobClosed) return bad("job_closed", "This job has closed.");
    throw e;
  }
}
