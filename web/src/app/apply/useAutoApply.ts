"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ApplyAuth } from "@/lib/apply-auth";
import { canBatch } from "./batch-core";
import { askAllowed, handOver } from "./batch-store";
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
export type Stop = "closed" | "account" | "cannot" | "issues" | "materials" | "no_ext" | "old_ext" | "header" | "failed" | "unsure";

/** The form is one the extension fills, and it may: then "自动申请" is the main button, otherwise "打开链接" is. */
export const canFill = (j: ApplyJob) => j.by === "extension" && !!j.form && j.auth === "fill" && !j.closed && !j.sample;

/** `shown`, `show`: at most one explanation is open on a page, so the page keeps whose it is. */
export function useAutoApply(job: ApplyJob, shown: boolean, show: (id: number | null) => void) {
  const router = useRouter();
  const version = useExtensionVersion();
  const [opening, setOpening] = useState(false);
  const [why, setWhy] = useState<{ stop: Stop; again?: () => void } | null>(null);
  const stop = shown ? why : null;
  const say = (s: Stop, again?: () => void) => { setWhy({ stop: s, again }); show(job.id); };
  const close = () => show(null);
  const open = (href: string) => {
    show(null);
    void act(job.id, "apply_click");
    window.open(href, "_blank", "noopener,noreferrer");
  };
  /** Hand over now. A tab may only be opened shortly after the click: an extension that says nothing for 2.5 seconds has
   *  failed, and no answer at all after 3 (the app itself is slow) counts as "unsure". */
  const hand = () => Promise.race([handOver(job.id, 2500), new Promise<"unsure">((f) => window.setTimeout(() => f("unsure"), 3000))]);

  /** "自动申请". */
  async function start() {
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
      if (may !== "yes") return say("materials");
      router.refresh();
    }
    if (!version) return say("no_ext");
    if (!canBatch(version)) return say("old_ext");
    if (job.noHeader) return say("header");
    setOpening(true);
    const x = await hand();
    setOpening(false);
    if (x === "ready") return open(job.form);
    if (x === "not_allowed") { router.refresh(); return say("materials"); }
    say(x === "failed" ? "failed" : "unsure", () => void start());
  }
  /** "打开申请页" for a site that wants an account first. With the Workday trial the extension can fill pages of such a site,
   *  so it is handed over first where it can be; where it cannot, the page opens all the same. */
  async function openAccount() {
    const href = job.form ?? job.posting;
    if (opening || !href) return;
    if (version && job.auth === "fill") {
      setOpening(true);
      const x = await hand();
      setOpening(false);
      if (x === "unsure") return say("unsure", () => void openAccount());
    }
    open(href);
  }
  /** "打开链接": an ordinary link. With the extension here, the app is asked first whether filling is still allowed: if the
   *  user took that back somewhere this extension could not hear it, what it still holds is cleared before the page opens. */
  async function openLink(e: React.MouseEvent) {
    if (e.type === "auxclick" && e.button !== 1) return;   // the middle button opens a tab too; the right one does not
    if (!version) return void act(job.id, "apply_click");
    e.preventDefault();
    await checkedLink();
  }
  async function checkedLink() {
    if (opening || !job.posting) return;
    setOpening(true);
    const x = await askAllowed();
    setOpening(false);
    if (x === "unsure") return say("unsure", () => void checkedLink());
    open(job.posting);
  }
  return { job, opening, stop, start, openAccount, openLink, close };
}
export type AutoApply = ReturnType<typeof useAutoApply>;
