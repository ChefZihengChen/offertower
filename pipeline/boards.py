"""Read the company job boards: the public read APIs of Greenhouse, Ashby and Lever (the same lists a company's own
careers page shows). One request per board; the job texts come in the same answer.

Workday and SmartRecruiters boards are read through the same public JSON their careers pages use, but their lists
carry no job text: the list is read page by page, and a job's text is read only for a posting that can matter (a
title that is not senior, a place that may be in the US), only once (it is kept in the cache), and slowly (THROTTLE).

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
import time
import re
import threading
import urllib.error

import build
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


# A board name is one path segment of the hiring system's own API: nothing that could change the address. Workday's
# tenant/wdN/site has its own rule (WORKDAY_SLUG).
SLUG = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}")

# Requests to one host are spaced at least this many seconds apart, whatever the number of workers: Workday and
# SmartRecruiters are read one job at a time, so a run must not hammer them. The host is the unit, not the system:
# every Workday company has its own host (tenant.wdN.myworkdayjobs.com), so companies do not queue behind each other;
# SmartRecruiters is one API host (throttle_key). At most WORKDAY_AT_ONCE Workday companies are read at the same time.
THROTTLE = {"workday": 0.5, "smartrecruiters": 0.5}
WORKDAY_AT_ONCE = 6
_workday_slots = threading.BoundedSemaphore(WORKDAY_AT_ONCE)
MAX_PAGES = {"workday": 100, "smartrecruiters": 50}       # 2,000 and 5,000 postings: enough for one company
MAX_DETAILS = 400                                          # job texts read per board per run; the rest on the next run
_last, _lock = {}, threading.Lock()

# Workday limits by IP, not by tenant: when requests come too fast, every tenant answers 429 at once. So on top of the
# per-host gap, all Workday hosts share one minimum gap (WORKDAY_GLOBAL_GAP). A 429 doubles it (up to WORKDAY_GAP_MAX)
# for WORKDAY_SLOW_FOR seconds, which slows the whole run down by itself.
WORKDAY_GLOBAL_GAP = 0.25
WORKDAY_GAP_MAX = 3.0
WORKDAY_SLOW_FOR = 300
RETRY_AFTER_DEFAULT = 30     # seconds to wait after a 429 with no Retry-After header
RETRY_AFTER_MAX = 120
MAX_429_RETRIES = 3
MAX_429_PER_BOARD = 4        # all the 429 waits one board may use in one round, over all its requests (else 100s of waits)
_sleep = None                # tests replace it (None: time.sleep)
_wd = {"gap": WORKDAY_GLOBAL_GAP, "until": 0.0, "last": 0.0}
stats = {"429": 0, "gave_up": 0, "challenged": 0}   # counted for the run report
blocked = set()    # board ids given up on a 429 or a bot check in this read_all (the run report tells that from "no internet")


def _nap(seconds):
    (_sleep or time.sleep)(seconds)


class RateLimited(Exception):
    """A 429 that did not go away after MAX_429_RETRIES waits: give this board up for this round."""


def _slow_down():
    with _lock:
        _wd["gap"] = min(WORKDAY_GAP_MAX, max(_wd["gap"], WORKDAY_GLOBAL_GAP) * 2)
        _wd["until"] = time.monotonic() + WORKDAY_SLOW_FOR
        stats["429"] += 1


def _retry_after(e):
    try:
        v = float(e.headers.get("Retry-After")) if e.headers is not None and e.headers.get("Retry-After") else None
    except (TypeError, ValueError):
        v = None       # an HTTP date or junk: use the default
    return min(RETRY_AFTER_MAX, max(1.0, v)) if v else RETRY_AFTER_DEFAULT


def _patient(ats, slug, call, budget=None):
    """Run call() (one request, after its own _wait); on 429 wait Retry-After (else 30 s), slow the Workday gap down and
    try again, up to MAX_429_RETRIES times, then raise RateLimited. budget: a {"n": 0} shared by all the requests of one
    board; when the board has used MAX_429_PER_BOARD waits it is given up at the next 429. A 429 that is a Cloudflare
    challenge (header Cf-Mitigated: challenge) is a bot check, not a rate limit: waiting does not help, give the board up."""
    for n in range(MAX_429_RETRIES + 1):
        _wait(ats, slug)
        try:
            return call()
        except urllib.error.HTTPError as e:
            if e.code != 429:
                raise
            if e.headers is not None and "challenge" in (e.headers.get("Cf-Mitigated") or "").lower():
                with _lock:
                    stats["challenged"] += 1
                    stats["gave_up"] += 1
                raise RateLimited(f"{ats} {slug or ''}: Cloudflare bot check (challenge)") from e
            if budget is not None:
                budget["n"] += 1
                if budget["n"] > MAX_429_PER_BOARD:
                    n = MAX_429_RETRIES
            if ats == "workday":
                _slow_down()
            else:
                with _lock:
                    stats["429"] += 1
            if n == MAX_429_RETRIES:
                with _lock:
                    stats["gave_up"] += 1
                raise RateLimited(f"{ats} {slug or ''}: 429 after {MAX_429_RETRIES} waits") from e
            _nap(_retry_after(e))


def throttle_key(ats, slug=None):
    """What a request is spaced by: a Workday company's own host, SmartRecruiters' one API host, else the system."""
    if ats == "workday":
        m = WORKDAY_SLUG.match(slug or "")
        if m:
            return f"{m.group(1).lower()}.{m.group(2).lower()}.myworkdayjobs.com"
    return ats


def _wait(ats, slug=None):
    gap = THROTTLE.get(ats)
    if not gap:
        return
    key = throttle_key(ats, slug)
    with _lock:
        now = time.monotonic()
        at = max(now, _last.get(key, 0) + gap)
        _last[key] = at
    if at > now:
        _nap(at - now)
    if ats == "workday":
        with _lock:
            now = time.monotonic()
            if now > _wd["until"]:
                _wd["gap"] = WORKDAY_GLOBAL_GAP
            at = max(now, _wd["last"] + _wd["gap"])
            _wd["last"] = at
        if at > now:
            _nap(at - now)


def fetch(ats, slug, etag=None, known=None):
    """-> (jobs or None when unchanged (304), etag). jobs: {id: {text, title, location, url, meta}}, every posting.
    A board that no longer exists (404) is an empty board. known: the board's cached jobs, whose texts Workday and
    SmartRecruiters boards do not read again."""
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
        elif ats == "workday":
            with _workday_slots:
                return fetch_workday(slug, known or {}), None
        elif ats == "smartrecruiters":
            return fetch_smartrecruiters(slug, known or {}), None
        else:
            raise ValueError(f"unknown job board system {ats}")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return {}, None
        raise
    if data is None:
        return None, etag
    return parse_board(ats, data), etag


def may_matter(title, location):
    """Before a job's text is read: a title worth reading and a place that may be in the US. An unknown place
    ("3 Locations", nothing) may be."""
    if common.title_ok(title or ""):
        return False
    loc = (location or "").strip()
    if not loc or re.fullmatch(r"\d+ locations?", loc, re.I):
        return True
    return bool(common.us_place(loc)) and build.rules_keep(title, loc)


# ---------------------------------------------------------------- Workday

WORKDAY_SLUG = re.compile(r"^([a-z0-9-]+)/(wd\d+)/([A-Za-z0-9_-]+)$", re.I)


def workday_parts(slug):
    """'nvidia/wd5/NVIDIAExternalCareerSite' -> (host, tenant, site): the careers page is
    https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite."""
    m = WORKDAY_SLUG.match(slug or "")
    if not m:
        raise ValueError(f"a Workday board is tenant/wdN/site, not {slug!r}")
    tenant, wd, site = m.groups()
    return f"https://{tenant}.{wd}.myworkdayjobs.com", tenant, site


def fetch_workday(slug, known):
    host, tenant, site = workday_parts(slug)
    api = f"{host}/wday/cxs/{tenant}/{site}"
    out, total, details, budget = {}, None, 0, {"n": 0}
    for page in range(MAX_PAGES["workday"]):
        data = _patient("workday", slug, lambda: common.post_json(
            f"{api}/jobs", {"appliedFacets": {}, "limit": 20, "offset": page * 20, "searchText": ""}, {}, 60), budget)
        if total is None:
            total = data.get("total") or 0    # Workday gives the total on the first page only
        posts = data.get("jobPostings") or []
        for j in posts:
            path = j.get("externalPath") or ""
            pid = path.rstrip("/").rsplit("/", 1)[-1]
            if not pid:
                continue
            if pid in known:
                out[pid] = known[pid]
                continue
            if not may_matter(j.get("title"), j.get("locationsText")) or details >= MAX_DETAILS:
                continue
            details += 1
            info = (_patient("workday", slug, lambda: common.get_json(f"{api}{path}", 60), budget)[0] or {}).get("jobPostingInfo") or {}
            out[pid] = parse_workday_job(info, j, f"{host}/{site}{path}")
        if not posts or (page + 1) * 20 >= total:
            break
    return out


def parse_workday_job(info, listed, url):
    locs = [info.get("location") or listed.get("locationsText") or ""] + list(info.get("additionalLocations") or [])
    country = (info.get("country") or {}).get("descriptor")
    loc = "; ".join(l for l in locs if l)
    if country and country not in loc and not info.get("additionalLocations") and not re.fullmatch(r"\d+ locations?", loc, re.I):
        loc = f"{loc}, {country}" if loc else country
    meta = {k: v for k, v in {"employment": info.get("timeType"), "req_id": info.get("jobReqId")}.items() if v}
    return {"text": common.html_to_text(info.get("jobDescription") or ""), "title": info.get("title") or listed.get("title") or "",
            "location": loc, "url": info.get("externalUrl") or url, "posted": (info.get("startDate") or "")[:10] or None, "meta": meta}


# ---------------------------------------------------------------- SmartRecruiters

# SmartRecruiters gives a country as a two-letter code: written out, so "Berlin, BE, DE" is not read as Delaware
COUNTRIES = {"us": "United States", "ca": "Canada", "gb": "United Kingdom", "uk": "United Kingdom", "de": "Germany",
             "fr": "France", "in": "India", "ie": "Ireland", "nl": "Netherlands", "es": "Spain", "pl": "Poland",
             "mx": "Mexico", "br": "Brazil", "au": "Australia", "sg": "Singapore", "jp": "Japan", "cn": "China",
             "il": "Israel", "pt": "Portugal", "it": "Italy", "ch": "Switzerland", "se": "Sweden", "cr": "Costa Rica",
             "ph": "Philippines", "ro": "Romania", "ua": "Ukraine", "ar": "Argentina", "co": "Colombia", "be": "Belgium",
             "at": "Austria", "dk": "Denmark", "no": "Norway", "fi": "Finland", "cz": "Czechia", "hu": "Hungary",
             "gr": "Greece", "tr": "Turkey", "ae": "United Arab Emirates", "za": "South Africa", "kr": "Korea",
             "tw": "Taiwan", "hk": "Hong Kong", "my": "Malaysia", "nz": "New Zealand", "cl": "Chile", "pe": "Peru"}


def sr_place(loc):
    """SmartRecruiters' location object -> "City, Region, Country" (and "Remote"). A region is kept only in the US."""
    loc = loc or {}
    code = (loc.get("country") or "").lower()
    country = COUNTRIES.get(code, f"({code.upper()})" if code else "")
    region = loc.get("region") if code == "us" else None
    place = ", ".join(x for x in (loc.get("city"), region, country) if x)
    return f"{place}; Remote" if loc.get("remote") else place


