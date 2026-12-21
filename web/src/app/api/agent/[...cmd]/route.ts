import { NextResponse } from "next/server";
import { agentToken, appliedList, doctor, factsAdd, factsEdit, factsGet, factsRemove, interviewNext, interviewSkip, profileGet, refused, taskGet, taskIdForCard, tasksList, taskSubmit, trackSubmit, type Out } from "@/lib/agent";
import { getUser } from "@/lib/auth";
import { actionOf, bodyForLevel, cardOfSubject, cardStoppedBody, COMMANDS, runCommand, subjectOf } from "@/lib/guard/agent-commands";
import { guard, parseScope, refuseKeys } from "@/lib/guard";
import { jobsAdd } from "@/lib/jobs-add";
import { jobsImport } from "@/lib/jobs-import";
import { localOrigin } from "@/lib/local-origin";
import { jobsPick, jobsUnwant, jobsWant } from "@/lib/pick";
import { answersList, answersWrite } from "@/lib/answers-cmd";
import { prefsList, prefsWrite } from "@/lib/prefs";
import { saveProfile } from "@/lib/profile-save";

// The commands of `node oj.mjs` (lib/agent.ts says who may call and how results are checked; lib/guard/agent-commands.ts
// lists every command and runs it through the guard: stopped means refused, every command is logged, every write can be taken back).
//   GET  doctor | profile (?reveal=1) | facts | interview | tasks | task/<id> | task/card/<job number> | applied/list | jobs/pick/<n>
//   GET  prefs/list | answers/list
//   POST interview/skip ({ item })
//   POST facts/edit | facts/remove | prefs/add | prefs/edit | prefs/remove | prefs/reset | answers/set | answers/remove
//   POST profile | facts | task/<id> | task/card/<job number> | jobs/import | jobs/add | track/submit (a JSON list, or { items }) | stop
//        | want ({ ids }) | unwant ({ ids })   (there is no command that submits an application)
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
  const keyBody = refuseKeys(body);
  const id = cmd[0] === "task" && /^\d{1,12}$/.test(cmd[1] ?? "") ? Number(cmd[1]) : null;
  // the number the web page shows for a job is its card number: task/card/<n> finds that job's open task
  const cardNo = cmd[0] === "task" && cmd[1] === "card" && /^\d{1,12}$/.test(cmd[2] ?? "") ? Number(cmd[2]) : null;
  const arity = id ? 2 : cardNo ? 3 : 1;
  const key = `${post ? "POST" : "GET"} ${cmd[0]}${cmd.length > arity ? " +" : ""}`;
  const spec = COMMANDS[key];
  // a command the guard does not list does not run
  if (!spec) return NextResponse.json({ ok: false, code: "unknown_command" }, { status: 404 });
  // text shaped like a credential is turned away before anything runs; the log row says which command and why (key_shaped), never what the text was
  if (keyBody) {
    void guard.refusedCall({ actor: "chat_ai", action: actionOf(spec, key, cmd, false), subject: cardNo ? `card:${cardNo}` : null, why: "key_shaped" });
    return keyBody;
  }
  // stopped: nothing is read or written, not even the task a lookup by job number would make (doctor and stop still answer)
  if (spec.kind !== "meta") {
    const c0 = guard.check("chat", cardNo);
    if (c0.stopped) {
      // turned away before any run: still one log row (a kind of call once a minute)
      void guard.refusedCall({ actor: "chat_ai", action: actionOf(spec, key, cmd, new URL(req.url).searchParams.get("reveal") === "1"), subject: cardNo ? `card:${cardNo}` : (await subjectOf(cmd, u.id, null, null, body)), why: c0.code === "card_stopped" ? "card_stopped" : "stopped" });
      return NextResponse.json(bodyForLevel(c0.level), { status: 422 });
    }
  }
  // the task of a job number is looked up (and made, when there is none) inside the command, after the guard has begun and can log it
  const taskNo = id;
  const taskOf = async () => taskNo ?? (cardNo ? await taskIdForCard(u.id, cardNo) : null);
  const reveal = (key === "GET profile" || key === "GET answers +") && new URL(req.url).searchParams.get("reveal") === "1";
  const c = { userId: u.id, subject: await subjectOf(cmd, u.id, taskNo, cardNo, body), cmd, body, reveal, client: req.headers.get("x-oj-client") };
  let out: Out | null = null;
  try {
    switch (key) {
      case "GET doctor": out = await runCommand(key, c, async () => { const d = await doctor(u.id); return { ...d, body: { ...d.body, ai: await guard.status() } }; }); break;
      case "POST stop": out = await runCommand(key, c, async () => { const sc = parseScope(body) ?? { kind: null, card: null }; const st = await guard.stop("chat_ai", { markerAlready: true, ...sc }); return { status: 200, body: { ok: true, stopped: true, epoch: st.epoch } }; }); break;
      case "POST refused": out = await runCommand(key, c, async () => {
        // `node oj.mjs` turned a command away by itself (the stop marker is a file it reads) and says which, so that the log has the row too.
        // Only a known command counts, at most one row a minute for each kind of command, and only its name and its job number go in.
        const b = (body ?? {}) as { method?: unknown; route?: unknown; level?: unknown };
        const parts = typeof b.route === "string" && /^[a-z]+(?:\/[a-z0-9]{1,12}){0,2}$/.test(b.route) ? b.route.split("/") : null;
        const rid = parts?.[0] === "task" && /^\d{1,12}$/.test(parts[1] ?? "") ? Number(parts[1]) : null;
        const rcard = parts?.[0] === "task" && parts[1] === "card" && /^\d{1,12}$/.test(parts[2] ?? "") ? Number(parts[2]) : null;
        const rspec = parts ? COMMANDS[`${b.method === "POST" ? "POST" : "GET"} ${parts[0]}${parts.length > (rid ? 2 : rcard ? 3 : 1) ? " +" : ""}`] : undefined;
        if (!parts || !rspec || rspec.kind === "meta") return { status: 200, body: { ok: true, logged: false } };
        // the app looks at the stop itself: a call that says "I was stopped" when nothing stops it is not written down, and the reason is the app's own
        // (what was sent as `level` is not trusted)
        const rsubject = await subjectOf(parts, u.id, rid, rcard);
        const st = guard.check("chat", cardOfSubject(rsubject));
        if (!st.stopped) return { status: 200, body: { ok: true, logged: false } };
        const logged = await guard.refusedCall({ actor: "chat_ai", action: actionOf(rspec, `${b.method === "POST" ? "POST" : "GET"} ${parts[0]}${parts.length > (rid ? 2 : rcard ? 3 : 1) ? " +" : ""}`, parts, false), subject: rsubject, why: st.code === "card_stopped" ? "card_stopped" : "stopped" });
        return { status: 200, body: { ok: true, logged } };
      }); break;
      case "GET profile": out = await runCommand(key, c, () => profileGet(u.id, reveal)); break;
      case "GET facts": out = await runCommand(key, c, () => factsGet(u.id)); break;
      case "GET interview": out = await runCommand(key, c, () => interviewNext(u.id)); break;
      // the user has nothing more to say about one experience (or section): it is closed, no fact is added; logged, and it can be taken back
      case "POST interview +": if (cmd.length === 2 && cmd[1] === "skip") out = await runCommand(key, c, () => interviewSkip(u.id, body!)); break;
      case "GET tasks": out = await runCommand(key, c, () => tasksList(u.id)); break;
      case "GET applied +": if (cmd.length === 2 && cmd[1] === "list") out = await runCommand(key, c, () => appliedList(u.id)); break;
      case "GET task": if (id || cardNo) out = await runCommand(key, c, async () => { const t = await taskOf(); return t ? taskGet(u.id, t) : noTask(cardNo); }); break;
      case "POST facts": out = await runCommand(key, c, () => factsAdd(u.id, body!)); break;
      // the user's facts put right or taken away, on what they said (the same change as on the page); the writing lists (lib/writing.ts)
      case "POST facts +": if (cmd.length === 2 && (cmd[1] === "edit" || cmd[1] === "remove")) out = await runCommand(key, c, () => (cmd[1] === "edit" ? factsEdit : factsRemove)(u.id, body!)); break;
      case "GET prefs +": if (cmd.length === 2 && cmd[1] === "list") out = await runCommand(key, c, () => prefsList(u.id)); break;
      case "POST prefs +": if (cmd.length === 2 && ["add", "edit", "remove", "reset"].includes(cmd[1])) out = await runCommand(key, c, () => prefsWrite(u.id, cmd[1], body!)); break;
      // the user's saved answers to the common form questions (lib/answers.ts): reading is private, each change keeps the user's words and can be taken back
      case "GET answers +": if (cmd.length === 2 && cmd[1] === "list") out = await runCommand(key, c, () => answersList(u.id, reveal)); break;
      case "POST answers +": if (cmd.length === 2 && (cmd[1] === "set" || cmd[1] === "remove")) out = await runCommand(key, c, () => answersWrite(u.id, cmd[1], body!)); break;
      case "POST task": if (id || cardNo) out = await runCommand(key, c, async () => { const t = await taskOf(); return t ? taskSubmit(u.id, t, body!) : noTask(cardNo); }); break;
      // hands-off applying: pick the day's jobs, mark them wanted, take a mark back (each is logged; the two writes can be taken back)
      case "GET jobs +": if (cmd.length === 3 && cmd[1] === "pick" && /^\d{1,2}$/.test(cmd[2])) out = await runCommand(key, c, () => jobsPick(u.id, Number(cmd[2]))); break;
      case "POST want": out = await runCommand(key, c, () => jobsWant(u.id, body!)); break;
      case "POST unwant": out = await runCommand(key, c, () => jobsUnwant(u.id, body!)); break;
      case "POST jobs +": {
        if (cmd.length !== 2) break;
        if (cmd[1] === "add") { out = await runCommand(key, c, () => jobsAdd(u.id, body!)); break; }
        if (cmd[1] !== "import") break;
        out = await runCommand(key, c, () => jobsImport(body!));
        break;
      }
      case "POST track +": if (cmd.length === 2 && cmd[1] === "submit") out = await runCommand(key, c, async () => {
        // a job whose AI was stopped on its own: its entries are turned away, the others go through
        const all = Array.isArray(body!.items) ? (body!.items as unknown[]) : [];
        const held = all.filter((it) => it && typeof it === "object" && guard.check("chat", Number((it as { card?: unknown }).card) || null).stopped);
        if (!held.length) return trackSubmit(u.id, body!);
        const cards = [...new Set(held.map((it) => Number((it as { card?: unknown }).card)))];
        const rest = all.filter((it) => !held.includes(it));
        if (!rest.length) return { status: 422, body: { ...cardStoppedBody, cards } };
        const r = await trackSubmit(u.id, { ...body!, items: rest });
        return { ...r, body: { ...r.body, refused: cards.map((card) => ({ card, code: "card_stopped" })) } };
      }); break;
      case "POST profile": {
        // how far the AI may go (apply_auth, and the older apply_style) is the user's alone: refuse the whole request, write nothing
        if ("apply_auth" in body! || "apply_style" in body!)
          return NextResponse.json({ ok: false, code: "user_only", see: "/settings#apply-auth", url: `${localOrigin(req)}/settings#apply-auth`, nothing_saved: true,
            message: "Only the user can change how far apps and AIs may go when applying. Nothing was saved (the rest of this request too). Ask the user to open the settings page (the link in `open`) and choose it there, then send the other fields again without apply_auth or apply_style.",
            zh: "这一项只能用户自己在网页「设置」里改。这次提交的内容一项也没有保存；请用户打开 open 里的链接自己选，你再把其他字段去掉这一项后重新提交。" }, { status: 422 });
        // f1_work (is an F-1 student's CPT or OPT approved) may be written here from what the user said in the conversation: saveProfile checks the value
        // (approved / not_yet / unsure / null) and that the status is F-1; the write is logged like every other profile set
        // the answers to the form's self-identification questions are the user's alone too: refuse with the reason, write nothing
        if ("voluntary_answers" in body!)
          return NextResponse.json({ ok: false, code: "user_only", see: "/settings#form-answers", url: `${localOrigin(req)}/settings#form-answers`, nothing_saved: true,
            message: "Only the user can set the answers to the application forms' self-identification questions, and you cannot read them. Nothing was saved (the rest of this request too). Ask the user to open the settings page (the link in `open`) and answer there, then send the other fields again without this one.",
            zh: "这些题（性别、种族、退伍、残障等）的答案只能用户自己在网页「设置」里设。这次提交的内容一项也没有保存；请用户打开 open 里的链接自己填，你再把其他字段去掉这一项后重新提交。" }, { status: 422 });
        out = await runCommand(key, c, async () => {
          const r = await saveProfile(u.id, body!, { fromAgent: true });
          const b = (await r.json()) as Record<string, unknown>;
          // f1_work's value would tell the F-1 status (DEC-016): the page's own save gives it back, the user's AI never gets it from here (only `profile get --reveal`)
          return r.ok ? { status: 200, body: { ...Object.fromEntries(Object.entries(b).filter(([k]) => k !== "f1_work")), ok: true } } : { status: 422, body: { ok: false,
            // the AI action log keeps this code: it must not name the CPT/OPT answer (a refusal of it would say what the status is), so that one is a plain "bad_value"
            code: b.error === "bad_f1_work" ? "bad_value" : b.error,
            message: b.error === "bad_f1_work" ? "Nothing was saved. That value cannot be saved: send what the user said as approved, not_yet or unsure (or null to clear it), and only while their status is F-1."
              : b.error === "bad_visa_status" ? `Nothing was saved. visa_status is not one the app knows. Use one of: ${(b.valid as string[]).join(", ")} (F-1 is f1_student), or null to clear it.`
              : b.error === "phone_invalid" ? "Nothing was saved. The phone does not fit its country: +1 and 10 digits (neither the area code nor the next three digits start with 0 or 1), +86 and 11 digits starting with 1, or + and the country code with 8 to 15 digits in all. Ask the user for the number; never fill in digits yourself."
              : "Nothing was saved.",
            ...(b.error === "bad_visa_status" ? { valid: b.valid } : {}),
            ...(b.error === "bad_values" ? { field: b.field, not_known: b.not_known, valid: b.valid, nothing_saved: true,
              reason: b.reason ?? "all_unknown",
              message: b.reason === "not_a_list" ? `Nothing was saved. ${String(b.field)} must be a list (JSON array) of values from \`valid\`, not a single value; what is already there was left as it is.`
                : b.reason === "empty_list" ? `Nothing was saved. An empty list would erase the user's answer for ${String(b.field)}. If the user really asked to clear it, send "clear": true together with the empty list; otherwise leave the field out.`
                : `Nothing was saved. None of the values given for ${String(b.field)} is one the app knows, so what is already there was left as it is. Use values from the list in \`valid\` (an empty list needs "clear": true).` } : {}) } };
        });
        break;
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
