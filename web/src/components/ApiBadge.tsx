"use client";
import Link from "next/link";
import { tFor } from "@/lib/i18n";
import { useLocale } from "./LocaleProvider";
import { focusRing } from "./ui";
import { apiBadgeText } from "./guard-text";
import { useGuardState } from "./useGuardState";

// The amber tag that is always in the header while API billing is allowed (docs/specs/AI底线_设计.md 3.4), said as it
// is: allowed, paying now, using the plan, at today's number, or paused for a new version of the notice. It leads to
// the profile's switch. `row`: the narrow window's own line under the header (below 1024px the header has no room).

export function ApiBadge({ row = false }: { row?: boolean }) {
  const t = tFor(useLocale());
  const s = useGuardState();
  const text = apiBadgeText(t, s?.api);
  if (!text) return null;
  if (row) return (
    <Link href="/settings#billing" data-api-badge-row
      className={`flex min-h-10 items-center border-t border-amber-200 bg-amber-50 px-4 text-sm font-medium text-amber-900 hover:bg-amber-100 lg:hidden ${focusRing}`}>
      <span className="mx-auto w-full max-w-5xl min-[1440px]:max-w-6xl break-words">{text} →</span>
    </Link>
  );
  return (
    <Link href="/settings#billing" data-api-badge
      className={`hidden min-h-8 items-center whitespace-nowrap rounded border border-amber-200 bg-amber-50 px-2 text-xs font-medium text-amber-900 hover:bg-amber-100 lg:inline-flex ${focusRing}`}>
      {text}
    </Link>
  );
}
