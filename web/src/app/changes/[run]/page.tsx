import Link from "next/link";
import { notFound } from "next/navigation";
import { blocksOf, clearedText, goneText, laterText, takenBackText, valueLines, sides, cellName, type Change, type Line, type Pair } from "@/components/changes-text";
import { actionText, clock, goneJob, listJobName, tableName, type LogItem } from "@/components/guard-text";
import { HOUSEKEEPING } from "@/components/log-text";
import { box, link, page } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { cardView, jobOf } from "@/lib/cards";
import { one } from "@/lib/db";
import { LOCAL_ZONE } from "@/lib/feed";
import { guard } from "@/lib/guard";
import { getT } from "@/lib/locale";
import { titled } from "@/lib/page-title";

export const generateMetadata = () => titled("AI 改了什么", "What AI changed");

// What one run of the AI changed: before on the left, after on the right (one above the other in a narrow window). The words are read from the
// user's own data as it is now and from the old values kept for the take-back (30 days); the AI log has none of them, only the link here.

function Side({ head, lines, none, name }: { head: string; lines: Line[]; none: string; name: { gone: string; new: string } }) {
  return (
    <div className="min-w-0 p-3">
      <p className="text-xs font-medium text-slate-600">{head}</p>
      {!lines.length && <p className="mt-1 text-sm text-slate-600">{none}</p>}
      <ul className="mt-1 space-y-1 text-sm leading-6 text-slate-900">
        {lines.map((l, k) => (
          <li key={k} data-line={l.mark} className={`break-words rounded px-2 ${l.mark === "gone" ? "bg-rose-50" : l.mark === "new" ? "bg-emerald-50" : ""}`}>
            {l.mark !== "same" && <span className="mr-1 text-xs font-medium text-slate-700">{l.mark === "gone" ? name.gone : name.new}</span>}{l.text}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default async function Changes({ params }: PageProps<"/changes/[run]">) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const run = decodeURIComponent((await params).run);
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(run)) notFound();
  const item = (await guard.listRuns({ run, size: 50 })).items.find((i) => i.id === run) as LogItem | undefined;
  if (!item) notFound();
  const writes = await guard.changesOf(run, user.id);
  const card = item.jobId ? await cardView(user.id, item.jobId).catch(() => null) : null;
  const job = item.jobId ? (card ? listJobName(t, jobOf(card), item.jobId) : goneJob(t, item.jobId)) : "";

  /** A base resume keeps every version: the one before is read as it was, also after the 30 days. */
  const base = async (id: number) => {
    const now = await one<{ version: number; content: unknown }>("select version::int, content from base_resumes where user_id = $1 and id = $2", [user.id, id]);
    const was = now && await one<{ content: unknown }>("select content from base_resumes where user_id = $1 and version < $2 order by version desc limit 1", [user.id, now.version]);
    return now ? { before: was?.content ?? null, after: now.content, version: now.version } : null;
  };
  const drawn = await Promise.all(writes.map(async (w) => {
    const changes: Change[] = await Promise.all(w.changes.map(async (c) => {
      if (c.table !== "base_resumes" || c.kind !== "insert") return c;
      const b = await base(Number(c.pk.id));
      return { ...c, cells: c.cells.map((x) => (x.column === "content" && b ? { ...x, before: b.before } : x)) };
    }));
    const kept = w.purged && w.made?.kind === "base" ? await base(w.made.id) : null;
    const pair: Pair | null = kept ? { name: cellName(t, "base_resumes", "content"), state: "same", ...sides(valueLines(t, locale, "base_resumes", "content", kept.before) ?? [], valueLines(t, locale, "base_resumes", "content", kept.after) ?? []) } : null;
    return { w, pair, ...blocksOf(t, locale, changes) };
  }));

  const kindWord = { insert: t("新加的", "Added"), update: t("改过的", "Changed"), delete: t("删掉的", "Removed") };
  const pairView = (p: Pair, kind: Change["kind"], undone: boolean) => (
    <div key={p.name} className="border-t border-slate-200" data-pair={p.name}>
      <p className="px-3 pt-3 text-sm font-medium text-slate-800">{p.name}</p>
      <div className="grid divide-y divide-slate-200 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        <Side head={t("改之前", "Before")} lines={p.before} none={kind === "insert" ? t("原来没有", "It wasn't there") : t("原来是空的", "It was empty")} name={{ gone: t("去掉", "Removed"), new: t("新", "New") }} />
        <Side head={p.state === "same" && !undone ? t("改之后", "After") : t("现在", "Now")} lines={p.after} none={kind === "delete" || p.state === "gone" ? t("没有了", "No longer there") : t("空的", "Empty")} name={{ gone: t("去掉", "Removed"), new: t("新", "New") }} />
      </div>
      {!undone && p.state !== "same" && <p className="px-3 pb-3 text-sm text-amber-900" data-later>{p.state === "gone" ? goneText(t) : laterText(t)}</p>}
    </div>
  );

  return (
    <div className={page.work}>
      <Link href={`/ai-log?q=${encodeURIComponent(run)}`} className={`text-sm ${link}`}>← {t("回到这条 AI 记录", "Back to this entry")}</Link>
      <h1 className="mt-3 text-xl font-semibold">{t("AI 改了什么", "What AI changed")}</h1>
      <p className="mt-1 break-words text-sm text-slate-700" data-changes-line>{actionText(t, item, job)}</p>
      <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">{t("这些内容从你的档案和材料里现读，AI 记录里没有这些文字。改之前的内容留 30 天。",
        "This is read from your profile and materials now; the AI record holds none of these words. What was there before is kept for 30 days.")}</p>
      {!drawn.length && <p className="mt-6 text-sm text-slate-600" data-no-changes>{t("这一次什么都没改。", "This run changed nothing.")}</p>}
      {drawn.map(({ w, pair, blocks, also }) => (
        <section key={w.seq} className="mt-6" data-write={w.seq}>
          <h2 className="text-base font-semibold text-slate-900">{new Date(w.at).toLocaleDateString(locale === "en" ? "en-US" : "zh-CN", { month: "long", day: "numeric", timeZone: LOCAL_ZONE })} {clock(locale, w.at, LOCAL_ZONE)}</h2>
          {w.undone && <p className={`mt-2 ${box.neutral}`} data-taken-back>{takenBackText(t)}</p>}
          {w.purged && (
            <div className={`mt-2 ${box.neutral}`} data-cleared>
              <p>{clearedText(t)}</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {(w.summary?.tables ?? []).filter((x) => !HOUSEKEEPING.includes(x.table)).map((x) => (
                  <li key={x.table}>{tableName(t, x.table)}{t("：", ": ")}{[x.added && t(`加了 ${x.added} 处`, `${x.added} added`), x.changed && t(`改了 ${x.changed} 处`, `${x.changed} changed`), x.removed && t(`删了 ${x.removed} 处`, `${x.removed} removed`),
                    ...(x.columns ?? []).map((c) => cellName(t, x.table, c))].filter((s, k, all) => s && all.indexOf(s) === k).join(t("、", ", "))}</li>
                ))}
              </ul>
            </div>
          )}
          {pair && <div className="mt-3 rounded-lg border border-slate-200">{pairView(pair, "insert", false)}</div>}
          {blocks.map((b, k) => (
            <div key={k} className="mt-3 rounded-lg border border-slate-200">
              <p className="px-3 py-2 text-sm text-slate-900"><b className="font-medium">{b.title}</b> <span className="text-slate-600">{kindWord[b.kind]}</span></p>
              {b.pairs.map((p) => pairView(p, b.kind, w.undone))}
            </div>
          ))}
          {!!also.length && <p className="mt-3 text-sm text-slate-600" data-also>{t(`跟着变的还有：${also.join("、")}。`, `Also changed along with it: ${also.join(", ")}.`)}</p>}
        </section>
      ))}
    </div>
  );
}
