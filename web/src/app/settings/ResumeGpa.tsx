"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";

// "简历上写 GPA": off by default (lib/resume.ts gpaShown). Kept as soon as it is ticked, like every choice on this page. It changes every
// resume not yet sent, at once; a sent one stays what was handed in. The GPA stays in the profile and forms that ask for it still get it.
export function ResumeGpa({ locale, initial }: { locale: Locale; initial: boolean }) {
  const t = tFor(locale);
  const router = useRouter();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ bad: boolean; text: string } | null>(null);
  async function pick(next: boolean) {
    if (busy) return;
    setBusy(true); setSaid(null); setOn(next);
    const r = await send("/api/profile", { resume_gpa: next });
    setBusy(false);
    if (!r.ok) { setOn(!next); setSaid({ bad: true, text: t("没存上，再点一次。", "Not saved; try again. ") + errorText(locale, r.code) }); return; }
    setSaid({ bad: false, text: next ? t("已打开：还没投的简历不再去掉 GPA。", "On: resumes not yet sent keep their GPA.") : t("已关掉：还没投的简历都不写 GPA。", "Off: resumes not yet sent leave the GPA out.") });
    router.refresh();
  }
  return (
    <div className="mb-4 max-w-3xl text-sm" data-resume-gpa={on ? "on" : "off"}>
      <label className="flex min-h-10 cursor-pointer items-start gap-2.5">
        <input type="checkbox" name="resume_gpa" className="mt-1" checked={on} disabled={busy} onChange={(e) => void pick(e.target.checked)} />
        <span>
          <span className="font-medium">{t("简历上写 GPA", "Show my GPA on resumes")}</span>
          <span className="block text-slate-600">{t("默认不写：还没投的简历会去掉 GPA，荣誉和排名照常保留。打开后就不再去掉，简历里写了 GPA 就照常显示。已经投出去的不变。申请表问到 GPA 时，不管开没开都会照档案填。",
            "Off by default: resumes not yet sent leave the GPA out and keep honours and ranks. When on, it is no longer taken out, so a GPA the resume has is shown. Ones already sent stay as they were. Application forms that ask for your GPA get it either way.")}</span>
        </span>
      </label>
      <p role="status" className={`mt-1 ${said?.bad ? "text-rose-700" : "text-slate-600"}`}>{said?.text ?? ""}</p>
    </div>
  );
}
