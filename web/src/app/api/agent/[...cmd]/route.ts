import { NextResponse } from "next/server";
import { agentToken, appliedList, doctor, factsAdd, factsGet, interviewNext, profileGet, refused, taskGet, taskIdForCard, tasksList, taskSubmit, trackSubmit, type Out } from "@/lib/agent";
import { getUser } from "@/lib/auth";
import { jobsAdd } from "@/lib/jobs-add";
import { jobsImport } from "@/lib/jobs-import";
import { localOrigin } from "@/lib/local-origin";
import { jobsPick, jobsUnwant, jobsWant } from "@/lib/pick";
import { saveProfile } from "@/lib/profile-save";

// The commands of `node oj.mjs` (lib/agent.ts says who may call and how results are checked).
//   GET  doctor | profile | facts | interview | tasks | task/<id> | task/card/<job number> | applied/list | jobs/pick/<n>
//   POST profile | facts | task/<id> | task/card/<job number> | jobs/import | jobs/add | track/submit (a JSON list, or { items })
//        | want ({ ids, force? }) | unwant ({ ids })   (there is no command that submits an application)
export const maxDuration = 600;

const noTask = (card: number | null): Out => ({ status: 404, body: { ok: false, code: "no_task", message: `Job ${card} has no open task: the user has not chosen it for tailoring (it may only be saved), or its resume is already done (the user presses "Tailor again" on the page to ask again). Run \`node oj.mjs tasks\`.` } });

