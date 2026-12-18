import { ensureProfile, requireUser } from "@/lib/auth";
import { getFacts, getProfile } from "@/lib/feed";
import { plan, planView } from "@/lib/interview";
import { getT } from "@/lib/locale";
import { titled } from "@/lib/page-title";
import { Onboarding } from "./Onboarding";

export const generateMetadata = () => titled("建档", "Set up your profile");
export default async function OnboardingPage() {
  const user = await requireUser();
  await ensureProfile(user.id);
  const { locale } = await getT();
  const [p, facts] = await Promise.all([getProfile(user.id), getFacts(user.id)]);
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <Onboarding
        locale={locale}
        profile={p!}
        email={user.email ?? ""}
        factCount={facts.length}
        plan={planView(plan(facts, p!.onboarding?.interview ?? {}))}
      />
    </div>
  );
}
