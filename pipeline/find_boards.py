"""Find the job boards of the companies that file the most H-1B petitions and are not in boards.json yet.

    python3 pipeline/find_boards.py               probe the top 500 companies not yet covered, write the results
    python3 pipeline/find_boards.py --top 100     only the top 100
    python3 pipeline/find_boards.py --dry         show the guesses and the number of requests; ask nobody
    python3 pipeline/find_boards.py --apply       also add the sure finds to boards.json (sorted, no duplicates)
    python3 pipeline/find_boards.py --apply-file F.json   add the boards listed in F.json (name, ats, slug each; e.g. Workday
                                                  pages found by hand) to boards.json; asks nobody

How: the employers file (pipeline/ref/employers.json.gz, USCIS FY2021-2023) is ranked by new approvals. A company
that boards.json already covers (the same matching run.py uses) is skipped. For each of the others a few board names are
guessed from its filing name ("ACME ROBOTICS INC" -> acmerobotics, acme-robotics, acme) and tried on the public read
APIs of Greenhouse, Lever, Ashby and SmartRecruiters. Only GET, no login, at most 8 requests at a time, at least 0.2 s
between requests to one system, 20 s timeout; a failed request counts as "not found" (and is tried again next run).

A board that answers is not necessarily the same company, so a find needs both:
  - a US job on the board, and
  - the same name: the board's own name (Greenhouse, SmartRecruiters) is compared with the filing name. Lever and
    Ashby give no name; the company's name appearing in the job texts is only a hint, so those always go to review.
Anything less sure (a related name, a very short or common-word name, a name only seen in job texts) goes to review.json, not found.json: a missing
board costs little, a stranger's jobs under a company's name cost trust.

Everything is written to pipeline/.work/find_boards/ (not in git); answers are cached there in probes.jsonl, so a
rerun asks nothing it already knows. found.json has the boards.json format plus the evidence; missing.csv lists the
companies nothing was found for, most new approvals first. Nothing but --apply touches boards.json.
"""
import argparse
import concurrent.futures as cf
import csv
import json
import re
import threading
import time
import urllib.error

import common
import sponsor

DIR = common.WORK / "find_boards"
BOARDS = common.PIPE / "boards.json"
SYSTEMS = ["greenhouse", "lever", "ashby", "smartrecruiters"]
AT_ONCE = 8
GAP = 0.2            # seconds between two requests to one system
TIMEOUT = 20
MAX_GUESSES = 6

LEGAL = {"inc", "incorporated", "llc", "llp", "lp", "corp", "corporation", "co", "company", "ltd", "limited", "plc",
         "pllc", "pc", "na", "us", "usa", "the"}
EXPAND = {"svcs": "services", "svc": "services", "intl": "international", "mfg": "manufacturing", "sys": "systems",
          "tech": "technology", "tech.": "technology", "assoc": "associates", "natl": "national"}
NOISE = {"com", "net", "org"}


# ---------------------------------------------------------------- ranking

def initial_approvals(e, years):
    return sum((e.get("approvals_by_year", {}).get(y) or {}).get("initial_approval") or 0 for y in years)


def rank_employers(d):
    """-> [(rank, employer_id, employer, initial approvals)], most approvals first (ties by name, so it is stable)."""
    years = d.get("meta", {}).get("uscis_years") or ["2021", "2022", "2023"]
    rows = sorted(((initial_approvals(e, years), k, e) for k, e in d["employers"].items()), key=lambda r: (-r[0], r[1]))
    return [(i, k, e, n) for i, (n, k, e) in enumerate(rows, 1)]


def covered_ids(boards, d):
    """The employers some board of boards.json already stands for (matched the way run.py matches them)."""
    emps, aliases = d["employers"], d.get("aliases") or {}
    by_first = sponsor.index_first(emps)
    return {eid for b in boards for eid in [sponsor.match_employer(b["name"], emps, aliases, by_first)[0]] if eid}


# ---------------------------------------------------------------- guessing board names

def guesses(display):
    """Board names to try for a filing name, most likely first. Lower case, no more than MAX_GUESSES."""
    low = re.sub(r"\.com\b", " ", (display or "").lower().replace("&", " and "))
    toks = [t for t in re.sub(r"[^a-z0-9 ]+", " ", low).split() if t not in LEGAL]
    variants = [toks, [EXPAND.get(t, t) for t in toks]]
    heavy = [t for t in sponsor.norm_name(low).split() if t not in NOISE]
    variants.append(heavy)
    plain = [t for t in sponsor.EXTRA.sub(" ", " ".join(heavy)).split()]
    variants.append(plain)
    if len(plain) > 1 and plain[0] not in sponsor.GENERIC:
        variants.append(plain[:1])
    out = []
    for v in variants:
        for joiner in ("", "-"):
            s = joiner.join(v)
            if len(s) >= 3 and common_slug(s) and s not in out:
                out.append(s)
    return out[:MAX_GUESSES]