def fetch_smartrecruiters(slug, known):
    api = f"https://api.smartrecruiters.com/v1/companies/{slug}/postings"
    out, details, budget = {}, 0, {"n": 0}
    for page in range(MAX_PAGES["smartrecruiters"]):
        data, _ = _patient("smartrecruiters", None, lambda: common.get_json(f"{api}?limit=100&offset={page * 100}", 60), budget)
        posts = (data or {}).get("content") or []
        for j in posts:
            pid = str(j.get("id") or "")
            if not pid:
                continue
            if pid in known:
                out[pid] = known[pid]
                continue
            place = sr_place(j.get("location"))
            if not may_matter(j.get("name"), place) or details >= MAX_DETAILS:
                continue
            details += 1
            full, _ = _patient("smartrecruiters", None, lambda: common.get_json(f"{api}/{pid}", 60), budget)
            out[pid] = parse_smartrecruiters_job(full or {}, j, slug)
        if not posts or (page + 1) * 100 >= ((data or {}).get("totalFound") or 0):
            break
    return out


def parse_smartrecruiters_job(full, listed, slug):
    sections = ((full.get("jobAd") or {}).get("sections") or {})
    parts = []
    for k in ("jobDescription", "qualifications", "additionalInformation", "companyDescription"):
        sec = sections.get(k) or {}
        body = common.html_to_text(sec.get("text") or "")
        if body:
            parts.append(((sec.get("title") or "") + "\n" + body).strip())
    meta = {k: v for k, v in {"employment": (full.get("typeOfEmployment") or listed.get("typeOfEmployment") or {}).get("label"),
                               "level": (full.get("experienceLevel") or listed.get("experienceLevel") or {}).get("label"),
                               "remote": (full.get("location") or listed.get("location") or {}).get("remote")}.items() if v not in (None, "")}
    pid = str(listed.get("id") or full.get("id") or "")
    return {"text": "\n\n".join(parts), "title": full.get("name") or listed.get("name") or "",
            "location": sr_place(full.get("location") or listed.get("location")),
            "url": full.get("postingUrl") or f"https://jobs.smartrecruiters.com/{slug}/{pid}",
            "posted": (full.get("releasedDate") or listed.get("releasedDate") or "")[:10] or None, "meta": meta}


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
            jobs, etag = fetch(b["ats"], b["slug"], (cached or {}).get("etag"), (cached or {}).get("jobs"))
            if jobs is None and cached:
                cached["read_at"] = now
                write_cache(b, cached)
                return cached, "unchanged"
            if jobs is None:   # 304 with nothing cached: read it in full
                jobs, etag = fetch(b["ats"], b["slug"])
            entry = {"read_at": now, "etag": etag, "jobs": {k: v for k, v in (jobs or {}).items() if worth_keeping(v)}}
            write_cache(b, entry)
            return entry, "read"
        except RateLimited:
            blocked.add(board_id(b))
            break      # already waited and tried 4 times: leave this board for the next round, do not hammer it again
        except Exception as e:
            last = e
            time.sleep(2)
    return (cached, "failed_cached") if cached else (None, "failed")


