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


def test_a_board_name_cannot_change_the_address():
    # boards.json is data: a name with a slash, a query or another host is refused before anything is requested
    for bad in ["../v1/x", "acme?x=1", "acme/jobs", "@evil.example.com", "", "a b", "#x"]:
        try:
            boards.fetch("greenhouse", bad)
        except ValueError:
            continue
        raise AssertionError(f"accepted {bad!r}")
    for ats in ["ashby", "lever", "smartrecruiters"]:
        try:
            boards.fetch(ats, "acme/jobs")
        except ValueError:
            continue
        raise AssertionError(f"accepted a slash on {ats}")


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
