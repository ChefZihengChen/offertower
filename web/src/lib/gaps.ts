// The notes on what a posting asks for and the user's facts lack. An AI said "no metrics experience" to somebody with a reporting and attribution
// fact, so a note is not taken as it comes: every gap is held against ALL the facts here, by the program. A gap that something on file comes near to
// names it ("you have X, Y is missing", or the nearest fact in its own words); only one that nothing comes near to says so. And the other way round:
// what a note says the user HAS stands only with a fact of theirs that holds its numbers and names.
// No imports, so a plain Node test can load it.

export type GapFact = { id: number; kind?: string; statement?: string | null; en?: string | null; org?: string | null; role?: string | null };
/** One gap as the AI hands it in; a plain sentence is taken too. */
export type RawGap = { asks?: unknown; have?: unknown; lack?: unknown; fact_ids?: unknown };

const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

// Kinds of work that go by many names. A posting's words and a fact that fall in the same one are near each other. Only for showing the fact beside the
// gap: nothing here says that the user meets what is asked.
const TOPICS: RegExp[] = [
  /\b(?:metrics?|kpis?|dashboards?|trackers?|tracking|report(?:s|ing)?|scorecards?|attribution|analytics|measur\w+|tableau|looker|power bi)\b|报表|报告|指标|看板|仪表盘|归因|数据分析|统计表|周报|月报|追踪|跟踪表/i,
  /\b(?:a\/b|ab|split|experiment\w*|hypothes\w+|causal|incrementality)(?:[ -]?test\w*)?\b|实验|对照组/i,
  /\b(?:stakeholders?|cross[- ]functional|partnered|liais\w+|coordinat\w+|present(?:ed|ations?|ing))\b|跨部门|沟通|协调|对接|汇报|演示/i,
  /\b(?:project manage\w*|program manage\w*|roadmaps?|timelines?|milestones?|agile|scrum|sprints?|jira|asana)\b|项目管理|排期|进度|里程碑|敏捷/i,
  /\b(?:customers?|clients?|users?) (?:success|support|service|interviews?|research|facing|feedback)\b|\bcrm\b|\bsalesforce\b|\bhubspot\b|客户|客服|用户访谈|用户调研/i,
  /\b(?:machine learning|ml|models?|modell?ing|predict\w+|forecast\w*|regression|classif\w+|deep learning|nlp|llms?)\b|机器学习|建模|模型|预测/i,
  /\b(?:etl|pipelines?|data (?:warehouse|engineering|ingestion|cleaning|quality)|airflow|dbt|snowflake|bigquery|redshift)\b|数据管道|数据清洗|数仓/i,
  /\b(?:sql|databases?|quer(?:y|ies)|postgres\w*|mysql)\b|数据库|查询/i,
  /\b(?:documentation|document(?:ed|s)?|sops?|process(?:es)? (?:map\w*|improve\w*|document\w*)|technical writing|playbooks?|runbooks?)\b|文档|流程图|操作手册/i,
  /\b(?:campaigns?|marketing|seo|sem|social media|content|paid (?:media|search)|advertis\w+|email marketing)\b|营销|投放|广告|推广|社媒|内容运营/i,
  /\b(?:financ\w+|budget\w*|accounting|p&l|valuation|audit\w*)\b|财务|预算|会计|审计/i,
  /\b(?:operations?|logistics|supply chain|inventory|procurement|warehouse)\b|运营|物流|供应链|库存|采购/i,
  /\b(?:lead(?:ing)?|led|manag(?:e|ed|ing) (?:a )?(?:team|people)|mentor\w*|supervis\w+|train(?:ed|ing) (?:new|staff|colleagues))\b|带人|带队|带教|培训/i,
  /\b(?:automat\w+|scripts?|scripting|macros?|vba)\b|自动化|脚本/i,
];
// words too common in postings and resumes to bring two things near each other by themselves
const COMMON = new Set(("about above ability able across also and any application applications apply asks based been being best both build built business candidate candidates company create created data day degree design develop developed "
  + "development different does each environment equivalent etc every experience experienced facts fast field from good great hands have help high highly including into job knowledge large level like make management manage member more most "
  + "must need needs other over own paced plus posting preferred product professional proficiency proficient project projects proven related required requires requirements role similar skill skills small software solid some strong support "
  + "system systems team teams technical technology than that the their them there these they this through time tools understanding use used user users using various well what when where which while will with within work worked working would "
  + "year years you your not none lack lacks lacking missing without mention mentioned").split(" "));
