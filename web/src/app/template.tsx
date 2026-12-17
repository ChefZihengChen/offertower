import { GuardBanner, StoppedSpacer } from "@/components/GuardBanner";

// Every page's content starts with what of the AI is stopped, and the button to resume it (GuardBanner; nothing when
// nothing is stopped). It is here and not in layout.tsx while the header is being changed elsewhere.
// Moving to the header later: put <AiStop />, <StoppedBar /> and <StoppedSpacer /> in layout.tsx as written in the
// guard notes, then make this file return just {children} (or delete it).
export default function Template({ children }: { children: React.ReactNode }) {
  return (
    <>
      <GuardBanner />
      {children}
      <StoppedSpacer />
    </>
  );
}
