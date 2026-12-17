import Link from "next/link";
import type { NextStep } from "./stage-text";
import { link } from "./ui";

/** One way on from a message (stage-text.ts NextStep): another page of this app, or someone else's site in a new tab.
 *  look: how it is drawn here; a step marked quiet is a plain link everywhere. */
export function StepLink({ to, look = link }: { to: Exclude<NextStep, "retry">; look?: string }) {
  const cls = to.quiet ? `inline-flex min-h-10 items-center text-sm sm:min-h-8 ${link}` : look;
  return to.away ? <a href={to.href} target="_blank" rel="noreferrer" className={cls}>{to.text}</a> : <Link href={to.href} className={cls}>{to.text}</Link>;
}
