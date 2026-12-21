#!/usr/bin/env python3
"""Refresh the job library on this computer: read the company job boards, keep the jobs that can matter to an
international student or new graduate in the US, read each JD, judge sponsorship, and write the files the web app
imports.

  python3 pipeline/run.py --limit 100     try it on the first 100 boards (a minute or two)
  python3 pipeline/run.py                 every board in pipeline/boards.json (the first run takes a while)

Then load the result into the app (the app must be running):
  node oj.mjs jobs import pipeline/out/jobs.v1.jsonl.gz

Steps
  1. boards    read every board (boards.py): one request each, cached, a stopped run carries on, unchanged boards
               answer 304 the next day
  2. select    a US place (or remote), not senior by title, not a job that needs no degree (H-1B needs one)
  3. group     the same job posted in many places (same company, same title) is one row
  4. parse     rules (rough.py): function, level, years, degree, skills, salary, read from the JD text
  5. sponsor   the H-1B record of the employer (sponsor.py, pipeline/ref) and what the JD says
  6. write     pipeline/out/jobs.v1.jsonl.gz and employers.v1.jsonl.gz, checked against shared/schema

The output file is also the memory between runs: a job keeps its job_key and first_seen; a job that left a board that
was read today is marked closed (kept 14 days, so cards that point at it still work); jobs on boards not read today
(--limit, a board that failed) are carried over as they were.

Reading (step 1) and building (steps 2-6) are two halves that do not need each other: the boards' answers are kept in
pipeline/.work/boards, and building uses what is there. The web app runs them apart, so that jobs already on this
computer go into the library at once instead of waiting for the slowest board:
  python3 pipeline/run.py --read-only     step 1 alone: only the cache is written
  python3 pipeline/run.py --build-only    steps 2-6 from the cache, no internet. Only a board read in the last
                                          --fresh-hours can close a job; an older one keeps its jobs as they were
No board is waited for longer than its time limit (boards.py), and the whole read stops after --max-minutes; a board
that was not read by then is "late": its jobs stay, and it is read again the next time.

Exit codes (the web app shows a message for each):
  0  done
  1  not one job board could be read (no internet), nothing written
  2  bad arguments, or there are no boards to read
  3  another refresh is already running (lock files pipeline/.work/read.lock for step 1, run.lock for steps 2-6),
     nothing written; do not retry now
A lock older than 3 hours, or one whose process is gone, is taken over.
"""
import argparse
import collections
import datetime
import json
import os
import re
import sys
import time

import boards as boards_mod
import build
import common
import extra as extra_mod
import sponsor

PREV_KEYS = ("job_key", "first_seen", "source", "status", "closed_on")     # what is held of every row of the last output
KEEP_CLOSED_DAYS = 14
LOCK_STALE_SECONDS = 3 * 3600
LOCK_YOUNG_SECONDS = 30      # an empty or unreadable lock file this young is a lock being written, not a stale one
EXIT_OK, EXIT_NO_INTERNET, EXIT_BAD_ARGS, EXIT_BUSY = 0, 1, 2, 3


def tell(part, done=None, total=None, **more):
    """One line the web app reads to draw its progress bar: @@oj-progress {"part": ..., "done": ..., "total": ...}.
    Printed only when OJ_PROGRESS=1 (the app sets it), so a run by hand prints what it always did."""
    if os.environ.get("OJ_PROGRESS") != "1":
        return
    msg = {"part": part}
    if done is not None:
        msg.update(done=done, total=total)
    msg.update(more)
    print("@@oj-progress " + json.dumps(msg, ensure_ascii=True), flush=True)


def pid_alive(pid):
    """Is this process still running? Unknown counts as running (the 3-hour limit then frees the lock)."""
    if pid <= 0:
        return False
    if os.name == "nt":
        try:
            import ctypes
            k = ctypes.windll.kernel32
            h = k.OpenProcess(0x1000, False, pid)    # PROCESS_QUERY_LIMITED_INFORMATION
            if not h:
                return False
            code = ctypes.c_ulong()
            ok = k.GetExitCodeProcess(h, ctypes.byref(code))
            k.CloseHandle(h)
            return (not ok) or code.value == 259     # STILL_ACTIVE
        except Exception:
            return True
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except OSError:
        return True
    return True


