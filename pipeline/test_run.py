"""Checks for run.py on fictional boards, with no network: python3 pipeline/test_run.py

Every company, posting and address here is invented. The job boards' answers are faked (common.get_json) and any
unexpected POST is refused (common.post_json), so the tests read nothing from the internet."""
import contextlib
import gzip
import io
import json
import os
import sys
import tempfile
import threading
import urllib.error
import time
from pathlib import Path

TMP = Path(tempfile.mkdtemp(prefix="oj-pipeline-test-"))
os.environ["OJ_PIPELINE_WORK"] = str(TMP / "work")
os.environ["OJ_PIPELINE_OUT"] = str(TMP / "out")
sys.path.insert(0, str(Path(__file__).parent))
import common  # noqa: E402

import boards  # noqa: E402
import run  # noqa: E402

LONG = ("You will help our customers understand their data. Requirements: a bachelor's degree in Computer Science, "
        "Statistics or a related field; 1+ year of experience with SQL and Python. ") * 3

BOARDS = {}   # slug -> greenhouse answer
CALLS = []


def gh_job(id_, title, place, text=LONG):
    return {"id": id_, "title": title, "location": {"name": place}, "absolute_url": f"https://example.com/{id_}",
            "content": f"<p>{text}</p>", "first_published": "2026-01-10T00:00:00Z"}


def fake_get_json(url, timeout=60, etag=None):
    CALLS.append(url)
    slug = url.split("/boards/")[1].split("/")[0]
    if slug not in BOARDS:
        raise OSError("board down")
    return {"jobs": BOARDS[slug]}, None


def no_post(*a, **k):
    raise AssertionError("an unexpected POST")


common.get_json = fake_get_json
common.post_json = no_post

LIST = [{"name": "Lumenfield Analytics", "ats": "greenhouse", "slug": "lumenfield"},
        {"name": "Quillstone Software", "ats": "greenhouse", "slug": "quillstone"}]


def runit(*args):
    f = TMP / "boards.json"
    f.write_text(json.dumps(LIST))
    old = common.PIPE
    common.PIPE = TMP
    try:
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = run.main(["--fresh-hours", "0", "--workers", "2", *args])
        return code, buf.getvalue()
    finally:
        common.PIPE = old


def rows():
    with gzip.open(TMP / "out" / "jobs.v1.jsonl.gz", "rt") as f:
        return {r["group_key"]: r for r in map(json.loads, f)}


def test_first_run_keeps_what_matters_and_fits_the_format():
    BOARDS["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL"), gh_job(2, "Data Analyst", "New York, NY"),
                            gh_job(3, "Senior Data Analyst", "Chicago, IL"), gh_job(4, "Data Analyst", "Berlin, Germany"),
                            gh_job(5, "Product Analyst", "Remote")]
    BOARDS["quillstone"] = [gh_job(10, "Software Engineer, New Grad", "Austin, TX")]
    code, out = runit()
    assert code == 0, out
    r = rows()
    assert set(r) == {"lumenfield analytics|data analyst", "lumenfield analytics|product analyst", "quillstone software|software engineer new grad"}, r.keys()
    da = r["lumenfield analytics|data analyst"]
    assert da["job_key"] == "greenhouse:lumenfield:1" and da["job_keys"] == ["greenhouse:lumenfield:1", "greenhouse:lumenfield:2"]
    assert da["status"] == "open" and da["parse_source"] == "rules" and da["first_seen"]
    s, enums = run.schema()
    for x in r.values():
        assert run.problems(x, s, enums) == [], run.problems(x, s, enums)


def test_a_job_keeps_its_key_and_a_job_that_left_is_closed():
    first = rows()["lumenfield analytics|data analyst"]["first_seen"]
    # posting 1 is gone but the same job is still posted as 2; the product analyst job is gone
    BOARDS["lumenfield"] = [gh_job(2, "Data Analyst", "New York, NY")]
    code, out = runit()
    r = rows()
    assert r["lumenfield analytics|data analyst"]["job_key"] == "greenhouse:lumenfield:1"
    assert r["lumenfield analytics|data analyst"]["first_seen"] == first
    assert r["lumenfield analytics|product analyst"]["status"] == "closed" and r["lumenfield analytics|product analyst"]["closed_on"]
    assert "1 closed today" in out


def test_a_board_not_read_or_down_keeps_its_jobs():
    code, out = runit("--boards", "greenhouse:lumenfield")      # quillstone not read today
    assert rows()["quillstone software|software engineer new grad"]["status"] == "open"
    BOARDS.pop("quillstone")                                    # quillstone down, but cached
    code, out = runit()
    assert rows()["quillstone software|software engineer new grad"]["status"] == "open"
    BOARDS["quillstone"] = [gh_job(10, "Software Engineer, New Grad", "Austin, TX")]


