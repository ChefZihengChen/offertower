"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { send } from "@/lib/labels";

/** "Applied" was a mistake (the user did not really submit): the job goes back into the list. */
export function UnapplyButton({ id, locale }: { id: number; locale: Locale }) {
  const t = tFor(locale);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button disabled={busy} onClick={async () => { setBusy(true); await send(`/api/cards/${id}`, { action: "unapplied" }); setBusy(false); router.replace("/apply"); router.refresh(); }}
      className="mr-4 shrink-0 text-xs text-slate-500 underline disabled:opacity-40">{t("撤销", "Undo")}</button>
  );
}