def common_slug(s):
    return bool(re.fullmatch(r"[a-z0-9][a-z0-9-]{1,98}", s))


# ---------------------------------------------------------------- is it the same company?

def core(name):
    """The tokens of a name that say which company it is: no legal suffix, no ".com", no words like "labs"."""
    n = sponsor.norm_name(re.sub(r"\.com\b", " ", name or ""))
    toks = [t for t in sponsor.EXTRA.sub(" ", n).split() if t not in NOISE]
    return toks or n.split()


def name_sim(a, b):
    """'same' (nothing but form differs), 'related' (one name starts with the other) or 'different'."""
    ca, cb = core(a), core(b)
    if not ca or not cb:
        return "different"
    full = lambda x: "".join(t for t in sponsor.norm_name(re.sub(r"\.com\b", " ", x or "")).split() if t not in NOISE)
    if full(a) == full(b):
        return "same"
    if ca == cb or "".join(ca) == "".join(cb):      # only words like "systems" differ: another company as often as not
        return "related"
    short, long_ = (ca, cb) if len(ca) <= len(cb) else (cb, ca)
    if long_[:len(short)] == short:
        return "related"
    return "different"


def weak_name(display):
    """A name too short or too common to be proof on its own ("Apex", "Atlas")."""
    c = core(display)
    return len(c) == 1 and (len(c[0]) < 4 or c[0] in sponsor.GENERIC)


def mentioned(display, text):
    """Does the company's name appear (as words) in the job texts?"""
    c = core(display)
    if not c or not text:
        return False
    pat = r"\b" + r"[\s\-.]*".join(re.escape(t) for t in c) + r"\b"
    return bool(re.search(pat, text, re.I))


def verdict(display, probe):
    """-> ('found' | 'review' | 'none', why). probe: {exists, name, us_jobs, jobs, sample}."""
    if not probe or not probe.get("exists"):
        return "none", "no board"
    if not probe.get("us_jobs"):
        return "none", "no US job"
    if probe.get("name"):
        sim = name_sim(display, probe["name"])
        if sim == "different":
            return "none", f"other company: {probe['name']}"
        if sim == "related" or weak_name(display):
            return "review", f"board name {probe['name']!r}"
        return "found", f"same name {probe['name']!r}"
    if mentioned(display, probe.get("sample") or ""):
        # no board name to compare (Lever, Ashby): a name inside job texts is a hint, not proof (a partner or a
        # customer is mentioned too), so a person looks first
        return "review", ("short or common name, mentioned in the jobs" if weak_name(display) else "name in the job texts only (the board has no name)")
    return "none", "name not in the job texts"


# ---------------------------------------------------------------- asking the boards

_last, _lock = {}, threading.Lock()


def _wait(ats):
    with _lock:
        now = time.monotonic()
        at = max(now, _last.get(ats, 0) + GAP)
        _last[ats] = at
    if at > now:
        time.sleep(at - now)


def _get(ats, url):
    _wait(ats)
    return common.get_json(url, TIMEOUT)[0]


def _us_count(places):
    return sum(1 for p in places if common.us_place(p) in ("us", "maybe"))