def test_no_board_answering_says_so_and_writes_nothing():
    before = (TMP / "out" / "jobs.v1.jsonl.gz").read_bytes()
    saved = dict(BOARDS)
    BOARDS.clear()                                              # no internet: every board fails
    try:
        code, out = runit()
    finally:
        BOARDS.update(saved)
    assert code == 1 and "boards read 0/2" in out and "could not reach the job boards" in out
    assert "jobs import" not in out                             # no "next: import" for a run that read nothing
    assert (TMP / "out" / "jobs.v1.jsonl.gz").read_bytes() == before


def test_no_boards_to_read_is_exit_2():
    f = TMP / "boards.json"
    f.write_text("[]")
    old, common.PIPE = common.PIPE, TMP
    try:
        with contextlib.redirect_stdout(io.StringIO()) as buf:
            code = run.main([])
    finally:
        common.PIPE = old
    assert code == 2 and "no boards to read" in buf.getvalue()
    assert not (common.WORK / "run.lock").exists()


def test_a_live_lock_stops_the_run_with_exit_3_and_writes_nothing():
    lock = common.WORK / "run.lock"
    before = (TMP / "out" / "jobs.v1.jsonl.gz").read_bytes()
    lock.write_text(json.dumps({"pid": os.getpid(), "started": time.time()}))   # this very process is alive
    try:
        code, out = runit()
        assert code == 3 and "正在进行" in out and "Another refresh" in out
        assert (TMP / "out" / "jobs.v1.jsonl.gz").read_bytes() == before
        assert lock.exists()                                    # not ours: left alone
    finally:
        lock.unlink()


def test_a_dead_or_old_lock_is_taken_over_and_removed_after_the_run():
    lock = common.WORK / "run.lock"
    lock.write_text(json.dumps({"pid": 2 ** 22 + 12345, "started": time.time()}))   # no such process
    code, out = runit()
    assert code == 0 and not lock.exists(), out
    lock.write_text(json.dumps({"pid": os.getpid(), "started": time.time() - 3 * 3600 - 60}))   # alive but over 3 hours
    code, out = runit()
    assert code == 0 and not lock.exists(), out
    lock.write_text("not json")
    os.utime(lock, (time.time() - 120, time.time() - 120))      # a young unreadable lock would count as alive
    code, out = runit()
    assert code == 0 and not lock.exists(), out


def test_the_lock_is_removed_when_the_run_crashes():
    real = run.refresh
    run.refresh = lambda a: (_ for _ in ()).throw(RuntimeError("boom"))
    try:
        try:
            runit()
        except RuntimeError:
            pass
    finally:
        run.refresh = real
    assert not (common.WORK / "run.lock").exists()


def test_help_offers_no_ai_mode():
    """The pipeline reads JDs by rules only: no AI flags, no key."""
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        try:
            run.main(["--help"])
        except SystemExit as e:
            assert e.code == 0
    out = buf.getvalue()
    assert "--limit" in out and "--boards" in out
    for word in ("--ai", "--estimate", "--yes", "key"):
        assert word not in out.lower(), word
    with contextlib.redirect_stderr(io.StringIO()):
        try:
            run.main(["--ai"])
            raise AssertionError("an unknown option was accepted")
        except SystemExit as e:
            assert e.code == 2


def test_board_entries_cache_only_what_matters():
    assert boards.worth_keeping({"location": "Seattle, WA", "title": "Data Analyst", "text": LONG})
    assert not boards.worth_keeping({"location": "Paris, France", "title": "Data Analyst", "text": LONG})
    assert not boards.worth_keeping({"location": "Seattle, WA", "title": "Staff Engineer", "text": LONG})
    assert not boards.worth_keeping({"location": "Seattle, WA", "title": "Data Analyst", "text": "short"})


# ---------------------------------------------------------------- Workday and SmartRecruiters (test_fixtures/*.json)

FIX = Path(__file__).parent / "test_fixtures"
WD = json.loads((FIX / "workday.json").read_text())
SR = json.loads((FIX / "smartrecruiters.json").read_text())
WD_SLUG = "quillhaven/wd5/QuillhavenCareers"