LAST_ONE_BY_ONE = 20      # when this few boards are left, progress is told after each one


def read_all(boards, workers=12, fresh_hours=20, log=print, progress=None):
    """Read every board. -> ({board_id: entry}, {board_id: how}). progress(done, total), when given, is called at 0, at
    every 100 boards, after each of the last few, and at the end; done never goes down."""
    out, how, t0 = {}, {}, time.time()
    blocked.clear()
    if progress:
        progress(0, len(boards))
    with cf.ThreadPoolExecutor(workers) as ex:
        # Workday boards go last: a thread waiting for one of the WORKDAY_AT_ONCE places must not hold up the quick boards
        ordered = sorted(boards, key=lambda b: b["ats"] == "workday")
        futs = {ex.submit(read_one, b, fresh_hours): b for b in ordered}
        for i, f in enumerate(cf.as_completed(futs), 1):
            b = futs[f]
            entry, h = f.result()
            how[board_id(b)] = h
            if entry is not None:
                out[board_id(b)] = entry
            if progress and (i % 100 == 0 or i == len(boards) or len(boards) - i < LAST_ONE_BY_ONE):
                progress(i, len(boards))
            if i % 100 == 0 or i == len(boards):
                log(f"  boards {i}/{len(boards)}  ({time.time() - t0:.0f}s)", flush=True)
    return out, how
