"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import { showToast } from "@/components/Toast";
import { btn } from "@/components/ui";
import { restartBackup } from "@/components/guard-client";
import { backupButton, backupDone, backupFailed, backupNote } from "@/components/guard-text";
import { tFor } from "@/lib/i18n";

// Under "the record's backup file is missing": nothing makes a new backup by itself (lib/guard README, "What is kept"),
// so the user starts one here. It writes the whole record again and is a line of the record itself.
export function RestartBackup() {
  const t = tFor(useLocale());
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function go() {
    setBusy(true); setFailed(false);
    const r = await restartBackup();
    setBusy(false);
    // 409 not_missing: someone (another tab) already made it; the page shows the check again either way
    if (!r.ok && r.status !== 409) { setFailed(true); return; }
    showToast({ text: r.ok && r.data ? backupDone(t, r.data.rows) : t("备份已经在了。", "The backup is already there.") });
    router.refresh();
  }

  return (
    <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3" data-backup-restart>
      <button type="button" onClick={go} disabled={busy} aria-busy={busy || undefined} className={btn.secondarySm}>
        {busy ? t("正在备份…", "Backing up…") : backupButton(t)}
      </button>
      <span className="text-sm">{backupNote(t)}</span>
      {failed && <span role="alert" className="text-sm font-medium">{backupFailed(t)}</span>}
    </div>
  );
}
