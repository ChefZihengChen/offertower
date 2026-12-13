#!/usr/bin/env python3
"""Refresh the job library on this computer: read the company job boards, keep the jobs that can matter to an
international student or new graduate in the US, read each JD, judge sponsorship, and write the files the web app
imports.

  python3 pipeline/run.py --limit 100     try it on the first 100 boards (a minute or two)
  python3 pipeline/run.py                 every board in pipeline/boards.json (the first run takes a while)
  python3 pipeline/run.py --ai --estimate how many jobs an AI parse would read and what it would cost; sends nothing
  python3 pipeline/run.py --ai            the same run, plus the AI parse after you confirm the cost (your own key)

Then load the result into the app (the app must be running):
  node oj.mjs jobs import pipeline/out/jobs.v1.jsonl.gz

Steps
  1. boards    read every board (boards.py): one request each, cached, a stopped run carries on, unchanged boards
               answer 304 the next day
  2. select    a US place (or remote), not senior by title, not a job that needs no degree (H-1B needs one)
  3. group     the same job posted in many places (same company, same title) is one row
  4. parse     rules by default (rough.py, free); with --ai, Claude reads the jobs not parsed yet (ai_parse.py)
  5. sponsor   the H-1B record of the employer (sponsor.py, pipeline/ref) and what the JD says
  6. write     pipeline/out/jobs.v1.jsonl.gz and employers.v1.jsonl.gz, checked against shared/schema

The output file is also the memory between runs: a job keeps its job_key and first_seen; a job that left a board that
was read today is marked closed (kept 14 days, so cards that point at it still work); jobs on boards not read today
(--limit, a board that failed) are carried over as they were.

Exit codes: 0 done, 1 error or no board could be read (no internet), 2 nothing written (an estimate, or the AI parse was not confirmed... see the message).
"""
import argparse
import collections
import datetime
import json
import re
import sys
import time

import ai_parse
import boards as boards_mod
import build
import common
import sponsor

KEEP_CLOSED_DAYS = 14
AI_MAX = 1000          # jobs an --ai run parses at most, newest first; the rest wait for the next run


def schema():
    s = json.load(open(common.ROOT / "shared" / "schema" / "jobs.v1.json", encoding="utf-8"))
    e = json.load(open(common.ROOT / "shared" / "schema" / "enums.v1.json", encoding="utf-8"))
    return s, {k: set(v) for k, v in e.items() if isinstance(v, list)}


PY_TYPES = {"string": str, "number": (int, float), "array": list, "boolean": bool, "object": dict, "null": type(None)}


def problems(row, s, enums):
    """What is wrong with one row against jobs.v1.json and enums.v1.json ([] when nothing)."""
    out = [f"{f} missing" for f in s["required"] if row.get(f) in (None, "")]
    for k, v in row.items():
        p = s["properties"].get(k)
        if p is None:
            out.append(f"{k} is not in the format")
            continue
        types = p.get("type")
        types = types if isinstance(types, list) else [types]
        if not any(isinstance(v, PY_TYPES[t]) and not (t == "number" and isinstance(v, bool)) for t in types if t in PY_TYPES):
            out.append(f"{k} has the wrong type")
        elif isinstance(v, str) and k in enums and v not in enums[k]:
            out.append(f"{k} = {v!r} is not an allowed value")
    return out


def shown(path):
    """A path as the user would type it: relative to the repository when it is inside it."""
    try:
        return str(path.relative_to(common.ROOT))
    except ValueError:
        return str(path)


def to_v1(row, props):
    return {k: v for k, v in row.items() if k in props}


def postings_of(board_list, entries):
    """Every cached posting of the boards read. -> [{job_key, board_id, company, title, location, url, posted, ats,
    text, meta, group_key}]"""
    out = []
    for b in board_list:
        bid = boards_mod.board_id(b)
        for pid, j in sorted(((entries.get(bid) or {}).get("jobs") or {}).items()):
            out.append({"job_key": f"{bid}:{pid}", "board_id": bid, "company": b["name"], "title": j["title"],
                        "location": j.get("location") or "", "url": j.get("url") or "", "posted": j.get("posted"),
                        "ats": b["ats"], "text": j.get("text") or "", "meta": j.get("meta") or {},
                        "group_key": common.group_key(b["name"], j["title"])})
    return out