@contextlib.contextmanager
def fake_ats():
    """The fixtures answer in place of Workday's and SmartRecruiters' public JSON; every request is recorded."""
    calls = []

    def get(url, timeout=60, etag=None):
        calls.append(("GET", url))
        if "api.smartrecruiters.com" in url:
            if "?limit=" in url:
                off = int(url.split("offset=")[1]) // 100
                return (SR["list"][off] if off < len(SR["list"]) else {"content": [], "totalFound": 0}), None
            return SR["details"][url.rsplit("/", 1)[1]], None
        if "myworkdayjobs.com" in url:
            return WD["details"][url.rsplit("/", 1)[1]], None
        return fake_get_json(url, timeout, etag)

    def post(url, body, headers, timeout=120):
        calls.append(("POST", url))
        assert url == "https://quillhaven.wd5.myworkdayjobs.com/wday/cxs/quillhaven/QuillhavenCareers/jobs", url
        page = body["offset"] // 20
        return WD["list"][page] if page < len(WD["list"]) else {"jobPostings": []}

    old = common.get_json, common.post_json, dict(boards.THROTTLE)
    common.get_json, common.post_json = get, post
    boards.THROTTLE.update(workday=0, smartrecruiters=0)
    try:
        yield calls
    finally:
        common.get_json, common.post_json = old[0], old[1]
        boards.THROTTLE.update(old[2])


def test_workday_reads_pages_and_only_the_texts_that_can_matter():
    with fake_ats() as calls:
        jobs, etag = boards.fetch("workday", WD_SLUG)
    assert sorted(jobs) == ["Data-Analyst_R1001", "Data-Engineer_R1005", "Quality-Analyst_R1007", "Software-Engineer--New-Grad_R1004"]
    # two list pages (23 postings, 20 a page), and a text only for those four: not the staff role, the cashiers,
    # Munich or San José, Costa Rica
    assert sum(1 for m, _ in calls if m == "POST") == 2
    assert sorted(u.rsplit("/", 1)[1] for m, u in calls if m == "GET") == sorted(jobs)
    a = jobs["Data-Analyst_R1001"]
    assert a["posted"] == "2026-12-10" and "bachelor's degree" in a["text"] and a["url"].endswith("/Data-Analyst_R1001")
    assert a["location"] == "Seattle, WA, United States of America"
    assert jobs["Software-Engineer--New-Grad_R1004"]["location"] == "Austin, TX; Seattle, WA; Toronto, ON"
    assert jobs["Data-Engineer_R1005"]["url"] == "https://quillhaven.wd5.myworkdayjobs.com/QuillhavenCareers/job/US-NY-New-York/Data-Engineer_R1005"
    # the next run reads the list again, but no text it already has
    with fake_ats() as calls:
        again, _ = boards.fetch("workday", WD_SLUG, None, {"Data-Analyst_R1001": a})
    assert again["Data-Analyst_R1001"] is a
    assert "Data-Analyst_R1001" not in " ".join(u for m, u in calls if m == "GET")


def test_workday_board_names_are_checked():
    assert boards.workday_parts(WD_SLUG) == ("https://quillhaven.wd5.myworkdayjobs.com", "quillhaven", "QuillhavenCareers")
    for bad in ("quillhaven", "quillhaven/QuillhavenCareers", "https://quillhaven.wd5.myworkdayjobs.com/x", "a/wd5/b/c"):
        try:
            boards.workday_parts(bad)
        except ValueError:
            continue
        raise AssertionError(bad)


def test_smartrecruiters_reads_the_list_and_the_us_texts():
    with fake_ats() as calls:
        jobs, _ = boards.fetch("smartrecruiters", "Brightmoor")
    assert sorted(jobs) == ["744000011111", "744000044444"]       # not Berlin, not the director
    assert len([u for m, u in calls if "?limit=" in u]) == 1      # 4 found: one page
    j = jobs["744000011111"]
    assert j["location"] == "Chicago, IL, United States" and j["posted"] == "2026-12-08"
    assert j["url"].startswith("https://jobs.smartrecruiters.com/Brightmoor/744000011111")
    assert j["text"].startswith("Job Description") and "OPT candidates are welcome" in j["text"]
    assert j["meta"] == {"employment": "Full-time", "level": "Entry Level"}
    assert jobs["744000044444"]["location"] == "United States; Remote"
    assert jobs["744000044444"]["url"] == "https://jobs.smartrecruiters.com/Brightmoor/744000044444"


def test_requests_to_one_system_are_spaced():
    import time
    old = dict(boards.THROTTLE)
    boards.THROTTLE["smartrecruiters"] = 0.05
    boards._last.pop("smartrecruiters", None)
    try:
        t0 = time.monotonic()
        for _ in range(4):
            boards._wait("smartrecruiters")
        assert time.monotonic() - t0 >= 0.14
    finally:
        boards.THROTTLE.update(old)


def test_a_run_with_workday_and_smartrecruiters_boards():
    with fake_ats():
        code, out = runit("--boards", f"workday:{WD_SLUG},smartrecruiters:Brightmoor")
    assert code == 0, out
    got = {r["job_key"]: r for r in rows().values() if r["ats"] in ("workday", "smartrecruiters")}
    assert f"workday:{WD_SLUG}:Data-Analyst_R1001" in got
    assert "smartrecruiters:Brightmoor:744000011111" in got
    assert not any("Quality-Analyst" in k for k in got), "a text too short to read is not kept"
    sr = got["smartrecruiters:Brightmoor:744000011111"]
    assert sr["sponsor_detail"].get("opt") is True


