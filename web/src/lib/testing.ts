import "server-only";
import { DAILY_BUDGET_USD } from "./claude";
import { q } from "./db";
import { fillSampleProfile } from "./demo";
import { getProfile, localDay, makeFeed } from "./feed";

// Test tools (/dev/tools): try the whole loop in minutes instead of waiting for tomorrow's feed. Every action touches
// only the local user's own rows.

export type TestAction = "sample_profile" | "new_feed" | "clear_cards" | "limit_3" | "limit_default" | "ai_full" | "ai_clear" | "restart";

export async function runTest(userId: string, action: TestAction): Promise<string> {
  switch (action) {
    case "sample_profile":
      // the five required answers and the sample student's facts, so matching and the resume have something to use
      await fillSampleProfile(userId);
      return "filled";
    case "new_feed": {
      // drop today's feed and its undecided cards, then make a new one now; decided cards stay in the lists
      const p = await getProfile(userId);
      if (!p?.onboarded_at) return "not_onboarded";
      const day = localDay(p.timezone);
      await q(`delete from cards where user_id = $1 and decision = 'pending'
                and feed_id in (select id from feeds where user_id = $1 and day = $2)`, [userId, day]);
      await q("delete from feeds where user_id = $1 and day = $2", [userId, day]);
      const r = await makeFeed(userId);
      return `fed ${r.n}`;
    }
    case "clear_cards":
      // every card and feed of this account: today's count goes back to 0 and seen jobs can come back
      await q("delete from cards where user_id = $1", [userId]);
      await q("delete from feeds where user_id = $1", [userId]);
      return "cleared";
    case "limit_3":
      await q("update profiles set daily_limit = 3 where user_id = $1", [userId]);
      return "limit 3";
    case "limit_default":
      await q("update profiles set daily_limit = null where user_id = $1", [userId]);
      return "limit default";
    case "ai_full":
      // pretend today's budget is spent (model 'test', no real call), to see the message without spending
      await q("insert into ai_calls (user_id, purpose, model, ok, cost_usd) values ($1, 'test', 'test', true, $2)", [userId, DAILY_BUDGET_USD + 0.01]);
      return "ai full";
    case "ai_clear":
      await q("delete from ai_calls where user_id = $1 and model = 'test'", [userId]);
      return "ai clear";
    case "restart":
      // back to a new account: no answers, facts, cards or feeds; onboarding starts again
      for (const t of ["cards", "feeds", "facts", "base_resumes", "onboarding_turns"]) await q(`delete from ${t} where user_id = $1`, [userId]);
      await q("delete from ai_calls where user_id = $1 and model = 'test'", [userId]);
      await q(`update profiles set display_name = null, needs_sponsor = null, show_no_sponsor = false, visa_status = null, school = null, degree = null, major = null,
                grad_date = null, target_roles = '{}', target_places = '{}', pref_view = null, resume_header = '{}'::jsonb,
                onboarding = '{}'::jsonb, onboarded_at = null, daily_limit = null, updated_at = now() where user_id = $1`, [userId]);
      return "restarted";
  }
}
