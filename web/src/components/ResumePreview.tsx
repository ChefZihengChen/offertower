// The resume as it will print, with the fact ids each line rests on as small grey numbers (PRD F13: every line shows
// what it rests on). The PDF route draws the same content without the numbers.
import { tFor, type Locale } from "@/lib/i18n";
import { headerProblem } from "@/lib/resume";
import type { Fact, Resume, ResumeHeader } from "@/lib/types";

const Ids = ({ ids }: { ids: number[] }) =>
  ids.length ? <sup className="ml-0.5 select-none text-[10px] text-slate-500 print:hidden">{ids.map((i) => `#${i}`).join(" ")}</sup> : null;

const dates = (a: string | null, b: string | null) => [a, b].filter(Boolean).join(" – ");

export function ResumePreview({ resume, header, facts, locale = "zh" }: { resume: Resume; header: ResumeHeader; facts?: Fact[]; locale?: Locale }) {
  const t = tFor(locale);
  const contact = [header.email, header.phone, header.linkedin, header.website, header.location].filter(Boolean).join("  |  ");
  const cited = new Set<number>();
  resume.education.forEach((e) => e.fact_ids.forEach((i) => cited.add(i)));
  resume.experience.forEach((e) => [...(e.fact_ids ?? []), ...e.bullets.flatMap((b) => b.fact_ids)].forEach((i) => cited.add(i)));
  resume.projects.forEach((p) => [...(p.fact_ids ?? []), ...p.bullets.flatMap((b) => b.fact_ids)].forEach((i) => cited.add(i)));
  resume.skills.forEach((s) => s.fact_ids.forEach((i) => cited.add(i)));
  (resume.publications ?? []).forEach((p) => p.fact_ids.forEach((i) => cited.add(i)));
  // Without a name in Latin letters and an email the resume may be read on screen, with the gap marked, but it is
  // not a resume to send: it does not print (P0-3; the PDF and the extension hand-off refuse it on the server).
  const missing = headerProblem(header);
  const gap = "rounded border border-dashed border-amber-500 bg-amber-50 px-2 font-sans text-sm font-normal text-amber-800";
  return (
    <div>
      {missing && (
        <p className="hidden print:block">
          {t("简历抬头还缺英文姓名或邮箱，所以不能打印。请先在「我的档案」里填好。", "The resume header has no name in English letters or no email yet, so the resume cannot be printed. Fill it in on your profile first.")}
        </p>
      )}
      <div className={`mx-auto max-w-[8.5in] bg-white p-8 font-serif text-[13px] leading-snug text-black shadow-sm ring-1 ring-slate-200 print:p-0 print:shadow-none print:ring-0 ${missing ? "print:hidden" : ""}`}>
        <h2 className="text-center text-xl font-bold">
          {missing === "name" ? <span className={gap}>{t("这里是你的英文姓名（还没填）", "Your name goes here (not filled in yet)")}</span> : header.name}
        </h2>
        {contact && <p className="mt-0.5 text-center text-xs">{contact}</p>}
        {missing === "email" && <p className="mt-1 text-center"><span className={gap}>{t("这里是你的邮箱（还没填）", "Your email goes here (not filled in yet)")}</span></p>}
        {resume.education.length > 0 && <Section title="Education">
          {resume.education.map((e, i) => (
            <div key={i} className="mb-1">
              <div className="flex justify-between gap-4"><b>{e.school}<Ids ids={e.fact_ids} /></b><span>{e.location}</span></div>
              <div className="flex justify-between gap-4"><i>{e.degree}</i><span>{dates(e.start, e.end)}</span></div>
              {e.details.map((d, k) => <p key={k} className="text-xs">{d}</p>)}
            </div>
          ))}
        </Section>}
        {resume.experience.length > 0 && <Section title="Experience">
          {resume.experience.map((e, i) => (
            <div key={i} className="mb-1.5">
              <div className="flex justify-between gap-4"><b>{e.org}<Ids ids={e.fact_ids ?? []} /></b><span>{e.location}</span></div>
              <div className="flex justify-between gap-4"><i>{e.title}</i><span>{dates(e.start, e.end)}</span></div>
              <ul className="ml-4 list-disc">
                {e.bullets.map((b, k) => <li key={k}>{b.heading?.trim() && <b>{b.heading}: </b>}{b.text}<Ids ids={b.fact_ids} /></li>)}
              </ul>
            </div>
          ))}
        </Section>}
        {resume.projects.length > 0 && <Section title="Projects">
          {resume.projects.map((p, i) => (
            <div key={i} className="mb-1.5">
              <div className="flex justify-between gap-4"><b>{p.name}<Ids ids={p.fact_ids ?? []} />{p.link && <span className="font-normal"> | {p.link}</span>}</b><span>{dates(p.start, p.end)}</span></div>
              <ul className="ml-4 list-disc">
                {p.bullets.map((b, k) => <li key={k}>{b.heading?.trim() && <b>{b.heading}: </b>}{b.text}<Ids ids={b.fact_ids} /></li>)}
              </ul>
            </div>
          ))}
        </Section>}
        {(resume.publications?.length ?? 0) > 0 && <Section title="Publications">
          {resume.publications!.map((p, i) => <p key={i} className="mb-0.5 pl-3 -indent-3">{p.text}<Ids ids={p.fact_ids} /></p>)}
        </Section>}
        {resume.skills.length > 0 && <Section title="Skills">
          {resume.skills.map((s, i) => <p key={i}><b>{s.category}:</b> {s.items.join(", ")}<Ids ids={s.fact_ids} /></p>)}
        </Section>}
      </div>
      {facts && cited.size > 0 && (
        <details className="mx-auto mt-3 max-w-[8.5in] text-sm print:hidden">
          <summary className="cursor-pointer text-slate-600">{t("依据", "Sources")} ({cited.size})</summary>
          <ul className="mt-2 space-y-1 text-slate-700">
            {facts.filter((f) => cited.has(f.id)).map((f) => <li key={f.id}><span className="text-slate-500">#{f.id}</span> {f.content.statement}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-3">
      <h3 className="mb-1 border-b border-black text-[12px] font-bold uppercase tracking-wider">{title}</h3>
      {children}
    </section>
  );
}