def test_the_same_job_on_two_systems_is_one_job():
    def g(key, company, title, loc, posted=None):
        return {"group_key": common.group_key(company, title), "job_keys": [key], "company": company, "title": title,
                "location": loc, "url": "", "ats": key.split(":")[0], "text": "", "hash": "", "meta": {}, "posted": posted}
    gs = [g("greenhouse:fernwick:1", "Fernwick", "Data Analyst", "Austin, TX", "2026-12-05"),
          g("workday:fernwick/wd1/Careers:R9", "Fernwick, Inc.", "Data Analyst", "Austin, TX; Remote", "2026-12-01"),
          g("smartrecruiters:FernwickInc:5", "FERNWICK INC", "Data Analyst", "Boston, MA"),        # another place: its own job
          g("lever:fernwick:7", "Fernwick", "Data Analyst II", "Austin, TX")]                       # another title
    out = run.merge_duplicates(gs, {})
    assert [x["job_keys"] for x in out] == [["greenhouse:fernwick:1", "workday:fernwick/wd1/Careers:R9"],
                                             ["smartrecruiters:FernwickInc:5"], ["lever:fernwick:7"]]
    assert out[0]["location"] == "Austin, TX; Remote" and out[0]["posted"] == "2026-12-05"   # the latest date, not the earliest
    # the job the last output had keeps its place and key, whichever system listed it first today
    gs = [g("greenhouse:fernwick:1", "Fernwick", "Data Analyst", "Austin, TX"),
          g("workday:fernwick/wd1/Careers:R9", "Fernwick, Inc.", "Data Analyst", "Austin, TX")]
    out = run.merge_duplicates(gs, {gs[1]["group_key"]: {"job_key": "workday:fernwick/wd1/Careers:R9"}})
    assert len(out) == 1 and out[0]["group_key"] == common.group_key("Fernwick, Inc.", "Data Analyst")
    assert out[0]["job_keys"] == ["workday:fernwick/wd1/Careers:R9", "greenhouse:fernwick:1"]
    assert run.same_company("The Fernwick Company, LLC") == "fernwick"


def test_a_run_writes_one_row_for_a_job_on_two_boards():
    BOARDS["fernwick"] = [gh_job(9201, "Data Analyst", "Austin, TX")]
    BOARDS["fernwickinc"] = [gh_job(9301, "Data Analyst", "Austin, TX")]
    BOARDS["fernwickllc"] = [gh_job(9401, "Data Analyst", "Boston, MA")]
    LIST.extend([{"name": "Fernwick", "ats": "greenhouse", "slug": "fernwick"},
                 {"name": "Fernwick, Inc.", "ats": "greenhouse", "slug": "fernwickinc"},
                 {"name": "Fernwick LLC", "ats": "greenhouse", "slug": "fernwickllc"}])
    try:
        code, out = runit("--boards", "greenhouse:fernwick,greenhouse:fernwickinc,greenhouse:fernwickllc")
    finally:
        del LIST[-3:]
    assert code == 0, out
    got = [r for r in rows().values() if r["status"] == "open" and r["company"].startswith("Fernwick")]
    keys = sorted(sorted(r["job_keys"]) for r in got)
    assert keys == [["greenhouse:fernwick:9201", "greenhouse:fernwickinc:9301"], ["greenhouse:fernwickllc:9401"]], keys



def test_a_board_name_cannot_change_the_address():
    # boards.json is data: a name with a slash, a query or another host is refused before anything is requested
    for ats in ["greenhouse", "ashby", "lever", "smartrecruiters"]:
        for bad in ["../v1/x", "acme?x=1", "acme/jobs", "@evil.example.com", "", "a b", "#x"]:
            try:
                boards.fetch(ats, bad)
            except ValueError:
                continue
            raise AssertionError(f"{ats} accepted {bad!r}")


def test_a_workday_board_name_is_not_refused_by_the_one_segment_rule():
    # Workday boards are tenant/wdN/site (pipeline/README.md); their own pattern checks them where they are read
    try:
        boards.fetch("workday", "acme/wd5/AcmeCareers")
    except ValueError as e:
        assert "bad board name" not in str(e), e
    except Exception:
        pass

# ---------------------------------------------------------------- 429 (rate limit)

def _e429(retry_after=None):
    import email.message
    h = email.message.Message()
    if retry_after is not None:
        h["Retry-After"] = str(retry_after)
    return urllib.error.HTTPError("https://x.invalid", 429, "Too Many Requests", h, None)


