import { NextResponse } from "next/server";
import { agentToken, appliedList, doctor, factsAdd, factsGet, interviewNext, profileGet, refused, taskGet, taskIdForCard, tasksList, taskSubmit, trackSubmit, type Out } from "@/lib/agent";
import { getUser } from "@/lib/auth";
import { jobsAdd } from "@/lib/jobs-add";
import { jobsImport } from "@/lib/jobs-import";
import { saveProfile } from "@/lib/profile-save";

// The commands of `node oj.mjs` (lib/agent.ts says who may call and how results are checked).
//   GET  doctor | profile | facts | interview | tasks | task/<id> | task/card/<job number> | applied/list
//   POST profile | facts | task/<id> | task/card/<job number> | jobs/import | jobs/add | track/submit (a JSON list, or { items })
export const maxDuration = 600;

const noTask = (card: number | null): Out => ({ status: 404, body: { ok: false, code: "no_task", message: `Job ${card} has no open task: it is not in the user's to-apply list, or its resume is already done (the user presses Regenerate on the page to ask again). Run \`node oj.mjs tasks\`.` } });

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
