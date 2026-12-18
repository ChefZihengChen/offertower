import type { ApplyAuth } from "@/lib/apply-auth";
import { tFor, type Locale } from "@/lib/i18n";

// What the extension cannot do for a job, said on the list (a tag) and on the job's own page (a sentence): the company
// wants an account first, or its form is one the extension does not fill. With "materials only" the user fills in every
// form anyway, so only the account is worth saying.
type Props = { by?: "extension" | "account" | "other"; sample?: boolean; auth: ApplyAuth; locale: Locale };
const kindOf = ({ by, sample, auth }: Props) => (sample ? null : by === "account" ? "account" : by === "other" && auth === "fill" ? "other" : null);

export function ByTag(props: Props) {
  const t = tFor(props.locale), kind = kindOf(props);
  if (!kind) return null;
  return <span data-by={kind} className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">{kind === "account" ? t("要注册账号", "Needs an account") : t("要自己填", "Fill in yourself")}</span>;
}

export function ByNote(props: Props) {
  const t = tFor(props.locale), kind = kindOf(props);
  if (!kind) return null;
  return (
    <p data-by={kind} className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">{kind === "account"
      ? t("这家要先注册账号。请你本人注册、登录和提交，简历和答案在这一页准备好了。", "This company needs an account. Sign up, sign in and submit yourself; your resume and answers are ready on this page.")
      : t("插件填不了这家的表，请按这一页的答案复制过去。", "The extension cannot fill this form. Copy the answers from this page.")}</p>
  );
}