@contextlib.contextmanager
def throttled_world(fail_times, retry_after=None):
    """Workday answers 429 `fail_times` times in a row on the list request, then the fixtures; no sleeping, no network."""
    sleeps, state = [], {"n": 0}
    old_sleep = boards._sleep
    old = dict(boards.THROTTLE), dict(boards._wd), dict(boards.stats)
    with fake_ats() as calls:
        real_post = common.post_json

        def post(url, body, headers, timeout=120):
            if state["n"] < fail_times:
                state["n"] += 1
                raise _e429(retry_after)
            return real_post(url, body, headers, timeout)
        common.post_json = post
        boards._sleep = sleeps.append
        boards.stats.update({"429": 0, "gave_up": 0})
        try:
            yield sleeps, calls
        finally:
            boards._sleep = old_sleep
            boards._wd.update(old[1])
            boards.stats.update(old[2])


def test_a_429_waits_retry_after_then_carries_on_and_slows_workday_down():
    with throttled_world(2, retry_after=7) as (sleeps, calls):
        jobs, _ = boards.fetch("workday", WD_SLUG)
        assert "Data-Analyst_R1001" in jobs
        assert sleeps[:2] == [7.0, 7.0]
        assert boards.stats["429"] == 2
        assert boards._wd["gap"] == boards.WORKDAY_GLOBAL_GAP * 4     # doubled twice


def test_a_429_without_retry_after_waits_30_seconds_and_the_gap_stops_at_the_cap():
    with throttled_world(3) as (sleeps, calls):
        boards.fetch("workday", WD_SLUG)
        assert sleeps[:3] == [30, 30, 30]
        boards._slow_down(); boards._slow_down(); boards._slow_down(); boards._slow_down()
        assert boards._wd["gap"] == boards.WORKDAY_GAP_MAX


def test_a_board_that_keeps_answering_429_is_given_up_and_keeps_yesterdays_jobs():
    old_dir = boards.CACHE
    with tempfile.TemporaryDirectory() as d:
        boards.CACHE = Path(d)
        try:
            b = {"name": "Quillhaven", "ats": "workday", "slug": WD_SLUG}
            boards.write_cache(b, {"read_at": 0, "etag": None, "jobs": {"old1": {"title": "Data Analyst", "location": "Seattle, WA", "text": LONG}}})
            with throttled_world(99, retry_after=1) as (sleeps, calls):
                entry, how = boards.read_one(b, fresh_hours=20, now=time.time())
                assert how == "failed_cached" and list(entry["jobs"]) == ["old1"]
                assert boards.stats["429"] == boards.MAX_429_RETRIES + 1 and boards.stats["gave_up"] == 1
            boards.CACHE = Path(d) / "empty"
            with throttled_world(99, retry_after=1):
                entry, how = boards.read_one(b)
                assert entry is None and how == "failed"      # nothing cached: left for the next round
        finally:
            boards.CACHE = old_dir


def test_a_cloudflare_challenge_is_given_up_at_once_without_waiting():
    import email.message
    h = email.message.Message(); h["Cf-Mitigated"] = "challenge"
    err = urllib.error.HTTPError("https://x.invalid", 429, "Too Many Requests", h, None)
    with throttled_world(0) as (sleeps, calls):
        boards.stats["challenged"] = 0
        def boom(*a, **k): raise err
        try:
            boards._patient("workday", WD_SLUG, boom)
            assert False
        except boards.RateLimited:
            pass
        assert not [x for x in sleeps if x >= 1] and boards.stats["challenged"] == 1 and boards.stats["gave_up"] == 1


def test_one_board_may_only_use_a_few_429_waits_over_all_its_requests():
    with throttled_world(0) as (sleeps, calls):
        budget, done = {"n": 0}, 0
        for _ in range(10):
            state = {"first": True}
            def once429():
                if state["first"]:
                    state["first"] = False
                    raise _e429(1)
                return "ok"
            try:
                boards._patient("workday", WD_SLUG, once429, budget)
                done += 1
            except boards.RateLimited:
                break
        assert done == boards.MAX_429_PER_BOARD and budget["n"] == boards.MAX_429_PER_BOARD + 1


def test_workday_hosts_share_one_minimum_gap():
    with throttled_world(0) as (sleeps, calls):
        boards.THROTTLE.update(workday=0.5)
        boards._last.clear()
        boards._wd.update(gap=boards.WORKDAY_GLOBAL_GAP, until=0.0, last=0.0)
        boards._wait("workday", "aaa/wd1/S")
        sleeps.clear()
        boards._wait("workday", "bbb/wd5/S")      # another host: no per-host wait, but the shared gap applies
        assert sleeps and 0 < sleeps[-1] <= boards.WORKDAY_GLOBAL_GAP + 0.01