async function run(req: Request, ctx: RouteContext<"/api/agent/[...cmd]">, post: boolean): Promise<Response> {
  agentToken();
  const why = refused(req);
  if (why) return NextResponse.json({ ok: false, code: why }, { status: 403 });
  const { cmd } = await ctx.params;
  const u = await getUser();
  let body = post ? ((await req.json().catch(() => null)) as Record<string, unknown> | null) : null;
  // `track submit` takes a JSON list of suggestions
  if (post && cmd[0] === "track" && Array.isArray(body)) body = { items: body };
  if (post && (!body || typeof body !== "object" || Array.isArray(body))) return NextResponse.json({ ok: false, code: "bad_json", message: "The file must hold one JSON object." }, { status: 422 });
  const id = cmd[0] === "task" && /^\d{1,12}$/.test(cmd[1] ?? "") ? Number(cmd[1]) : null;
  // the number the web page shows for a job is its card number: task/card/<n> finds that job's open task
  const cardNo = cmd[0] === "task" && cmd[1] === "card" && /^\d{1,12}$/.test(cmd[2] ?? "") ? Number(cmd[2]) : null;
  const arity = id ? 2 : cardNo ? 3 : 1;
  const taskNo = id ?? (cardNo ? await taskIdForCard(u.id, cardNo) : null);
  let out: Out | null = null;
  try {
    const key = `${post ? "POST" : "GET"} ${cmd[0]}${cmd.length > arity ? " +" : ""}`;
    switch (key) {
      case "GET doctor": out = await doctor(u.id); break;
      case "GET profile": out = await profileGet(u.id); break;
      case "GET facts": out = await factsGet(u.id); break;
      case "GET interview": out = await interviewNext(u.id); break;
      case "GET tasks": out = await tasksList(u.id); break;
      case "GET applied +": if (cmd.length === 2 && cmd[1] === "list") out = await appliedList(u.id); break;
      case "GET task": if (id || cardNo) out = taskNo ? await taskGet(u.id, taskNo) : noTask(cardNo); break;
      case "GET jobs +": if (cmd.length === 3 && cmd[1] === "pick" && /^\d{1,2}$/.test(cmd[2])) out = await jobsPick(u.id, Number(cmd[2])); break;
      case "POST want": out = await jobsWant(u.id, body!); break;
      case "POST unwant": out = await jobsUnwant(u.id, body!); break;
      case "POST facts": out = await factsAdd(u.id, body!); break;
      case "POST task": if (id || cardNo) out = taskNo ? await taskSubmit(u.id, taskNo, body!) : noTask(cardNo); break;
      case "POST jobs +": {
        if (cmd.length !== 2) break;
        if (cmd[1] === "add") { const r = await jobsAdd(u.id, body!); return NextResponse.json(r.body, { status: r.status }); }
        if (cmd[1] !== "import") break;
        const r = await jobsImport(body!);
        return NextResponse.json(r.body, { status: r.status });
      }
      case "POST track +": if (cmd.length === 2 && cmd[1] === "submit") out = await trackSubmit(u.id, body!); break;
      case "POST profile": {
        // how far the AI may go (apply_auth, and the older apply_style) is the user's alone: refuse the whole request, write nothing
        if ("apply_auth" in body! || "apply_style" in body!)
          return NextResponse.json({ ok: false, code: "user_only", see: "/profile#apply-auth", url: `${localOrigin(req)}/profile#apply-auth`, nothing_saved: true,
            message: "Only the user can change how far apps and AIs may go when applying. Nothing was saved (the rest of this request too). Ask the user to open the profile page (the link in `open`) and choose it there, then send the other fields again without apply_auth or apply_style.",
            zh: "这一项只能用户自己在网页「我的档案」里改。这次提交的内容一项也没有保存；请用户打开 open 里的链接自己选，你再把其他字段去掉这一项后重新提交。" }, { status: 422 });
        // whether an F-1 student's CPT or OPT is approved is a fact only the user can state (DEC-016): refuse, write nothing
        if ("f1_work" in body!)
          return NextResponse.json({ ok: false, code: "user_only", see: "/profile#f1-work", url: `${localOrigin(req)}/profile#f1-work`, nothing_saved: true,
            message: "Only the user can say whether their CPT or OPT has been approved: ask them, and they answer on the profile page (the link in `open`). Nothing was saved (the rest of this request too). Send the other fields again without f1_work.",
            zh: "CPT 或 OPT 批没批下来，只能用户本人在网页「我的档案」里答。这次提交的内容一项也没有保存；请用户打开 open 里的链接自己选，你再把其他字段去掉 f1_work 后重新提交。" }, { status: 422 });
        // the answers to the form's self-identification questions are the user's alone too: refuse with the reason, write nothing
        if ("voluntary_answers" in body!)
          return NextResponse.json({ ok: false, code: "user_only", see: "/profile#form-answers", url: `${localOrigin(req)}/profile#form-answers`, nothing_saved: true,
            message: "Only the user can set the answers to the application forms' self-identification questions, and you cannot read them. Nothing was saved (the rest of this request too). Ask the user to open the profile page (the link in `open`) and answer there, then send the other fields again without this one.",
            zh: "这些题（性别、种族、退伍、残障等）的答案只能用户自己在网页「我的档案」里设。这次提交的内容一项也没有保存；请用户打开 open 里的链接自己填，你再把其他字段去掉这一项后重新提交。" }, { status: 422 });
        const r = await saveProfile(u.id, body!, { fromAgent: true });
        const b = (await r.json()) as Record<string, unknown>;
        return NextResponse.json(r.ok ? { ...b, ok: true } : { ok: false, code: b.error, message: "Nothing was saved." }, { status: r.ok ? 200 : 422 });
      }
    }
  } catch (e) {
    console.error("agent command failed", cmd.join("/"), e);
    return NextResponse.json({ ok: false, code: "failed" }, { status: 500 });
  }
  if (!out) return NextResponse.json({ ok: false, code: "unknown_command" }, { status: 404 });
  return NextResponse.json(out.body, { status: out.status });
}

export const GET = (req: Request, ctx: RouteContext<"/api/agent/[...cmd]">) => run(req, ctx, false);
export const POST = (req: Request, ctx: RouteContext<"/api/agent/[...cmd]">) => run(req, ctx, true);
