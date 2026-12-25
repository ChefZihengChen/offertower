import path from "node:path";
import { cookies } from "next/headers";
import { ensureProfile, requireUser } from "@/lib/auth";
import { answers as savedAnswers } from "@/lib/answers-server";
import { getFacts, getProfile, LOCAL_ZONE } from "@/lib/feed";
import { plan, planView } from "@/lib/interview";
import { getT } from "@/lib/locale";
import { oldResume } from "@/lib/old-resume";
import { titled } from "@/lib/page-title";
import { missingBasics } from "@/lib/required";
import { setupInputOf } from "@/lib/setup-server";
import { OnboardingFlow } from "./OnboardingFlow";

export const generateMetadata = () => titled("建档", "Set up your profile");
export default async function OnboardingPage() {
  const user = await requireUser();
  await ensureProfile(user.id);
  const { locale } = await getT();
  const [p, facts, input, saved] = await Promise.all([getProfile(user.id), getFacts(user.id), setupInputOf(user.id), savedAnswers.list(user.id, LOCAL_ZONE)]);
  const kept = oldResume();
  const lastStep = Number((await cookies()).get("oj_onboarding_step")?.value) || null;
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 min-[1440px]:max-w-6xl">
      <OnboardingFlow
        locale={locale}
        kept={kept && { kind: kept.kind, at: kept.at }}
        state={{ profile: input!.profile, facts: input!.facts, base: input!.base, interns: input!.interns, grad_hint: input!.grad_hint ?? null,
          answers: saved.items.map((x) => ({ key: x.key, set: x.set, version: x.version })) }}
        hasBase={input!.base}
        done={!!p!.onboarding?.done}
        // a new user's first answer takes the device's time zone with it (after that, only the user changes it)
        zone={missingBasics(p!).length ? "device" : null}
        // the folder the user opens in their AI (this app runs from its web/ folder)
        folder={path.resolve(process.cwd(), "..")}
        lastStep={lastStep}
        plan={planView(plan(facts, p!.onboarding?.interview ?? {}))}
      />
    </div>
  );
}
