import { mailSummary, type MailState } from "@/components/mail-text";
import type { T } from "@/lib/i18n";
import { mail } from "@/lib/mail-auto";

// The one line beside "Email tracking" on the settings page (docs/specs/岗位库和设置页_设计.md section 4), read on the server
// as the page is drawn: "后台定时看：开着 · 上次同步 2 小时前" / "后台定时看：没开" / not connected (amber, and the section
// starts open: it is given as the section's `missing`, which the section shows as "! 还没连邮箱") / not a Mac.
// The block itself (MailSync) reads its own state and asks the page to draw again when the line would change.
export async function mailLine(t: T): Promise<{ summary: string; missing: string }> {
  const s = (await mail.state().catch(() => null)) as MailState | null;
  const m = mailSummary(t, s, Date.now());
  // the section puts its own "! " before what is missing
  return m.attention ? { summary: "", missing: m.text.replace(/^! /, "") } : { summary: m.text, missing: "" };
}
