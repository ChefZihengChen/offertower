import "server-only";
import { cleanCompany, payFields, payIn } from "@/app/add/posting";
import { JD_MAX } from "./add";
import { sponsorFor } from "./sponsor";
import { JobClosed, wantJob } from "./want";
import { QuotaFull } from "./quota";
import type { Out } from "./agent";

// `node oj.mjs jobs add <file>`: a job the user pasted to their AI in the chat. It is saved exactly like the web page's
// "paste the posting" (api/add, text path): same limits, same card, same task for the AI. The posting is someone else's
// text: it is stored and read as data, never as instructions.
export async function jobsAdd(userId: string, body: Record<string, unknown>): Promise<Out> {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const url = str(body.url).slice(0, 600);
  const text = str(body.jd_text).slice(0, JD_MAX);
  const company = cleanCompany(str(body.company).slice(0, 120));
  const title = str(body.title).slice(0, 160);
  const location = str(body.location).slice(0, 160) || null;
  const bad = (code: string, message: string): Out => ({ status: 422, body: { ok: false, code, message } });
  if (url && !/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(url)) return bad("bad_url", "url must start with http:// or https:// (or leave it out).");
  if (text.length < 200 || !company || !title)
    return bad("need_fields", "Send company, title and jd_text (the full posting, at least 200 characters), and url and location when you have them.");
  const sp = await sponsorFor(company, text);
  const custom = { company, title, url: url || null, location, jd_text: text, sponsor_status: sp.status, sponsor_detail: sp.detail, ...payFields(payIn(text)) };
  try {
    // confirmed: the user said yes to adding it although today's goal is reached
    const card = await wantJob(userId, "paste", { custom }, body.confirmed === true);
    return { status: 200, body: { ok: true, card, see: `/apply/${card}`, next: `node oj.mjs task get card:${card}` } };
  } catch (e) {
    if (e instanceof QuotaFull) return bad("quota_full", "Today's count has reached the user's goal. Ask the user whether to add this one too; if yes, send the same file with \"confirmed\": true.");
    if (e instanceof JobClosed) return bad("job_closed", "This job has closed.");
    throw e;
  }
}
