"use client";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { refreshGuard, useGuardState } from "@/components/useGuardState";
import type { ApplyAuth } from "@/lib/apply-auth";
import { canBatch, type FillStop } from "./batch-core";
import { askAllowed, handOver, useBackCheck } from "./batch-store";
import { useExtensionVersion } from "./ExtensionNote";

// "自动申请" and "打开链接" for one job, on the list and on the job's own page. What the buttons and the sentences look like
// is in AutoApply.tsx.
//
// Nothing is given to the extension when a page opens: only the click on "自动申请" hands over this job's answers and resume,
// and only then does the form open. One exception is accepted: the extension keeps what it was given for six hours, so after
// "自动申请" was pressed once, a form opened through "打开链接" may still be filled by it.

export const act = (id: number, action: string) =>
  fetch(`/api/cards/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });

export type ApplyJob = {
  id: number; company: string; title: string;
  /** the form's address, when its questions were read; the posting's own page */
  form: string | null; posting: string | null;
  by: "extension" | "account" | "other";
  auth: ApplyAuth; closed: boolean; sample: boolean;
  /** a line of the resume does not pass the check (the user's own edit can do that) */
  issues: boolean;
  /** the resume header has no name in English letters, or no email */
  noHeader: boolean;
};

/** Why the form did not open, in the order it is looked at: what cannot be helped first, so that nobody installs an
 *  extension for a site it does not fill. */
export type Stop = "closed" | "account" | "cannot" | "issues" | "materials" | "no_ext" | "old_ext" | "header" | "failed" | "unsure" | "stopped";

/** The form is one the extension fills, and it may: then "自动申请" is the main button, otherwise "打开链接" is. */
export const canFill = (j: ApplyJob) => j.by === "extension" && !!j.form && j.auth === "fill" && !j.closed && !j.sample;

/** `shown`, `show`: at most one explanation is open on a page, so the page keeps whose it is. */
export function useAutoApply(job: ApplyJob, shown: boolean, show: (id: number | null) => void) {
  const router = useRouter();
  const version = useExtensionVersion();
  const [opening, setOpening] = useState(false);
  /** halt: with "stopped", which stop of AI it was (everything, all form filling, this job) */
  const [why, setWhy] = useState<{ stop: Stop; again?: () => void; halt?: FillStop } | null>(null);
  const stop = shown ? why : null;
  const say = (s: Stop, again?: () => void, halt?: FillStop) => { setWhy({ stop: s, again, halt }); show(job.id); };
  const close = () => show(null);
  const open = (href: string) => {
    show(null);
    void act(job.id, "apply_click");
    window.open(href, "_blank", "noopener,noreferrer");
  };
  // The user comes back while the page says that filling is not allowed, that it could not be confirmed, or that AI is stopped: asked
  // again, and the sentence goes when it is allowed. Nothing is handed over by that.
  const aboutAuth = stop?.stop === "materials" || stop?.stop === "unsure" || stop?.stop === "stopped";
  useBackCheck(aboutAuth, (x) => {
    if (x !== "yes" || !aboutAuth) return;   // the answer may come when another sentence is open
    if (document.querySelector("[data-stop]")?.contains(document.activeElement)) document.querySelector<HTMLElement>(`[data-auto="${job.id}"]`)?.focus();
    close();
  });
  // The sentence "AI is stopped" goes by itself once nothing that covers this job's form filling is stopped any more (the user pressed
  // "Resume AI" or "Resume" in the bar or the list: the page hears it from the guard's state every few seconds), not only when they come back.
  const g = useGuardState();
  const stillStopped = !g || g.stopped || (g.stoppedItems ?? []).some((i) => (i.card === null ? i.kind === "fill" : i.card === job.id && (i.kind === "fill" || i.kind === null)));
  const sayingStop = stop?.stop === "stopped";
  const closeStop = useEffectEvent(close);
  useEffect(() => { if (sayingStop && !stillStopped) closeStop(); }, [sayingStop, stillStopped]);
  /** Chrome lets a page open a tab for about 5 seconds after a click: everything before that is over in 4.5. */
  const inTime = () => Date.now() + 4500;

  /** "自动申请". */
  async function start() {
    const by = inTime();
    if (opening) return;
    if (!shown) close();   // another job's explanation
    if (job.closed) return say("closed");
    if (job.by === "account") return say("account");
    if (job.by === "other" || !job.form) return say("cannot");
    if (job.issues) return say("issues");
    if (job.auth !== "fill") {
      // the user may have allowed it in another tab since this page was drawn
      setOpening(true);
      const may = await askAllowed(1500);
      setOpening(false);
      // AI is stopped: the app did not get as far as the permission, so that is what is said
      if (typeof may === "object") { await refreshGuard(); return say("stopped", () => void start(), may); }
      if (may !== "yes") return say("materials");
      router.refresh();
    }
    if (!version) return say("no_ext");
    if (!canBatch(version)) return say("old_ext");
    if (job.noHeader) return say("header");
    setOpening(true);
    const x = await handOver(job.id, by);
    setOpening(false);
    if (x === "ready") return open(job.form);
    if (x === "not_allowed") { router.refresh(); return say("materials"); }
    // AI is stopped (lib/guard): nothing was handed over. Said as that, with where to resume, never as "could not confirm what you allow"
    if (typeof x === "object") { await refreshGuard(); return say("stopped", () => void start(), x); }
    say(x === "failed" ? "failed" : "unsure", () => void start());
  }
  /** "打开申请页" for a site that wants an account first. With the Workday trial the extension can fill pages of such a site,
   *  so it is handed over first where it can be; where it cannot, the page opens all the same. */
  async function openAccount() {
    const href = job.form ?? job.posting;
    if (opening || !href) return;
    if (version && job.auth === "fill") {
      setOpening(true);
      const x = await handOver(job.id, inTime());
      setOpening(false);
      if (x === "unsure") return say("unsure", () => void openAccount());
    }
    // AI stopped: nothing was handed over, and the page opens for the user to fill in by hand, as where the extension cannot
    open(href);
  }
  /** "打开链接": an ordinary link. With the extension here, the app is asked first whether filling is still allowed: if the
   *  user took that back somewhere this extension could not hear it, what it still holds is cleared before the page opens. */
  async function openLink(e: React.MouseEvent) {
    if (e.type === "auxclick" && e.button !== 1) return;   // the middle button opens a tab too; the right one does not
    if (!version) return void act(job.id, "apply_click");
    e.preventDefault();
    await checkedLink(inTime());
  }
  /** by: the tab must be opened before then (Chrome blocks it later, without a word), so the question gets only what is left */
  async function checkedLink(by = inTime()) {
    if (opening || !job.posting) return;
    setOpening(true);
    const x = await askAllowed(Math.max(500, by - Date.now()));
    setOpening(false);
    if (x === "unsure") return say("unsure", () => void checkedLink(inTime()));
    // AI stopped: the link still opens (the user fills in by hand; the extension asks the app itself and fills nothing while stopped)
    open(job.posting);
  }
  return { job, opening, stop, start, openAccount, openLink, close };
}
export type AutoApply = ReturnType<typeof useAutoApply>;
