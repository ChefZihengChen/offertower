"""Checks for run.py on fictional boards, with no network: python3 pipeline/test_run.py

Every company, posting and address here is invented. The job boards' answers are faked (common.get_json) and any
call to the AI is refused (common.post_json), so the tests spend nothing and read nothing from the internet."""
import contextlib
import gzip
import io
import json
import os
import sys
import tempfile
from pathlib import Path

TMP = Path(tempfile.mkdtemp(prefix="oj-pipeline-test-"))
os.environ["OJ_PIPELINE_WORK"] = str(TMP / "work")
os.environ["OJ_PIPELINE_OUT"] = str(TMP / "out")
os.environ.pop("ANTHROPIC_API_KEY", None)
sys.path.insert(0, str(Path(__file__).parent))
import common  # noqa: E402

common.env_value = lambda name: ""          # never read a real .env.local in a test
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


def no_ai(*a, **k):
    raise AssertionError("the AI was called")


common.get_json = fake_get_json
common.post_json = no_ai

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
    assert "spent $0" in out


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


def test_estimate_sends_and_writes_nothing():
    before = (TMP / "out" / "jobs.v1.jsonl.gz").read_bytes()
    code, out = runit("--ai", "--estimate")
    assert code == 2 and "nothing sent to the AI" in out
    assert (TMP / "out" / "jobs.v1.jsonl.gz").read_bytes() == before


def test_ai_without_a_key_uses_the_rules_and_spends_nothing():
    code, out = runit("--ai")
    assert code == 0 and "no ANTHROPIC_API_KEY" in out and "spent $0" in out


def test_ai_is_not_sent_without_a_yes():
    common.env_value = lambda name: "test-key-not-real" if name == "ANTHROPIC_API_KEY" else ""
    try:
        code, out = runit("--ai")      # stdin is not a terminal in a test: no yes, so nothing is sent
        assert code == 0 and "not confirmed" in out
    finally:
        common.env_value = lambda name: ""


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


def test_ai_parse_with_a_faked_api_gives_the_same_tags():
    """--ai --yes with a faked Messages API: the estimate is printed first, every call is answered by the fake (nothing
    leaves this computer), and a "no" the AI missed but the rules found still makes the job jd_no."""
    BOARDS["aimock"] = [gh_job(9101, "Data Analyst", "Denver, CO", LONG + " We do not sponsor at this time."),
                        gh_job(9102, "Junior Data Scientist", "Boulder, CO", LONG + " International students on OPT are welcome to apply.")]
    LIST.append({"name": "Aldermoor Labs", "ats": "greenhouse", "slug": "aimock"})
    sent = []

    def fake_api(url, body, headers, timeout=120):
        assert url == "https://api.anthropic.com/v1/messages" and headers["x-api-key"] == "test-key-not-real"
        text = body["messages"][0]["content"]
        sent.append(text)
        parsed = {"summary": "Made up.", "posting_type": "job", "is_us_job": True, "function": "data_analytics", "function_also": "",
                  "seniority": "entry", "employment_type": "full_time", "workplace": "onsite",
                  "locations": [{"city": "Denver", "state": "CO", "country": "US"}], "remote_scope": None,
                  "exp_min": 1, "exp_max": None, "exp_text": "1+ year of experience with SQL and Python.",
                  "degree_min": "bachelor", "degree_preferred": "bachelor", "degree_or_equivalent": False, "student_required": False,
                  "majors": ["Statistics"], "skills_required": ["SQL", "Python"], "skills_preferred": [], "competencies": [],
                  "languages_required": [], "languages_preferred": [],
                  "salary": {"min": None, "max": None, "currency": None, "period": "unclear", "text": None, "pay_type": "unclear"},
                  "start_date": None, "grad_window": None, "application_deadline": None,
                  # the AI read "sponsors" in the first posting (wrongly): the rules' "no" must win
                  "sponsorship": {"stance": "sponsors" if "do not sponsor" in text else "not_mentioned", "quote": None},
                  "work_authorization": {"citizenship": "none_stated", "clearance": "none", "export_control": False,
                                         "export_license_by_nationality": False, "quote": None},
                  "opt_cpt_mentioned": "OPT" in text, "relocation": "not_mentioned"}
        return {"stop_reason": "end_turn", "content": [{"type": "text", "text": json.dumps(parsed)}],
                "usage": {"input_tokens": 1000, "output_tokens": 500}}

    common.env_value = lambda name: "test-key-not-real" if name == "ANTHROPIC_API_KEY" else ""
    old_post = common.post_json
    common.post_json = fake_api
    try:
        code, out = runit("--ai", "--yes", "--boards", "greenhouse:aimock")
    finally:
        common.env_value = lambda name: ""
        common.post_json = old_post
        LIST.pop()
    assert code == 0, out
    assert out.index("cost about") < out.index("AI parse: 2 parsed"), "the estimate comes before any call"
    assert len(sent) == 2
    got = {r["title"]: r for r in rows().values() if r["company"] == "Aldermoor Labs"}
    no, opt = got["Data Analyst"], got["Junior Data Scientist"]
    assert no["parse_source"] == "claude" and no["sponsor_status"] == "jd_no"
    assert no["sponsor_detail"]["rules_stricter"] == ["will_not_sponsor"]
    assert opt["parse_source"] == "claude" and opt["sponsor_detail"].get("opt") is True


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
    assert out[0]["location"] == "Austin, TX; Remote" and out[0]["posted"] == "2026-12-01"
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

if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