def probe(ats, slug):
    """Ask one board. -> {exists, name, jobs, us_jobs, sample}. A board that is not there answers exists False; any
    other failure raises (and is not cached)."""
    none = {"exists": False, "name": None, "jobs": 0, "us_jobs": 0, "sample": ""}
    try:
        if ats == "greenhouse":
            info = _get(ats, f"https://boards-api.greenhouse.io/v1/boards/{slug}") or {}
            if not info.get("name"):
                return none
            jobs = (_get(ats, f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs") or {}).get("jobs") or []
            places = [(j.get("location") or {}).get("name") or "" for j in jobs]
            return {"exists": True, "name": info["name"], "jobs": len(jobs), "us_jobs": _us_count(places), "sample": ""}
        if ats == "lever":
            first = _get(ats, f"https://api.lever.co/v0/postings/{slug}?mode=json&limit=1")
            if not isinstance(first, list) or not first:
                return none
            jobs = _get(ats, f"https://api.lever.co/v0/postings/{slug}?mode=json&limit=100") or first
            places = [(j.get("categories") or {}).get("location") or "" for j in jobs]
            sample = "\n".join((j.get("descriptionPlain") or "")[:1500] for j in jobs[:3])
            return {"exists": True, "name": None, "jobs": len(jobs), "us_jobs": _us_count(places), "sample": sample}
        if ats == "ashby":
            data = _get(ats, f"https://api.ashbyhq.com/posting-api/job-board/{slug}") or {}
            jobs = [j for j in data.get("jobs") or [] if j.get("isListed") is not False]
            if not jobs:
                return none
            places = [j.get("location") or "" for j in jobs]
            sample = "\n".join((j.get("descriptionPlain") or "")[:1500] for j in jobs[:3])
            return {"exists": True, "name": None, "jobs": len(jobs), "us_jobs": _us_count(places), "sample": sample}
        if ats == "smartrecruiters":
            first = _get(ats, f"https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=1") or {}
            if not (first.get("totalFound") or 0) or not first.get("content"):
                return none
            data = _get(ats, f"https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100") or first
            jobs = data.get("content") or []
            name = ((jobs[0] if jobs else first["content"][0]).get("company") or {}).get("name")
            us = sum(1 for j in jobs if ((j.get("location") or {}).get("country") or "").lower() == "us")
            return {"exists": True, "name": name, "jobs": len(jobs), "us_jobs": us, "sample": ""}
    except urllib.error.HTTPError as e:
        if e.code in (404, 400):
            return none
        raise
    raise ValueError(f"unknown job board system {ats}")


class Cache:
    """probes.jsonl: one line per board asked, {"key": "ats:slug", ...answer}. Appended as answers come in."""

    def __init__(self, path):
        self.path, self.data, self.lock = path, {}, threading.Lock()
        if path.exists():
            for line in path.read_text(encoding="utf-8").splitlines():
                try:
                    r = json.loads(line)
                    self.data[r.pop("key")] = r
                except (ValueError, KeyError):
                    continue

    def get(self, ats, slug):
        return self.data.get(f"{ats}:{slug}")

    def put(self, ats, slug, answer):
        with self.lock:
            self.data[f"{ats}:{slug}"] = answer
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with open(self.path, "a", encoding="utf-8") as f:
                f.write(json.dumps({"key": f"{ats}:{slug}", **answer}, ensure_ascii=False) + "\n")


def ask(cache, ats, slug, prober=probe):
    """The cached answer for a board, else ask. A failure is 'not found' this time and is not kept."""
    got = cache.get(ats, slug)
    if got is not None:
        return got
    try:
        answer = prober(ats, slug)
    except Exception:
        return {"exists": False, "name": None, "jobs": 0, "us_jobs": 0, "sample": "", "failed": True}
    cache.put(ats, slug, answer)
    return answer


def search(display, cache, prober=probe):
    """-> [{ats, slug, verdict, why, probe}] for one company: per system, the first guess that is found or to review."""
    out = []
    for ats in SYSTEMS:
        for slug in guesses(display):
            p = ask(cache, ats, slug, prober)
            v, why = verdict(display, p)
            if v != "none":
                out.append({"ats": ats, "slug": slug, "verdict": v, "why": why, "probe": p})
                break
    return out


# ---------------------------------------------------------------- results

def pretty(display, board_name=None):
    """The name boards.json gets: the board's own name when it is the same company, else the filing name without its
    legal suffix, in capitals only where it was short ("IBM")."""
    if board_name and name_sim(display, board_name) == "same":
        return board_name.strip()
    words = [w for w in display.split() if w.lower().strip(",.") not in LEGAL]
    return " ".join(w.strip(",") if len(w) <= 3 and w.isupper() else w.strip(",").capitalize() for w in words) or display


def build_results(ranked, cache, workers=AT_ONCE, prober=probe, log=print):
    """-> (found, review, missing): lists. ranked: [(rank, employer_id, employer, approvals)]."""
    t0, done = time.time(), [0]
    lock = threading.Lock()

    def one(r):
        res = search(r[2]["display_name"], cache, prober)
        with lock:
            done[0] += 1
            if done[0] % 50 == 0 or done[0] == len(ranked):
                log(f"  {done[0]}/{len(ranked)}  ({time.time() - t0:.0f}s)", flush=True)
        return r, res

    with cf.ThreadPoolExecutor(workers) as ex:
        results = list(ex.map(one, ranked))
    found, review, missing, seen = [], [], [], set()
    for (rank, eid, e, n), res in results:
        shown = False
        for kind, bucket in (("found", found), ("review", review)):
            for x in res:
                if x["verdict"] != kind:
                    continue
                key = (x["ats"], x["slug"].lower())
                if key in seen:       # one board for several filers of the same group: the first (biggest) keeps it
                    shown = True
                    continue
                seen.add(key)
                shown = True
                bucket.append({"name": pretty(e["display_name"], x["probe"].get("name")), "ats": x["ats"], "slug": x["slug"],
                               "employer_id": eid, "uscis_name": e["display_name"], "rank": rank, "initial_approvals": n,
                               "board_name": x["probe"].get("name"), "jobs": x["probe"]["jobs"], "us_jobs": x["probe"]["us_jobs"],
                               "why": x["why"]})
        if not shown:
            missing.append((rank, e["display_name"], n, " ".join((e.get("top_states") or [])[:3])))
    return found, review, missing


def write_results(found, review, missing, out=DIR):
    out.mkdir(parents=True, exist_ok=True)
    (out / "found.json").write_text(json.dumps(found, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    (out / "review.json").write_text(json.dumps(review, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    with open(out / "missing.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["rank", "display_name", "initial_approvals", "top_states"])
        w.writerows(sorted(missing, key=lambda r: (-r[2], r[0])))


# ---------------------------------------------------------------- boards.json

def merge_boards(boards, found):
    """boards.json is in blocks by system, each block sorted by the board name as written. The found boards join their
    system's block (a new system gets its block at the end); one already there (same system, same name in any case) is
    not added twice. -> (new list, number added)."""
    have = {(b["ats"], b["slug"].lower()) for b in boards}
    order = list(dict.fromkeys(b["ats"] for b in boards))
    added = 0
    rows = list(boards)
    for f in found:
        key = (f["ats"], f["slug"].lower())
        if key in have:
            continue
        have.add(key)
        added += 1
        rows.append({"name": f["name"], "ats": f["ats"], "slug": f["slug"]})
        if f["ats"] not in order:
            order.append(f["ats"])
    rows.sort(key=lambda b: (order.index(b["ats"]), b["slug"]))
    return rows, added


def dump_boards(rows):
    return "[\n" + ",\n".join(json.dumps(b, ensure_ascii=False) for b in rows) + "\n]\n"


def main(argv=None):
    ap = argparse.ArgumentParser(description="Find the job boards of the biggest H-1B filers (see the top of this file).")
    ap.add_argument("--top", type=int, default=500, help="how many companies not yet covered to look for (default 500)")
    ap.add_argument("--apply", action="store_true", help="add the finds in found.json to boards.json")
    ap.add_argument("--dry", action="store_true", help="show the guesses and the number of requests, ask nobody")
    ap.add_argument("--apply-file", metavar="FILE", help="add the boards in this JSON list (name, ats, slug) to boards.json and stop")
    a = ap.parse_args(argv)
    d = sponsor.load_employers()
    boards = json.load(open(BOARDS, encoding="utf-8"))
    if a.apply_file:
        extra = json.load(open(a.apply_file, encoding="utf-8"))
        bad = [x for x in extra if not all(isinstance(x.get(k), str) and x.get(k) for k in ("name", "ats", "slug"))]
        if bad:
            print(f"{len(bad)} rows without name, ats and slug; nothing added. / 有 {len(bad)} 行缺 name、ats 或 slug，没有加入。")
            return 2
        known = SYSTEMS + ["workday"]
        odd = sorted({str(x["ats"]) for x in extra if x["ats"] not in known})
        if odd:
            print(f"unknown job board system {', '.join(odd)} (known: {', '.join(known)}); nothing added. / "
                  f"不认识的招聘系统 {', '.join(odd)}（可用：{', '.join(known)}），没有加入。")
            return 2
        rows, added = merge_boards(boards, extra)
        if added:
            BOARDS.write_text(dump_boards(rows), encoding="utf-8")
        print(f"boards.json: {added} added, {len(extra) - added} already there")
        return 0
    skip = covered_ids(boards, d)
    ranked = [r for r in rank_employers(d) if r[1] not in skip][:a.top]
    if not ranked:
        print(f"{len(skip)} employers already have a board; no company left to look for. / 没有需要找的公司。")
        return 0
    print(f"{len(skip)} employers already have a board; looking for {len(ranked)} more (ranks {ranked[0][0]}-{ranked[-1][0]})")
    cache = Cache(DIR / "probes.jsonl")
    if a.dry:
        todo = {(s, g) for r in ranked for s in SYSTEMS for g in guesses(r[2]["display_name"]) if cache.get(s, g) is None}
        print(f"{len(todo)} boards to ask (about {len(todo) * 1.5:.0f} requests, {len(todo) * GAP / len(SYSTEMS) / 60:.0f}+ minutes); nothing asked.")
        for r in ranked[:5]:
            print(f"  {r[2]['display_name']} -> {guesses(r[2]['display_name'])}")
        return 0
    t0 = time.time()
    found, review, missing = build_results(ranked, cache)
    write_results(found, review, missing)
    print(f"asked {len(ranked)} companies: {len(found)} found, {len(review)} to review, {len(missing)} not found "
          f"({time.time() - t0:.0f}s). Written to {DIR}")
    if a.apply:
        rows, added = merge_boards(boards, found)
        if added:
            BOARDS.write_text(dump_boards(rows), encoding="utf-8")
        print(f"boards.json: {added} added")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
