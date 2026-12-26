import "server-only";
import type { Out } from "./agent";
import { applyAuth, applyAuthChosen, isApplyAuth, raises } from "./apply-auth";
import { askInWindow } from "./auth-window";
import { getProfile } from "./feed";
import { APPLY_AUTH } from "./labels";
import { saveProfile } from "./profile-save";

// `node oj.mjs profile auth <materials|fill>`: how far the user lets the app and their AI go, said in the chat.
//   - never chosen: what the user picks when setting up is saved, either level (what counts until then is "fill", so this gives nothing more);
//   - less than now, or the same: saved;
//   - more than now: only after the user pressed "Allow" in a window of the computer itself (lib/auth-window.ts). No window, no answer or a no:
//     the level stays, and the settings page is named as the other way.
// The window is asked BEFORE the command's own write begins (a write holds the database). After a no it is not shown again for a while,
// so that nobody is asked until they give in. Submit is the user's at every level.

const g = globalThis as unknown as { __ojAuthWindow?: { open: boolean; quietUntil: number } };
const state = (g.__ojAuthWindow ??= { open: false, quietUntil: 0 });
const QUIET_MS = 10 * 60_000;

const SEE = { see: "/settings#apply-auth", nothing_saved: true };
export type AuthAsk = { ok: false; why: string; out: Out } | { ok: true; subject: "auth_fill" | "auth_materials" | "auth_allowed"; save: () => Promise<Out> };

export async function askApplyAuth(userId: string, value: unknown): Promise<AuthAsk> {
  const no = (why: string, message: string, zh: string): AuthAsk => ({ ok: false, why, out: { status: 422, body: { ok: false, code: why, ...SEE, message, zh } } });
  if (!isApplyAuth(value)) return no("bad_apply_auth", "Use materials or fill: node oj.mjs profile auth materials. Nothing was changed.", "只有两档：materials（只生成材料）、fill（生成材料并填表）。没有改动。");
  const p = await getProfile(userId), now = applyAuth(p?.onboarding), more = raises(p?.onboarding, value);
  const save = async (): Promise<Out> => {
    // looked at again inside the write: what the user lowered on the page meanwhile is not raised by an older yes to something else
    if (!more && raises((await getProfile(userId))?.onboarding, value)) return { status: 422, body: { ok: false, code: "changed_meanwhile", ...SEE, message: "The user changed this on the web page just now. Nothing was changed here; read `profile get` again." } };
    const r = await saveProfile(userId, { apply_auth: value });
    return r.ok ? { status: 200, body: { ok: true, apply_auth: value, was: now, first_choice: !applyAuthChosen(p?.onboarding), ...(more ? { allowed_in_window: true } : {}), ...{ see: SEE.see },
      note: "Tell the user in one line what was recorded, and that it can be changed in Settings. They click Submit themselves at either level." } } : { status: 422, body: { ok: false, code: "bad_apply_auth", ...SEE, message: "Nothing was saved." } };
  };
  if (!more) return { ok: true, subject: `auth_${value}`, save };
  if (state.open) return no("auth_waiting", "The window that asks the user is already open on their screen. Wait for it.", "电脑上已经弹着一个小窗，等用户点完再说。");
  if (Date.now() < state.quietUntil) return no("auth_denied", "The user said no to this in the window a moment ago. Do not ask again. If they want it after all, they change it themselves in Settings (the link in `open`).", "用户刚才在小窗里点了「不允许」，别再问。用户改主意的话，自己到「设置」里改（open 里的链接）。");
  const zh = p?.locale !== "en", level = APPLY_AUTH.fill;
  state.open = true;
  const answer = await askInWindow({
    title: "Open JobHunt",
    text: zh ? `对话里的 AI 想把「投递授权」从「${APPLY_AUTH[now].zh}」改成「${level.zh}」。\n\n改了以后：${level.line.zh}\n\n是你自己要改的，才点「允许」。`
      : `The AI in your chat wants to change what Open JobHunt may do from "${APPLY_AUTH[now].en}" to "${level.en}".\n\nAfter that: ${level.line.en}\n\nPress Allow only if this is what you asked for.`,
    no: zh ? "不允许" : "Don't allow", yes: zh ? "允许" : "Allow" }).finally(() => { state.open = false; });
  if (answer === "allow") return { ok: true, subject: "auth_allowed", save };
  if (answer === "deny") {
    state.quietUntil = Date.now() + QUIET_MS;
    return no("auth_denied", "The user pressed \"Don't allow\" in the window. The permission stays as it was. Do not ask again.", "用户在小窗里点了「不允许」，授权没变。别再问。");
  }
  return no("auth_no_window", "The window that asks the user could not be shown, or nobody answered it. The permission stays as it was. The user can change it themselves in Settings (the link in `open`).",
    "小窗没弹出来，或者没人点，授权没变。用户可以自己到「设置」里改（open 里的链接）。");
}
