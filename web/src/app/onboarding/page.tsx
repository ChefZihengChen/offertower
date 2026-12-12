import { ensureProfile, requireUser } from "@/lib/auth";
import { HAS_AI } from "@/lib/claude";
import { getFacts, getProfile } from "@/lib/feed";
import { plan, planView } from "@/lib/interview";
import { getT } from "@/lib/locale";
import { history, OPENER } from "@/lib/onboard";
import { Onboarding } from "./Onboarding";

export default async function OnboardingPage() {
  const user = await requireUser();
  await ensureProfile(user.id);
  const { locale } = await getT();
  const [p, turns, facts] = await Promise.all([getProfile(user.id), history(user.id), getFacts(user.id)]);
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <Onboarding
        locale={locale}
        profile={p!}
        email={user.email ?? ""}
        turns={turns.map((t) => ({ role: t.role as "user" | "assistant", kind: t.kind, content: t.content }))}
        factCount={facts.length}
        hasAi={HAS_AI}
        opener={OPENER[locale]}
        plan={planView(plan(facts, p!.onboarding?.interview ?? {}))}
      />
    </div>
  );
}
