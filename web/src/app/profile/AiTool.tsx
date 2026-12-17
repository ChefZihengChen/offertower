"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { StepLink } from "@/components/StepLink";
import { installLinks, noTool, whyNotMade } from "@/components/stage-text";
import { btn } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";

type Tool = { id: string; name: string };

/** "定制材料用的 AI": the AI tools found on this computer, one of them chosen; the choice is saved as soon as it is made. */
export function AiTool({ locale, tool, found }: { locale: Locale; tool: Tool | null; found: Tool[] }) {
  const t = tFor(locale);
  const router = useRouter();
  const [picked, setPicked] = useState<string | null>(null);   // the one being saved
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [looking, look] = useTransition();
  async function pick(x: Tool) {
    if (picked || x.id === tool?.id) return;
    setPicked(x.id);
    setMsg(null);
    const r = await send("/api/ai", { tool: x.id });
    setMsg(r.ok ? { ok: true, text: t(`已保存。下次定制用 ${x.name}。`, `Saved. The next job is tailored with ${x.name}.`) }
      : { ok: false, text: whyNotMade(t, r.code)?.text ?? errorText(locale, r.code) });
    look(() => { setPicked(null); router.refresh(); });
  }
  const note = <p role={msg?.ok === false ? "alert" : "status"} className={`mt-2 min-h-5 text-sm ${msg?.ok === false ? "text-rose-700" : "text-emerald-700"}`}>{msg?.text ?? ""}</p>;
  if (!found.length) return (
    <div data-ai-none>
      <p className="max-w-3xl text-sm text-slate-700">{noTool(t, { zh: "再回来找一次", en: "look again" })}</p>
      <p className="mt-1 flex flex-wrap gap-x-4">{installLinks(t).map((x) => <StepLink key={x.href} to={x} />)}</p>
      <button type="button" onClick={() => look(() => router.refresh())} disabled={looking} aria-busy={looking} className={`mt-3 ${btn.secondary}`}>{looking ? t("正在找…", "Looking…") : t("再找一次", "Look again")}</button>
      {note}
    </div>
  );
  const on = picked ?? tool?.id;
  return (
    <fieldset className="min-w-0" data-ai-tool={tool?.id ?? ""}>
      <legend className="mb-2 max-w-3xl text-sm text-slate-600">{t("点【定制材料】时用它来写，走你自己的订阅。", "Used when you press \"Tailor materials\", on your own plan.")}</legend>
      {found.map((x) => (
        <label key={x.id} className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm">
          <input type="radio" name="ai_tool" value={x.id} checked={on === x.id} disabled={!!picked} onChange={() => void pick(x)} />
          <span className="font-medium">{x.name}</span>
        </label>
      ))}
      {note}
    </fieldset>
  );
}