def take_lock(path):
    """Create the lock file. True when this run holds it, False when another live refresh does."""
    for _ in range(2):
        try:
            fd = os.open(str(path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            try:
                info = json.load(open(path, encoding="utf-8"))
                pid, started = int(info.get("pid", 0)), float(info.get("started", 0))
            except Exception:
                pid, started = 0, 0
                try:       # empty or half-written: its owner may be writing it right now
                    if time.time() - os.path.getmtime(path) < LOCK_YOUNG_SECONDS:
                        return False
                except OSError:
                    pass
            if started and time.time() - started < LOCK_STALE_SECONDS and pid_alive(pid):
                return False
            try:
                os.remove(path)    # stale: its process is gone or it is over 3 hours old
            except FileNotFoundError:
                pass
            continue
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump({"pid": os.getpid(), "started": time.time(),
                       "started_at": time.strftime("%Y-%m-%d %H:%M:%S")}, f)
        return True
    return False


def release_lock(path):
    """Delete the lock only when it is ours (its pid is this process)."""
    try:
        info = json.load(open(path, encoding="utf-8"))
        if int(info.get("pid", 0)) != os.getpid():
            return
    except FileNotFoundError:
        return
    except Exception:
        pass       # unreadable: it can only be ours if we just wrote it half way; remove
    try:
        os.remove(path)
    except OSError:
        pass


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


def take_over(g, p):
    """A posting read from the job's own board replaces what the outside data said about the group: company, title,
    address, text and date are the board's. The job keys the group already had stay, in front."""
    text = p["text"][:20000]
    keys = g["job_keys"] + [p["job_key"]]
    g.update(job_keys=list(dict.fromkeys(keys)), company=p["company"], title=p["title"], url=p["url"], ats=p["ats"],
             text=text, hash=common.sha(text), meta=p["meta"], posted=p.get("posted"), locations=[p["location"]] if p["location"] else [],
             source=None, source_date=None)
    return g


def group(postings, prev):
    """Same company + same title = one job. The first posting's text is the job's text. A job already in the last
    output keeps that job_key (cards point at it). -> [{group_key, job_keys, company, title, location, url, ats, text,
    hash, meta, posted}]"""
    groups = {}
    for p in postings:
        g = groups.get(p["group_key"])
        if g and g.get("source") and not p.get("source"):
            groups[p["group_key"]] = g = take_over(g, p)       # the job's own board wins over the outside data
            continue
        if g and p.get("source") and not g.get("source"):
            g["job_keys"].append(p["job_key"])                 # outside data adds nothing but a key to a job we read
            continue
        if g:
            g["job_keys"].append(p["job_key"])
            if p["location"] and p["location"] not in g["locations"]:
                g["locations"].append(p["location"])
            if p.get("posted") and (not g["posted"] or p["posted"] > g["posted"]):    # the latest posting date: a repost is fresh
                g["posted"] = p["posted"]
            if p.get("source_date") and (not g.get("source_date") or p["source_date"] > g["source_date"]):
                g["source_date"] = p["source_date"]
            continue
        text = p["text"][:20000]
        groups[p["group_key"]] = {"group_key": p["group_key"], "job_keys": [p["job_key"]], "company": p["company"],
                                  "title": p["title"], "locations": [p["location"]] if p["location"] else [],
                                  "url": p["url"], "ats": p["ats"], "text": text, "hash": common.sha(text),
                                  "meta": p["meta"], "posted": p.get("posted"),
                                  "source": p.get("source"), "source_date": p.get("source_date")}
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
        if bool(first.get("source")) != bool(second.get("source")):
            # the same job from the outside data and from its own board: the board's words, the key cards point at
            own = g if not g.get("source") else twin
            keys = first["job_keys"] + [j for j in second["job_keys"] if j not in first["job_keys"]]
            fields = {k2: v for k2, v in own.items() if k2 != "_sig"}
            fields.update(group_key=first["group_key"], job_keys=keys)
            sig_all = twin["_sig"] | sig
            twin.clear()
            twin.update(fields, _sig=sig_all)
            continue
        if first is g:     # the newcomer is the one the last output had: it takes the other's place
            keep[keep.index(twin)] = g
            by[k][by[k].index(twin)] = g
            g["_sig"] = twin["_sig"] | sig
        else:
            twin["_sig"] |= sig
        first["job_keys"] += [j for j in second["job_keys"] if j not in first["job_keys"]]
        places = [x for x in (first["location"].split("; ") + second["location"].split("; ")) if x]
        first["location"] = "; ".join(dict.fromkeys(places))
        if second.get("posted") and (not first.get("posted") or second["posted"] > first["posted"]):    # the latest date
            first["posted"] = second["posted"]
    for g in keep:
        g.pop("_sig", None)
    return keep


BUILD_WAIT_S = 10 * 60       # a run by hand waits this long for a build the web app has under way (they take a few minutes)


def busy():
    print("Another refresh is already running (pipeline/.work/run.lock). Nothing was changed; check again in a few minutes.")
    print("另一次刷新正在进行，这次什么都没做。过几分钟再看，不用重试。")
    return EXIT_BUSY


def main(argv=None):
    ap = make_parser()
    a = ap.parse_args(argv)
    if a.read_only and a.build_only:
        ap.error("--read-only and --build-only are the two halves of one run: give one of them, or neither")
    common.ensure_dirs()
    read_lock, build_lock = common.WORK / "read.lock", common.WORK / "run.lock"
    if a.build_only:
        if not take_lock(build_lock):
            return busy()
        try:
            return refresh(a)
        finally:
            release_lock(build_lock)
    if not take_lock(read_lock):
        return busy()
    try:
        if not a.read_only:          # a build under way now: say so at the start, not after minutes of reading
            if not take_lock(build_lock):
                return busy()
            release_lock(build_lock)
        return refresh(a)
    finally:
        release_lock(read_lock)


def make_parser():
    ap = argparse.ArgumentParser(description="Refresh the job library on this computer (see the top of this file).")
    ap.add_argument("--limit", type=int, default=0, help="read only the first N boards of pipeline/boards.json")
    ap.add_argument("--boards", default="", help="comma-separated boards to read, as ats:slug (greenhouse:acme,lever:foo)")
    ap.add_argument("--fresh-hours", type=float, default=20, help="boards read less than this many hours ago are not read again (default 20)")
    ap.add_argument("--workers", type=int, default=12)
    ap.add_argument("--max-minutes", type=float, default=boards_mod.READ_LIMIT_S / 60, help="stop reading boards after this long; the rest is read the next time (default 20)")
    ap.add_argument("--read-only", action="store_true", help="only read the boards into the cache, build nothing")
    ap.add_argument("--build-only", action="store_true", help="only build the files from what was read before, no internet")
    return ap


def refresh(a):
    t0 = time.time()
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
        print("no boards to read (check --boards) / 没有要读的招聘页（检查 --boards）")
        return EXIT_BAD_ARGS

    if a.build_only:
        entries, how = boards_mod.read_cached(board_list, a.fresh_hours, progress=lambda d, t: tell("boards", d, t))
        return build_files(a, t0, board_list, entries, how)

    # 1. boards
    print(f"reading {len(board_list)} job boards (cached in {common.WORK / 'boards'}; a stopped run carries on) ...", flush=True)
    entries, how = boards_mod.read_all(board_list, workers=a.workers, fresh_hours=a.fresh_hours,
                                       progress=lambda d, t: tell("boards", d, t), limit_s=a.max_minutes * 60,
                                       waiting=lambda left, names: tell("waiting", len(board_list) - left, len(board_list), names=names),
                                       keep=not a.read_only)
    hc = collections.Counter(how.values())
    read_ok = {b for b, h in how.items() if h in ("read", "unchanged", "fresh")}
    if not read_ok and all(boards_mod.board_id(b) in boards_mod.blocked for b in board_list):
        print(f"\nboards read 0/{len(board_list)}: every board refused the automatic read (bot check or rate limit). "
              "Skipped this round; nothing was written. Try again later, or add other boards.")
        print("\n这些招聘页拒绝了自动读取（机器人验证或限流），本轮跳过，什么都没写，不用导入。过一阵再试，或者换别的招聘页。")
        return EXIT_NO_INTERNET
    if not read_ok:
        # every board failed: almost always no internet here (offline, a proxy or VPN, or an AI tool's sandbox that
        # blocks the network), not 6,000 companies down at once. Say so instead of "done: 0 jobs", and write nothing.
        print(f"\nboards read 0/{len(board_list)}: no job board answered. This computer could not reach the job boards "
              "(offline, a proxy or VPN, or your AI tool's sandbox blocks the network). Nothing was written; "
              "fix the connection and run this again.")
        print("\n没有读到任何招聘页：这台电脑连不上招聘网站（没联网、代理或 VPN，或者你的 AI 工具的沙箱不让联网）。"
              "这次什么都没写，不用导入。联网后再运行一次；在 Codex 里请允许这条命令联网，或者自己在终端里运行。")
        return EXIT_NO_INTERNET
    late = hc.get("late", 0)
    if late:
        print(f"{late} job boards did not answer in time: their jobs stay as they are, and they are read again the next time / "
              f"{late} 家招聘页没在时限内回应：它们的岗位原样保留，下次再读", flush=True)
    if a.read_only:
        tell("late", late, len(board_list))
        print(f"read {len(read_ok)}/{len(board_list)} job boards into the cache ({time.time() - t0:.0f}s); nothing was built (--read-only)")
        return EXIT_OK

    lock = common.WORK / "run.lock"
    until = time.time() + BUILD_WAIT_S
    while not take_lock(lock):
        if time.time() > until:
            return busy()
        time.sleep(2)
    try:
        return build_files(a, t0, board_list, entries, how)
    finally:
        release_lock(lock)


def build_files(a, t0, board_list, entries, how):
    """Steps 2-6: the files the web app imports, from the boards' postings, the last output and the outside data."""
    today = datetime.date.today().isoformat()
    s, enums = schema()
    props = set(s["properties"])
    hc = collections.Counter(how.values())
    read_ok = {b for b, h in how.items() if h in ("read", "unchanged", "fresh")}

    jobs_file, emps_file = common.OUT / "jobs.v1.jsonl.gz", common.OUT / "employers.v1.jsonl.gz"
    # The last output is 50 MB packed and over 1 GB as Python objects (every JD). Only what the grouping needs is held
    # (the job's key, first_seen, source, status); the full rows are read again at step 6, one at a time, and only
    # the ones that have to be carried over or closed are kept.
    off = False

    def prev_rows():
        for r in common.iter_jsonl_gz(jobs_file):
            if off and r.get("source") == extra_mod.SOURCE:      # switched off: what came from there does not come back
                continue
            yield r

    def prev_light():
        return {r["group_key"]: {k: r.get(k) for k in PREV_KEYS} for r in prev_rows()}

    prev = prev_light()

    # the optional outside data (extra.py): only its two files are read here, never the internet
    ex = extra_mod.load()
    if ex.state == "off":      # the user switched it off: what came from there does not come back
        off = True
        prev = prev_light()
    if ex.state in ("stale", "broken"):
        print(f"outside job data not used this time ({ex.reason}); the jobs from it are kept as they were / "
              f"公开数据这次没有用上（{ex.reason}），已有的岗位原样保留", flush=True)

    # 2-3. select and group
    own = postings_of(board_list, entries)
    outside = []
    if ex.state == "ok":
        own_keys = {p["group_key"] for p in own}
        # a job the library has from its own board is not taken over by the outside data when that board was not read
        # today: the board's own rules (carry over, close) decide
        outside = [p for p in ex.jobs
                   if p["group_key"] in own_keys or p["group_key"] not in prev or prev[p["group_key"]].get("source")]
    tell("merge")
    jobs = group(own + outside, prev)
    del own, outside, entries      # the postings and the board cache are in `jobs` now; free them before the rows are made
    ex.jobs = []

    # 4. parse: the rules read every JD inside build.rows_for (rough.py)

    # 5. sponsorship
    d = sponsor.load_employers()
    emps, aliases, meta = d["employers"], d["aliases"], d["meta"]
    cands = [{"group_key": j["group_key"], "first_seen": (prev.get(j["group_key"]) or {}).get("first_seen") or today,
              "posted": j.get("posted")} for j in jobs]
    rows, used = build.rows_for(cands, jobs, emps, aliases, meta, progress=lambda d, t: tell("filter", d, t))
    kept = [r for r in rows if build.keep(r)]
    dropped = len(rows) - len(kept)
    del rows, jobs, cands

    # 6. carry over, close, check, write
    out, bad, new, closed, carried = {}, collections.Counter(), 0, 0, 0
    for r in kept:
        v = to_v1(r, props)
        if v["group_key"] not in prev:
            new += 1
        out[v["group_key"]] = v
    for r in prev_rows():          # the last output again, one row at a time: only what is carried or closed is kept
        g = r["group_key"]
        if g in out:
            continue
        board = ":".join(r["job_key"].split(":")[:2])
        if r.get("status") == "closed":
            if r.get("closed_on") and (datetime.date.fromisoformat(today) - datetime.date.fromisoformat(r["closed_on"])).days > KEEP_CLOSED_DAYS:
                continue
            out[g] = r
        elif r.get("source") == extra_mod.SOURCE:
            # outside data: closed only when the data is fresh, has rows for this company, and not this job any more
            if ex.state == "ok" and ex.boards.get(board, 0) > 0:
                out[g] = dict(r, status="closed", closed_on=today)
                closed += 1
            else:
                out[g] = r
                carried += 1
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

    tell("write")
    common.write_jsonl_gz(jobs_file, final)
    common.write_jsonl_gz(emps_file, emp_rows)

    n_open = sum(r["status"] == "open" for r in final)
    by_source = collections.Counter(r.get("parse_source") for r in final if r["status"] == "open")
    summary = {"at": time.strftime("%Y-%m-%d %H:%M"), "boards": len(board_list), "boards_how": dict(hc),
               "open": n_open, "new": new, "closed_today": closed, "carried_over": carried, "dropped_not_for_us": dropped,
               "invalid_rows": dict(bad), "extra": ex.summary(), "parse_source": dict(by_source),
               "seconds": round(time.time() - t0)}
    json.dump(summary, open(common.WORK / "last_run.json", "w"), indent=1, ensure_ascii=False)

    failed = hc.get("failed", 0) + hc.get("failed_cached", 0)
    if a.build_only:
        print(f"\nbuilt from what was read before: {len(read_ok)}/{len(board_list)} boards read in the last {a.fresh_hours:g} hours; the jobs of the others were kept as they were")
    else:
        failed += hc.get("late", 0)
        print(f"\nboards read {len(board_list) - failed}/{len(board_list)}" + (f" ({failed} failed or late; their jobs were kept as they were)" if failed else ""))
    if boards_mod.stats.get("challenged"):
        print(f"{boards_mod.stats['challenged']} boards answered with a Cloudflare bot check and were skipped this round / {boards_mod.stats['challenged']} 家遇到 Cloudflare 机器人验证，本轮跳过")
    if boards_mod.stats["429"]:
        print(f"rate limited (HTTP 429) {boards_mod.stats['429']} times; {boards_mod.stats['gave_up']} boards given up for this round / 被限流 {boards_mod.stats['429']} 次，{boards_mod.stats['gave_up']} 家本轮放弃")
    print(f"jobs open {n_open}: {new} new, {closed} closed today, {carried} carried over from boards not read today")
    if ex.state == "ok":
        n_ex = sum(1 for r in final if r["status"] == "open" and r.get("source") == extra_mod.SOURCE)
        print(f"outside job data of {ex.source_date}: {ex.taken} postings taken, {n_ex} jobs open from it"
              + (f", left out: {ex.skipped}" if ex.skipped else ""))
    if bad:
        print(f"rows left out because they do not fit the format: {dict(bad)}")
    print(f"wrote {shown(jobs_file)} and {shown(emps_file)} ({time.time() - t0:.0f}s)")
    print(f"\n完成：{n_open} 个在招岗位（新增 {new}，今天关闭 {closed}）。")
    print(f"Next / 下一步: node oj.mjs jobs import {shown(jobs_file)}   (the web app must be running / 网页要开着)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