def test_a_429_from_smartrecruiters_is_retried_too():
    sleeps, n = [], {"n": 0}
    old = boards._sleep, common.get_json
    boards._sleep = sleeps.append
    boards.stats.update({"429": 0, "gave_up": 0})
    def get(url, timeout=60, etag=None):
        n["n"] += 1
        if n["n"] == 1:
            raise _e429()
        return {"content": [], "totalFound": 0}, None
    common.get_json = get
    try:
        assert boards.fetch("smartrecruiters", "Brightmoor")[0] == {}
        assert 30 in sleeps and boards.stats["429"] == 1
    finally:
        boards._sleep, common.get_json = old


def test_a_young_empty_lock_is_alive_and_an_old_empty_one_is_not():
    lock = common.WORK / "run.lock"
    lock.write_text("")                                         # just created, owner not yet written the JSON
    try:
        assert run.take_lock(lock) is False and lock.exists()
        old = time.time() - 120
        os.utime(lock, (old, old))
        assert run.take_lock(lock) is True
    finally:
        if lock.exists():
            lock.unlink()


def test_the_lock_is_only_removed_by_its_owner():
    lock = common.WORK / "run.lock"
    lock.write_text(json.dumps({"pid": os.getpid() + 1, "started": time.time()}))
    run.release_lock(lock)
    assert lock.exists()
    lock.write_text(json.dumps({"pid": os.getpid(), "started": time.time()}))
    run.release_lock(lock)
    assert not lock.exists()


def test_all_boards_blocked_says_so_not_no_internet():
    before = (TMP / "out" / "jobs.v1.jsonl.gz").read_bytes()
    real = boards.read_all
    def blocked_all(bl, **k):
        boards.blocked.update(boards.board_id(b) for b in bl)
        return {}, {boards.board_id(b): "failed" for b in bl}
    boards.read_all = blocked_all
    try:
        code, out = runit()
    finally:
        boards.read_all = real
        boards.blocked.clear()
    assert code == 1 and "bot check or rate limit" in out and "机器人验证或限流" in out, (code, out)
    assert "could not reach" not in out
    assert (TMP / "out" / "jobs.v1.jsonl.gz").read_bytes() == before


def test_smartrecruiters_shares_one_429_budget_per_board():
    sleeps = []
    old = boards._sleep, common.get_json
    boards._sleep = sleeps.append
    def get(url, timeout=60, etag=None):
        raise _e429(1)
    common.get_json = get
    try:
        try:
            boards.fetch("smartrecruiters", "Brightmoor")
            assert False, "should give up"
        except boards.RateLimited:
            pass
    finally:
        boards._sleep, common.get_json = old


def _progress_lines(out):
    return [json.loads(l.split(" ", 1)[1]) for l in out.splitlines() if l.startswith("@@oj-progress ")]


def _rows_without_updated_at():
    return [dict(r, updated_at=None) for r in rows().values()]