const stem = (w: string) => w.replace(/(?:ing|ed|es|s)$/, "");
const wordsIn = (s: string) => new Set((s.toLowerCase().match(/[a-z][a-z0-9+#.]{2,}/g) ?? []).map((w) => w.replace(/\.+$/, "")).filter((w) => !COMMON.has(w)).map(stem).filter((w) => w.length > 2));
const textOf = (f: GapFact) => [f.role, f.org, f.statement, f.en].map(str).filter(Boolean).join(" ");
// a school entry says where and what somebody studied: near a gap only by its own words, never by a kind of work
const studied = (f: GapFact) => f.kind === "education";

/** The facts that come nearest to what is asked, best first (at most two); none when nothing on file does. */
export function nearest(asks: string, facts: GapFact[]): GapFact[] {
  const topics = TOPICS.filter((t) => t.test(asks)), words = wordsIn(asks);
  return facts.map((f, i) => {
    const text = textOf(f), own = wordsIn(text);
    const shared = [...words].filter((w) => own.has(w)).length, kinds = studied(f) ? 0 : topics.filter((t) => t.test(text)).length;
    return { f, i, score: kinds * 3 + shared * 2 };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, 2).map((x) => x.f);
}

const quote = (f: GapFact, english: boolean) => {
  const s = Array.from((english && str(f.en)) || str(f.statement));
  return s.length > 90 ? `${s.slice(0, 88).join("")}…` : s.join("");
};
// what a claim holds that can be looked up: its numbers, and names and tools in Latin letters (a capital, a digit or "+" / "#" in them)
const checkable = (s: string) => (s.match(/[A-Za-z0-9][A-Za-z0-9+#.%]*/g) ?? []).map((w) => w.replace(/\.+$/, "")).filter((w) => /\d/.test(w) || /[A-Z].*[A-Z]|[+#]/.test(w) || /^[A-Z][a-z]{2,}$/.test(w));
/** Does what a note says the user has stand on the facts it names? */
function haveHolds(have: string, cited: GapFact[]): boolean {
  if (!have || !cited.length) return false;
  const said = cited.map(textOf).join(" ").toLowerCase();
  const first = /^[A-Za-z]+/.exec(have)?.[0];   // a capital at the head of the sentence is no name
  return checkable(have).every((w) => (w === first && !/\d|[A-Z].*[A-Z]/.test(w)) || said.includes(w.toLowerCase()));
}

const DENIES = /没有|没写|没提|没做过|缺少|缺乏|不具备|未提|未涉及|无相关|\b(?:no|not|none|lacks?|lacking|missing|without|never|don't|doesn't|do not|does not)\b/i;
const NEAREST = { zh: (q: string) => `最接近的事实：「${q}」`, en: (q: string) => `Nearest fact: "${q}"` };
const MADE_HERE = /最接近的事实：「|（对照的事实：「|对照过你的全部事实，没有相近的$|Nearest fact: "|\(fact: "|checked against all your facts, nothing comes close$/;

/** The notes as the page keeps them: sentences in the user's language, each held against all the facts. Giving them in again changes nothing. */
export function gapNotes(raw: unknown, facts: GapFact[], english: boolean, max = 8): string[] {
  const byId = new Map(facts.map((f) => [f.id, f])), out: string[] = [];
  for (const g of Array.isArray(raw) ? raw : []) {
    if (typeof g === "string") {
      const s = str(g).slice(0, 600);
      if (!s) continue;
      // a plain sentence that denies something a fact comes near to: the fact is put beside it, unless the note already names one (or was made here)
      const near = DENIES.test(s) && !MADE_HERE.test(s) ? nearest(s, facts) : [];
      const named = near.some((f) => [quote(f, true), quote(f, false)].some((x) => x && s.includes(x)));
      out.push(near.length && !named ? `${s.replace(/[。.;；\s]+$/, "")}${english ? ". " : "。"}${NEAREST[english ? "en" : "zh"](quote(near[0], english))}` : s);
      continue;
    }
    if (!g || typeof g !== "object") continue;
    const { asks: a, have: h, lack: l, fact_ids } = g as RawGap;
    const asks = str(a).slice(0, 120), lack = str(l).slice(0, 120);
    if (!asks) continue;
    const cited = (Array.isArray(fact_ids) ? fact_ids : []).flatMap((id) => (byId.has(id as number) ? [byId.get(id as number)!] : []));
    const have = haveHolds(str(h), cited) ? str(h).slice(0, 120).replace(/[。.；;，,]+$/, "") : "";
    const near = have ? cited : nearest(`${asks} ${lack}`, facts), q = near.length ? quote(near[0], english) : "";
    out.push(english
      ? have ? `The posting asks for ${asks}: you have ${have}${lack ? `; what is missing is ${lack}` : ""} (fact: "${q}")`
        : q ? `The posting asks for ${asks}: your facts do not say this directly. ${NEAREST.en(q)}` : `The posting asks for ${asks}: checked against all your facts, nothing comes close`
      : have ? `岗位要 ${asks}：你有${have}${lack ? `，还缺${lack}` : ""}（对照的事实：「${q}」）`
        : q ? `岗位要 ${asks}：你的事实里没有直接写到。${NEAREST.zh(q)}` : `岗位要 ${asks}：对照过你的全部事实，没有相近的`);
  }
  return [...new Set(out)].slice(0, max);
}
