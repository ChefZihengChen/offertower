import { ensureProfile, requireUser } from "@/lib/auth";
import { answers as savedAnswers } from "@/lib/answers-server";
import { one } from "@/lib/db";
import { getFacts, getProfile, LOCAL_ZONE } from "@/lib/feed";
import { plan, planView } from "@/lib/interview";
import { getT } from "@/lib/locale";
import { titled } from "@/lib/page-title";
import { Onboarding } from "./Onboarding";

export const generateMetadata = () => titled("建档", "Set up your profile");
export default async function OnboardingPage() {
  const user = await requireUser();
  await ensureProfile(user.id);
  const { locale } = await getT();
  const [p, facts, saved, base] = await Promise.all([getProfile(user.id), getFacts(user.id), savedAnswers.list(user.id, LOCAL_ZONE),
    one<{ n: number }>("select 1 as n from base_resumes where user_id = $1 limit 1", [user.id])]);
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <Onboarding
        locale={locale}
        profile={p!}
        email={user.email ?? ""}
        factCount={facts.length}
        hasBase={!!base}
        answers={saved}
        plan={planView(plan(facts, p!.onboarding?.interview ?? {}))}
      />
    </div>
  );
}