def group(postings, prev):
    """Same company + same title = one job. The first posting's text is the job's text. A job already in the last
    output keeps that job_key (cards point at it). -> [{group_key, job_keys, company, title, location, url, ats, text,
    hash, meta, posted}]"""
    groups = {}
    for p in postings:
        g = groups.get(p["group_key"])
        if g:
            g["job_keys"].append(p["job_key"])
            if p["location"] and p["location"] not in g["locations"]:
                g["locations"].append(p["location"])
            if p.get("posted") and (not g["posted"] or p["posted"] < g["posted"]):
                g["posted"] = p["posted"]
            continue
        text = p["text"][:20000]
        groups[p["group_key"]] = {"group_key": p["group_key"], "job_keys": [p["job_key"]], "company": p["company"],
                                  "title": p["title"], "locations": [p["location"]] if p["location"] else [],
                                  "url": p["url"], "ats": p["ats"], "text": text, "hash": common.sha(text),
                                  "meta": p["meta"], "posted": p.get("posted")}
    for g in groups.values():
        g["location"] = "; ".join(g.pop("locations"))
        old = (prev.get(g["group_key"]) or {}).get("job_key")
        if old:
            g["job_keys"] = [old] + [k for k in g["job_keys"] if k != old]
    return merge_duplicates(list(groups.values()), prev)


LEGAL = re.compile(r"\b(?:inc|incorporated|llc|l l c|ltd|limited|corp|corporation|co|company|plc|gmbh|lp|llp|holdings|the)\b")


def same_company(name):
    """"Acme, Inc.", "ACME Inc" and "Acme" are one company: lower case, no punctuation, no legal suffix."""
    n = re.sub(r"[^a-z0-9 ]+", " ", (name or "").lower().replace("&", " and "))
    return re.sub(r"\s+", " ", LEGAL.sub(" ", n)).strip()


def place_sig(loc):
    """What two board locations are compared by: the US states they name, else "remote", else the text itself."""
    states = set(common.states_in(loc))
    if states:
        return states
    low = re.sub(r"[^a-z0-9]+", " ", (loc or "").lower()).strip()
    return {"remote"} if re.search(r"\bremote\b", low) else ({low} if low else set())


def merge_duplicates(groups, prev):
    """The same job posted on two systems, or by two boards of one company whose names differ only in form ("Acme"
    on Greenhouse, "Acme, Inc." on Workday): same company, same title and a place in common is one job. The group
    the last output already had is kept (its job_key is what cards point at), else the first; the other's postings
    join it. Groups with the same group_key are already one (group())."""
    keep, by = [], {}
    for g in groups:
        k = (same_company(g["company"]), common.norm_title(g["title"]))
        sig = place_sig(g["location"])
        twin = next((h for h in by.get(k, []) if (h["_sig"] & sig) or (not h["_sig"] and not sig)), None)
        if not twin:
            g["_sig"] = sig
            by.setdefault(k, []).append(g)
            keep.append(g)
            continue
        first, second = (g, twin) if g["group_key"] in prev and twin["group_key"] not in prev else (twin, g)
        if first is g:     # the newcomer is the one the last output had: it takes the other's place
            keep[keep.index(twin)] = g
            by[k][by[k].index(twin)] = g
            g["_sig"] = twin["_sig"] | sig
        else:
            twin["_sig"] |= sig
        first["job_keys"] += [j for j in second["job_keys"] if j not in first["job_keys"]]
        places = [x for x in (first["location"].split("; ") + second["location"].split("; ")) if x]
        first["location"] = "; ".join(dict.fromkeys(places))
        if second.get("posted") and (not first.get("posted") or second["posted"] < first["posted"]):
            first["posted"] = second["posted"]
    for g in keep:
        g.pop("_sig", None)
    return keep


def ask(question):
    if not sys.stdin.isatty():
        return False
    try:
        return input(question).strip().lower() in ("y", "yes", "是", "好")
    except EOFError:
        return False


