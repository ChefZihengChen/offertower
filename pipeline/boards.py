"""Read the company job boards: the public read APIs of Greenhouse, Ashby and Lever (the same lists a company's own
careers page shows). One request per board; the job texts come in the same answer.

Each board's result is kept in pipeline/.work/boards/<ats>_<slug>.json.gz with the time it was read and the board's
ETag. That cache does three things:
  - a run that was stopped carries on where it stopped: boards read in the last `fresh_hours` are not read again;
  - the next day, a board that has not changed answers 304 with no body, and its cached jobs are used;
  - a board that fails to load keeps yesterday's jobs instead of losing them.
Only postings that can matter are cached (a US place or remote, a title that is not senior and asks for a degree),
so the cache stays small.
"""
import concurrent.futures as cf
import gzip
import json
import os
import re
import time
import urllib.error

import common

CACHE = common.WORK / "boards"


def board_id(b):
    return f"{b['ats']}:{b['slug']}"


def _cache_file(b):
    return CACHE / f"{b['ats']}_{b['slug'].replace('/', '_')}.json.gz"


def read_cache(b):
    f = _cache_file(b)
    if not f.exists():
        return None
    try:
        with gzip.open(f, "rt", encoding="utf-8") as z:
            return json.load(z)
    except (OSError, ValueError):
        return None


def write_cache(b, entry):
    CACHE.mkdir(parents=True, exist_ok=True)
    f = _cache_file(b)
    tmp = f.with_suffix(".tmp")
    with open(tmp, "wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as z:
        z.write(json.dumps(entry, ensure_ascii=False).encode("utf-8"))
    os.replace(tmp, f)


SLUG = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}")


def fetch(ats, slug, etag=None):
    """-> (jobs or None when unchanged (304), etag). jobs: {id: {text, title, location, url, meta}}, every posting.
    A board that no longer exists (404) is an empty board."""
    # a board name is one path segment of the hiring system's own API: nothing that could change the address.
    # Workday names are tenant/wdN/site and are checked by their own pattern where they are read.
    if ats != "workday" and not SLUG.fullmatch(str(slug)):
        raise ValueError(f"bad board name {slug!r}")
    try:
        if ats == "greenhouse":
            data, etag = common.get_json(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true", 120, etag)
        elif ats == "ashby":
            data, etag = common.get_json(f"https://api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true", 120, etag)
        elif ats == "lever":
            try:
                data, etag = common.get_json(f"https://api.lever.co/v0/postings/{slug}?mode=json", 120, etag)
            except urllib.error.HTTPError as e:
                if e.code != 404:
                    raise
                data, etag = common.get_json(f"https://api.eu.lever.co/v0/postings/{slug}?mode=json", 120, etag)
        else:
            raise ValueError(f"unknown job board system {ats}")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return {}, None
        raise
    if data is None:
        return None, etag
    return parse_board(ats, data), etag


def parse_board(ats, data):
    out = {}
    if ats == "greenhouse":
        for j in data.get("jobs", []):
            meta = {m.get("name"): m.get("value") for m in (j.get("metadata") or []) if m.get("value")}
            out[str(j.get("id"))] = {"text": common.html_to_text(j.get("content", "")), "title": j.get("title", ""),
                                     "location": (j.get("location") or {}).get("name", ""), "url": j.get("absolute_url", ""),
                                     "posted": (j.get("first_published") or "")[:10] or None,
                                     "meta": {"metadata": meta} if meta else {}}
    elif ats == "ashby":
        for j in data.get("jobs", []):
            if j.get("isListed") is False:
                continue
            locs = [j.get("location") or ""] + [s.get("location", "") for s in (j.get("secondaryLocations") or [])]
            comp = (j.get("compensation") or {}).get("compensationTierSummary") or (j.get("compensation") or {}).get("scrapeableCompensationSalarySummary")
            meta = {k: v for k, v in {"workplace": j.get("workplaceType"), "employment": j.get("employmentType"),
                                       "compensation": comp, "remote": j.get("isRemote")}.items() if v not in (None, "")}
            out[str(j.get("id"))] = {"text": (j.get("descriptionPlain") or common.html_to_text(j.get("descriptionHtml", ""))).strip(),
                                     "title": j.get("title", ""), "location": "; ".join(l for l in locs if l),
                                     "url": j.get("jobUrl", ""), "posted": (j.get("publishedAt") or "")[:10] or None, "meta": meta}
    elif ats == "lever":
        for j in data:
            parts = [j.get("descriptionPlain") or ""]
            for lst in j.get("lists") or []:
                parts.append(lst.get("text", "") + "\n" + common.html_to_text(lst.get("content", "")))
            parts.append(j.get("additionalPlain") or "")
            cat = j.get("categories") or {}
            locs = cat.get("allLocations") or [cat.get("location") or ""]
            meta = {k: v for k, v in {"workplace": j.get("workplaceType"), "employment": cat.get("commitment"),
                                       "salary": j.get("salaryRange"), "team": cat.get("team")}.items() if v}
            created = j.get("createdAt")
            posted = time.strftime("%Y-%m-%d", time.gmtime(created / 1000)) if isinstance(created, (int, float)) else None
            out[str(j.get("id"))] = {"text": "\n\n".join(p.strip() for p in parts if p and p.strip()),
                                     "title": j.get("text", ""), "location": "; ".join(l for l in locs if l),
                                     "url": j.get("hostedUrl", ""), "posted": posted, "meta": meta}
    return out


def worth_keeping(j):
    """Is a posting worth caching? A US place (or remote), a title that is not senior and asks for a degree, a text."""
    return bool(common.us_place(j.get("location") or "")) and not common.title_ok(j.get("title") or "") and len(j.get("text") or "") >= 200


def read_one(b, fresh_hours=20, now=None):
    """Read one board, using and updating its cache. -> (entry, how): how is fresh, unchanged, read, failed or
    failed_cached. entry is {read_at, etag, jobs} or None (failed with nothing cached)."""
    now = now or time.time()
    cached = read_cache(b)
    if cached and now - cached.get("read_at", 0) < fresh_hours * 3600:
        return cached, "fresh"
    last = None
    for attempt in range(2):
        try:
            jobs, etag = fetch(b["ats"], b["slug"], (cached or {}).get("etag"))
            if jobs is None and cached:
                cached["read_at"] = now
                write_cache(b, cached)
                return cached, "unchanged"
            if jobs is None:   # 304 with nothing cached: read it in full
                jobs, etag = fetch(b["ats"], b["slug"])
            entry = {"read_at": now, "etag": etag, "jobs": {k: v for k, v in (jobs or {}).items() if worth_keeping(v)}}
            write_cache(b, entry)
            return entry, "read"
        except Exception as e:
            last = e
            time.sleep(2)
    return (cached, "failed_cached") if cached else (None, "failed")


def read_all(boards, workers=12, fresh_hours=20, log=print):
    """Read every board. -> ({board_id: entry}, {board_id: how})."""
    out, how, t0 = {}, {}, time.time()
    with cf.ThreadPoolExecutor(workers) as ex:
        futs = {ex.submit(read_one, b, fresh_hours): b for b in boards}
        for i, f in enumerate(cf.as_completed(futs), 1):
            b = futs[f]
            entry, h = f.result()
            how[board_id(b)] = h
            if entry is not None:
                out[board_id(b)] = entry
            if i % 100 == 0 or i == len(boards):
                log(f"  boards {i}/{len(boards)}  ({time.time() - t0:.0f}s)", flush=True)
    return out, how
