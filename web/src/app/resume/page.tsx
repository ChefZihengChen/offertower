import { redirect } from "next/navigation";

// The base resume is a section of "我的档案" now (app/profile/BaseResume.tsx). This address stays: old bookmarks, the
// onboarding page and the user's AI (lib/agent.ts `see`) point at it.
export default function Resume() {
  redirect("/profile#resume");
}