def main(argv=None):
    ap = argparse.ArgumentParser(description="Refresh the job library on this computer (see the top of this file).")
    ap.add_argument("--limit", type=int, default=0, help="read only the first N boards of pipeline/boards.json")
    ap.add_argument("--boards", default="", help="comma-separated boards to read, as ats:slug (greenhouse:acme,lever:foo)")
    ap.add_argument("--ai", action="store_true", help="also parse the JDs with Claude on your own key, after you confirm the cost")
    ap.add_argument("--estimate", action="store_true", help="with --ai: print how many jobs and the cost, then stop; sends and writes nothing")
    ap.add_argument("--yes", action="store_true", help="with --ai: do not ask before spending (for a run you scheduled yourself)")
    ap.add_argument("--ai-max", type=int, default=AI_MAX, help=f"with --ai: parse at most this many jobs this run (default {AI_MAX})")
    ap.add_argument("--fresh-hours", type=float, default=20, help="boards read less than this many hours ago are not read again (default 20)")
    ap.add_argument("--workers", type=int, default=12)
    a = ap.parse_args(argv)
    if a.estimate and not a.ai:
        a.ai = True

    common.ensure_dirs()
    t0 = time.time()
    today = datetime.date.today().isoformat()
    s, enums = schema()
    props = set(s["properties"])

    all_boards = json.load(open(common.PIPE / "boards.json", encoding="utf-8"))
    board_list = all_boards
    if a.boards:
        want = {x.strip() for x in a.boards.split(",") if x.strip()}
        board_list = [b for b in all_boards if boards_mod.board_id(b) in want]
        unknown = want - {boards_mod.board_id(b) for b in board_list}
        board_list += [{"name": x.split(":", 1)[1], "ats": x.split(":", 1)[0], "slug": x.split(":", 1)[1]} for x in sorted(unknown) if ":" in x]
    if a.limit:
        board_list = board_list[:a.limit]
    if not board_list:
        print("no boards to read (check --boards)")
        return 1

    jobs_file, emps_file = common.OUT / "jobs.v1.jsonl.gz", common.OUT / "employers.v1.jsonl.gz"
    prev = {r["group_key"]: r for r in common.read_jsonl_gz(jobs_file)}

    # 1. boards
    print(f"reading {len(board_list)} job boards (cached in {common.WORK / 'boards'}; a stopped run carries on) ...", flush=True)
    entries, how = boards_mod.read_all(board_list, workers=a.workers, fresh_hours=a.fresh_hours)
    hc = collections.Counter(how.values())
    read_ok = {b for b, h in how.items() if h in ("read", "unchanged", "fresh")}
    if not read_ok:
        # every board failed: almost always no internet here (offline, a proxy or VPN, or an AI tool's sandbox that
        # blocks the network), not 6,000 companies down at once. Say so instead of "done: 0 jobs", and write nothing.
        print(f"\nboards read 0/{len(board_list)}: no job board answered. This computer could not reach the job boards "
              "(offline, a proxy or VPN, or your AI tool's sandbox blocks the network). Nothing was written; "
              "fix the connection and run this again.")
        print("\n没有读到任何招聘页：这台电脑连不上招聘网站（没联网、代理或 VPN，或者你的 AI 工具的沙箱不让联网）。"
              "这次什么都没写，不用导入。联网后再运行一次；在 Codex 里请允许这条命令联网，或者自己在终端里运行。")
        return 1

    # 2-3. select and group
    jobs = group(postings_of(board_list, entries), prev)

    # 4. parse: the parses already made (by an earlier --ai run) are used for free
    done = ai_parse.load_parsed()
    parsed = {}
    for j in jobs:
        d = done.get(j["group_key"])
        if d and d["hash"] == j["hash"] and d["version"] == ai_parse.PARSE_VERSION:
            parsed[j["group_key"]] = dict(d["parsed"], _version=d["version"])
    ai = None
    if a.ai:
        first_seen = {g: (prev.get(g) or {}).get("first_seen") or today for g in (j["group_key"] for j in jobs)}
        left = sorted((j for j in jobs if j["group_key"] not in parsed), key=lambda j: (first_seen[j["group_key"]], j["group_key"]), reverse=True)
        pick, later = left[:a.ai_max], len(left) - min(len(left), a.ai_max)
        est = ai_parse.estimate(pick)
        usd = lambda x: "under $0.01" if x < 0.01 else f"${x:.2f}"
        price = f"about {usd(est['dollars'])} (at most {usd(est['dollars_at_most'])})" if est["priced"] else "unknown (no price for this model)"
        print(f"AI parse: {len(pick)} jobs not parsed yet with {est['model']}" + (f" ({later} more wait for the next run, --ai-max)" if later else "")
              + f"; cost {price}. Prices are list prices and may have changed.")
        print(f"AI 拆解：{len(pick)} 个岗位，预估约 {usd(est['dollars'])}（最多 {usd(est['dollars_at_most'])}），用你自己的 Key 付费。")
        if a.estimate:
            print("estimate only: nothing sent to the AI, the job list was not written. 只做了预估，没有调用 AI，岗位文件没有改。")
            return 2
        key = common.env_value("ANTHROPIC_API_KEY")
        if pick and not key:
            print("no ANTHROPIC_API_KEY (in .env.local or the environment): the AI parse is skipped, the rules read every JD.")
        elif pick and not (a.yes or ask("Spend this on your key? [y/N] 确认花这笔钱吗？ ")):
            print("AI parse not confirmed: skipped. The rules read every JD; nothing was spent. 没有确认，跳过 AI 拆解，没有花钱。")
        elif pick:
            ai = ai_parse.run(pick, key)
            print(f"AI parse: {ai['parsed']} parsed, {ai['failed']} failed, ${ai['usd']}")
            done = ai_parse.load_parsed()
            for j in pick:
                d = done.get(j["group_key"])
                if d and d["hash"] == j["hash"] and d["version"] == ai_parse.PARSE_VERSION:
                    parsed[j["group_key"]] = dict(d["parsed"], _version=d["version"])

    # 5. sponsorship
    d = sponsor.load_employers()
    emps, aliases, meta = d["employers"], d["aliases"], d["meta"]
    cands = [{"group_key": j["group_key"], "first_seen": (prev.get(j["group_key"]) or {}).get("first_seen") or today,
              "posted": j.get("posted")} for j in jobs]
    rows, used = build.rows_for(cands, jobs, parsed, emps, aliases, meta)
    kept = [r for r in rows if build.keep(r)]
    dropped = len(rows) - len(kept)

    # 6. carry over, close, check, write
    out, bad, new, closed, carried = {}, collections.Counter(), 0, 0, 0
    for r in kept:
        v = to_v1(r, props)
        if v["group_key"] not in prev:
            new += 1
        out[v["group_key"]] = v
    for g, r in prev.items():
        if g in out:
            continue
        board = ":".join(r["job_key"].split(":")[:2])
        if r.get("status") == "closed":
            if r.get("closed_on") and (datetime.date.fromisoformat(today) - datetime.date.fromisoformat(r["closed_on"])).days > KEEP_CLOSED_DAYS:
                continue
            out[g] = r
        elif board in read_ok:
            out[g] = dict(r, status="closed", closed_on=today)
            closed += 1
        else:
            out[g] = r
            carried += 1
    final = []
    for r in out.values():
        p = problems(r, s, enums)
        if p:
            bad[p[0]] += 1
            continue
        final.append(r)
    final.sort(key=lambda r: (r["status"] == "open", r["first_seen"], r["job_key"]), reverse=True)

    # employers: every one a row points at, with the board names matched to it (the app matches pasted jobs by them)
    names = collections.defaultdict(set)
    for r in final:
        if r.get("employer_id"):
            names[r["employer_id"]].add(r["company"])
    used = {e for e in names if e in emps}
    emp_rows = build.employer_rows(emps, used)
    for e in emp_rows:
        e["aliases"] = sorted(names[e["employer_id"]])

    common.write_jsonl_gz(jobs_file, final)
    common.write_jsonl_gz(emps_file, emp_rows)

    n_open = sum(r["status"] == "open" for r in final)
    by_source = collections.Counter(r.get("parse_source") for r in final if r["status"] == "open")
    summary = {"at": time.strftime("%Y-%m-%d %H:%M"), "boards": len(board_list), "boards_how": dict(hc),
               "open": n_open, "new": new, "closed_today": closed, "carried_over": carried, "dropped_not_for_us": dropped,
               "invalid_rows": dict(bad), "parse_source": dict(by_source), "ai": ai,
               "usd": (ai or {}).get("usd", 0), "seconds": round(time.time() - t0)}
    json.dump(summary, open(common.WORK / "last_run.json", "w"), indent=1, ensure_ascii=False)

    failed = hc.get("failed", 0) + hc.get("failed_cached", 0)
    print(f"\nboards read {len(board_list) - failed}/{len(board_list)}" + (f" ({failed} failed; their jobs were kept as they were)" if failed else ""))
    print(f"jobs open {n_open}: {new} new, {closed} closed today, {carried} carried over from boards not read today")
    print(f"read by: rules {by_source.get('rules', 0)}, AI {by_source.get('claude', 0)}; spent ${summary['usd']}")
    if bad:
        print(f"rows left out because they do not fit the format: {dict(bad)}")
    print(f"wrote {shown(jobs_file)} and {shown(emps_file)} ({time.time() - t0:.0f}s)")
    print(f"\n完成：{n_open} 个在招岗位（新增 {new}，今天关闭 {closed}），花费 {summary['usd']} 美元。")
    print(f"Next / 下一步: node oj.mjs jobs import {shown(jobs_file)}   (the web app must be running / 网页要开着)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
