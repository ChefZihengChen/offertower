import type { ApplyAuth } from "@/lib/apply-auth";
import { tFor, type Locale } from "@/lib/i18n";

// What the extension cannot do for a job, in a tag: the company wants an account first, or its form is one the extension
// does not fill (why, and what to do, is said when "auto-fill" is pressed). With "materials only" the user fills in every
// form anyway, so only the account is worth saying.
type Props = { by?: "extension" | "account" | "other"; sample?: boolean; auth: ApplyAuth; locale: Locale };
const kindOf = ({ by, sample, auth }: Props) => (sample ? null : by === "account" ? "account" : by === "other" && auth === "fill" ? "other" : null);

export function ByTag(props: Props) {
  const t = tFor(props.locale), kind = kindOf(props);
  if (!kind) return null;
  return <span data-by={kind} className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">{kind === "account" ? t("要注册账号", "Needs an account") : t("要自己填", "Fill in yourself")}</span>;
}