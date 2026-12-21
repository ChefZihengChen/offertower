import "server-only";
import { q } from "./db";

/** The numbers of the user's jobs whose company or title holds every word that was typed. The AI log has no names in it, so a search by
 *  name asks the jobs first and the log then by number (app/ai-log/page.tsx). A removed job has no name left and is not found this way. */
export async function jobsNamed(userId: string, text: string): Promise<number[]> {
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return [];
  const like = words.map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`);
  const rows = await q<{ id: number }>(
    `select c.id::int as id from cards c left join jobs j on j.job_key = c.job_key
      where c.user_id = $1 and concat_ws(' ', coalesce(j.company, c.custom->>'company'), coalesce(j.title, c.custom->>'title')) ilike all($2::text[])
      order by c.id desc limit 5000`, [userId, like]);
  return rows.map((r) => r.id);
}