def test_progress_lines_only_with_oj_progress_and_the_output_does_not_change():
    BOARDS["lumenfield"] = [gh_job(i, f"Data Analyst {i}x", "Chicago, IL") for i in range(1, 1101)]
    BOARDS["quillstone"] = [gh_job(10000, "Software Engineer, New Grad", "Austin, TX")]
    old = os.environ.pop("OJ_PROGRESS", None)
    jf = TMP / "out" / "jobs.v1.jsonl.gz"
    before = jf.read_bytes()
    try:
        code, quiet = runit()
        jf.write_bytes(before)          # the same last output for every run: only the switch differs
        assert code == 0 and "@@oj-progress" not in quiet
        plain = _rows_without_updated_at()
        os.environ["OJ_PROGRESS"] = "1"
        code, loud = runit()
        jf.write_bytes(before)
        assert code == 0
        with_progress = _rows_without_updated_at()
        os.environ["OJ_PROGRESS"] = "0"
        code, off = runit()
        assert "@@oj-progress" not in off
    finally:
        os.environ.pop("OJ_PROGRESS", None)
        if old is not None:
            os.environ["OJ_PROGRESS"] = old
    assert plain == with_progress, "the output is the same with and without progress lines"
    # the lines other than progress read the same (the time in "(0s)" may differ)
    strip = lambda s: [l for l in s.splitlines() if not l.startswith("@@oj-progress ") and not l.startswith(("rate limited", "wrote "))]
    assert strip(loud) == strip(quiet), (strip(loud), strip(quiet))
    p = _progress_lines(loud)
    assert [x["part"] for x in p if x["part"] in ("merge", "write")] == ["merge", "write"]
    order = [x["part"] for x in p]
    assert order == sorted(order, key=["boards", "merge", "filter", "write"].index), order
    for part in ("boards", "filter"):
        seq = [(x["done"], x["total"]) for x in p if x["part"] == part]
        assert seq[0][0] == 0 and seq[-1][0] == seq[-1][1], (part, seq)
        assert [d for d, _ in seq] == sorted(d for d, _ in seq) and len({d for d, _ in seq}) == len(seq)
    assert [(x["done"], x["total"]) for x in p if x["part"] == "boards"] == [(0, 2), (1, 2), (2, 2)]
    flt = [x["done"] for x in p if x["part"] == "filter"]
    assert flt == [0, 500, 1000, 1101], flt
    assert all("done" not in x for x in p if x["part"] in ("merge", "write"))
    BOARDS["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]


def test_boards_progress_every_100_and_each_of_the_last_few():
    got = []
    real = boards.read_one
    boards.read_one = lambda b, fresh_hours=20, now=None: (None, "failed")
    try:
        bl = [{"name": f"Fictional {i}", "ats": "greenhouse", "slug": f"f{i}"} for i in range(250)]
        boards.read_all(bl, workers=3, log=lambda *a, **k: None, progress=lambda d, t: got.append((d, t)))
    finally:
        boards.read_one = real
    done = [d for d, _ in got]
    assert done[0] == 0 and done[-1] == 250 and all(t == 250 for _, t in got)
    assert done == sorted(done) and len(set(done)) == len(done)
    assert {100, 200} <= set(done) and set(range(231, 251)) <= set(done)
    assert len(done) < 50, "not one line per board"


# ---------------------------------------------------------------- slow boards, and the two halves of a run

@contextlib.contextmanager
def limits(**kw):
    old = {k: getattr(boards, k) for k in kw}
    for k, v in kw.items():
        setattr(boards, k, v)
    try:
        yield
    finally:
        for k, v in old.items():
            setattr(boards, k, v)


@contextlib.contextmanager
def hanging(*slugs):
    """These boards answer only after the test is over (a dead connection); the others answer at once."""
    let_go = threading.Event()
    real = common.get_json

    def get(url, timeout=60, etag=None):
        if any(f"/boards/{s}/" in url for s in slugs):
            let_go.wait(30)
            raise OSError("too late")
        return real(url, timeout, etag)
    common.get_json = get
    try:
        yield
    finally:
        common.get_json = real
        let_go.set()


def test_a_board_that_hangs_is_given_up_noted_and_its_jobs_are_not_closed():
    BOARDS["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    BOARDS["quillstone"] = [gh_job(10, "Software Engineer, New Grad", "Austin, TX")]
    assert runit()[0] == 0
    BOARDS["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL"), gh_job(7, "Research Analyst", "Boston, MA")]
    boards.SLOW_FILE.unlink(missing_ok=True)
    with hanging("quillstone"), limits(BOARD_LIMIT_DEFAULT_S=0.5, GRACE_S=0.2):
        t0 = time.monotonic()
        code, out = runit("--workers", "1")
        took = time.monotonic() - t0
    assert code == 0 and took < 10, (code, took, out)
    r = rows()
    assert r["quillstone software|software engineer new grad"]["status"] == "open", "not read is not closed"
    assert r["lumenfield analytics|research analyst"]["status"] == "open", "the board behind it was read all the same"
    assert "did not answer in time" in out and "没在时限内回应" in out
    d = json.loads(boards.SLOW_FILE.read_text())
    assert d["late"] == ["greenhouse:quillstone"] and d["slow"]["greenhouse:quillstone"]["late"] == 1
    # the next time it is read again, last, and forgotten as slow once it answers quickly
    CALLS.clear()
    assert runit("--workers", "1")[0] == 0
    asked = [u.split("/boards/")[1].split("/")[0] for u in CALLS]
    assert asked == ["lumenfield", "quillstone"], asked
    assert json.loads(boards.SLOW_FILE.read_text()) ["slow"] == {}


def test_the_whole_read_has_a_limit_and_what_was_never_begun_is_first_the_next_time():
    bl = [{"name": f"Fictional {i}", "ats": "greenhouse", "slug": f"limit{i}"} for i in range(6)]
    seen = []

    def one(b, fresh_hours=20, now=None):
        seen.append(b["slug"])
        time.sleep(0.3)
        e = {"read_at": time.time(), "etag": None, "jobs": {}}
        boards.write_cache(b, e)
        return e, "read"
    real, boards.read_one = boards.read_one, one
    try:
        with limits(GRACE_S=0.5):
            _, how = boards.read_all(bl, workers=1, log=lambda *a, **k: None, limit_s=0.7)
            late = {b for b, h in how.items() if h == "late"}
            assert len(how) == 6 and 1 <= len(late) <= 4, how
            assert not (set(boards.load_slow()) & late), "never begun is not slow"
            seen.clear()
            boards.read_all(bl, workers=1, log=lambda *a, **k: None, limit_s=30)
    finally:
        boards.read_one = real
    assert {f"greenhouse:{s}" for s in seen[:len(late)]} == late, (seen, late)


def test_waiting_names_the_slow_companies_only_when_nothing_else_is_left():
    bl = [{"name": f"Fictional {i}", "ats": "greenhouse", "slug": f"w{i}"} for i in range(4)] + [
        {"name": "Slowpoke Labs", "ats": "workday", "slug": "slowpoke/wd1/Careers"}]
    notes, real = [], boards.read_one

    def one(b, fresh_hours=20, now=None):
        time.sleep(1.2 if b["ats"] == "workday" else 0.01)
        return None, "failed"
    boards.read_one = one
    try:
        boards.read_all(bl, workers=2, log=lambda *a, **k: None, waiting=lambda left, names: notes.append((left, names)))
    finally:
        boards.read_one = real
    assert notes and notes[-1] == (1, ["Slowpoke Labs"]), notes


def test_a_board_out_of_time_keeps_the_texts_it_read_but_does_not_count_as_read():
    b = {"name": "Quillhaven", "ats": "workday", "slug": "partial/wd5/Careers"}
    job = {"text": LONG, "title": "Data Analyst", "location": "Seattle, WA", "url": "https://example.com/1", "posted": None, "meta": {}}

    def fetch(*a):
        e = boards.TooSlow("out of time")
        e.partial = {"R1": job}
        raise e
    real, boards.fetch = boards.fetch, fetch
    try:
        entry, how = boards.read_one(b)
    finally:
        boards.fetch = real
    assert how == "late" and list(entry["jobs"]) == ["R1"] and entry["read_at"] == 0
    assert boards.read_cached([b])[1] == {"workday:partial/wd5/Careers": "kept"}
    # and the readers do hand over what they have: the clock runs out at the second text
    with fake_ats():
        clock = boards.Clock(100)
        boards._mine.clock = clock
        real_get, n = common.get_json, [0]

        def get(url, timeout=60, etag=None):
            n[0] += 1
            clock.limit = 100 if n[0] < 2 else -1
            return real_get(url, timeout, etag)
        common.get_json = get
        try:
            boards.fetch("workday", WD_SLUG)
            raise AssertionError("should be out of time")
        except boards.TooSlow as e:
            assert 1 <= len(e.partial) < 4, e.partial
        finally:
            boards._mine.clock = None
            common.get_json = real_get


def test_read_only_writes_only_the_cache_and_build_only_asks_nobody():
    BOARDS["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL"), gh_job(8, "Operations Analyst", "Denver, CO")]
    BOARDS["quillstone"] = [gh_job(10, "Software Engineer, New Grad", "Austin, TX")]
    jf = TMP / "out" / "jobs.v1.jsonl.gz"
    assert runit()[0] == 0
    before = jf.read_bytes()
    BOARDS["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL"), gh_job(9, "Pricing Analyst", "Denver, CO")]
    code, out = runit("--read-only")
    assert code == 0 and jf.read_bytes() == before and "nothing was built" in out, out
    CALLS.clear()
    code, out = runit("--build-only", "--fresh-hours", "20")
    r = rows()
    assert code == 0 and CALLS == [], CALLS
    assert r["lumenfield analytics|pricing analyst"]["status"] == "open"
    assert r["lumenfield analytics|operations analyst"]["status"] == "closed", "its board was read just now and no longer has it"
    # a board read long ago: its jobs are used, nothing of it is closed
    b = LIST[0]
    e = boards.read_cache(b)
    e["read_at"], e["jobs"] = time.time() - 30 * 3600, {k: v for k, v in e["jobs"].items() if v["title"] != "Pricing Analyst"}
    boards.write_cache(b, e)
    assert runit("--build-only", "--fresh-hours", "20")[0] == 0
    assert rows()["lumenfield analytics|pricing analyst"]["status"] == "open", "an old answer closes nothing"
    with contextlib.redirect_stderr(io.StringIO()):
        try:
            runit("--build-only", "--read-only")
            raise AssertionError("both halves at once were accepted")
        except SystemExit as x:
            assert x.code == 2


def test_building_does_not_wait_for_reading_and_two_of_a_kind_do_not_run_together():
    live = json.dumps({"pid": os.getpid(), "started": time.time()})
    rl, bl = common.WORK / "read.lock", common.WORK / "run.lock"
    try:
        rl.write_text(live)                                         # somebody reads the boards
        assert runit("--read-only")[0] == 3 and runit()[0] == 3
        assert runit("--build-only", "--fresh-hours", "20")[0] == 0
        rl.unlink()
        bl.write_text(live)                                         # somebody builds
        assert runit("--build-only")[0] == 3 and runit("--read-only")[0] == 0
    finally:
        rl.unlink(missing_ok=True)
        bl.unlink(missing_ok=True)
    assert runit()[0] == 0 and not rl.exists() and not bl.exists()


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
