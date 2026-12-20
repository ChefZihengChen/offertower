import { announce, toast } from "@/components/Toast";
import { press } from "@/components/useStages";
import type { Locale, T } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import { tellMark } from "./batch-store";

/** How long the "Undo" after "I applied" stays (Zane, 2026-12-20: 5 seconds; "Not a fit" keeps the longer default). */
export const APPLIED_UNDO_MS = 5_000;

/**
 * The note after every "I applied" button (the Ready list, a job's own page, the batch card): the same look and the same Undo as the
 * other notes, for exactly 5 seconds. Undo puts the job back as it was before the click: not on the Applications board, back in
 * Ready to apply, and the extension's batch is told too. `after` runs once the undo went through (a page that draws from the server
 * asks it again there).
 */
export function toastApplied(t: T, locale: Locale, o: { name: string; cardId: number; after?: () => void }) {
  toast({
    text: t(`「${o.name}」记为已投`, `${o.name} marked as applied`), ms: APPLIED_UNDO_MS,
    actions: [
      { text: t("撤销", "Undo"), run: async () => {
        const r = await press({ cardId: o.cardId }, "undo_applied");
        if (!r.ok) { toast({ bad: true, text: errorText(locale, r.code) }); return; }
        tellMark(o.cardId, false);
        announce(t(`${o.name}：已撤销「已投」`, `${o.name}: "Applied" undone`));   // for a screen reader, after the earlier "Applied"
        o.after?.();
      } },
      { text: t("去投递跟进 →", "See Applications →"), href: `/track#job-${o.cardId}` },
    ],
  });
}
