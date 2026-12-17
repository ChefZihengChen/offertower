import type { Issue, Resume } from "@/lib/types";
import type { Refused } from "./stage-text";

/** Every line of a resume that can be reworded by hand, in the order it is printed. */
export const bulletRows = (resume: Resume) => (["experience", "projects"] as const).flatMap((group) => resume[group].flatMap((g, gi) =>
  g.bullets.map((b, bi) => ({ key: `${group}-${gi}-${bi}`, group, g: gi, b: bi, where: "org" in g ? g.org : g.name, heading: b.heading, text: b.text }))));

/** The first line of a resume that does not match the facts, on the job's own page; "简历有 N 处对不上" (app/apply/LookTag.tsx) leads to it. */
export const WRONG_FIRST = "wrong-first";

/** at: the line it is about (bulletRows key); null when it is about something else, or when it cannot be told. */
export type Marked = Refused & { at: string | null };

/** The lines the user called still right (lib/types.ts Resume held) and that are not asked about again: the mark, the line in bulletRows when it
 *  is one, its words. */
export function agreedLines(resume: Resume, issues: Issue[]): { by: string; at: string | null; text: string }[] {
  const rows = bulletRows(resume);
  return (resume.held ?? []).flatMap((h) => (!h.by || issues.some((x) => x.line && h.by!.startsWith(`${x.line}:`)) ? []
    : [{ by: h.by, at: rows.find((r) => [r.heading, r.text].filter(Boolean).join("\n") === h.text)?.key ?? null, text: h.text.replace(/\n/g, " · ") }]));
}

/** What the check found, each with its line. The check names a line by employer and heading, and several lines may share
 *  both: then each of them is put to the same check alone (`check`). One that still cannot be told is left open. */
export function markIssues(resume: Resume, issues: Issue[], check: (r: Resume) => Issue[]): Marked[] {
  const rows = bulletRows(resume), taken = new Set<string>();
  const same = (a: Issue, b: Issue) => a.where === b.where && a.problem.en === b.problem.en;
  return issues.map((x) => {
    // it names its line itself (lib/resume.ts issuesNow); a title, a school or a list is none that can be reworded by hand
    if (x.line) { const row = rows.find((r) => r.key === x.line); return { ...x, at: row?.key ?? null, text: row?.text ?? x.said }; }
    const here = rows.filter((r) => `${r.where} · ${r.heading}` === x.where);
    const only = (r: (typeof rows)[number]): Resume => ({ ...resume,
      experience: resume.experience.map((e, i) => ({ ...e, bullets: r.group === "experience" && r.g === i ? [e.bullets[r.b]] : [] })),
      projects: resume.projects.map((p, i) => ({ ...p, bullets: r.group === "projects" && r.g === i ? [p.bullets[r.b]] : [] })) });
    // two lines with the same fault have the same reason twice, in the lines' order
    const row = here.length < 2 ? here[0] : here.filter((r) => check(only(r)).some((y) => same(x, y))).find((r) => !taken.has(`${r.key} ${x.problem.en}`));
    if (!row) return { ...x, at: null };
    taken.add(`${row.key} ${x.problem.en}`);
    return { ...x, at: row.key, text: row.text };
  });
}
