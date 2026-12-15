"""Checks for find_boards.py and the Workday/SmartRecruiters throttle, with no network: python3 pipeline/test_find_boards.py

Every company here is invented; the boards' answers are faked."""
import json
import os
import sys
import tempfile
import threading
import time
from pathlib import Path

TMP = Path(tempfile.mkdtemp(prefix="oj-find-boards-test-"))
os.environ["OJ_PIPELINE_WORK"] = str(TMP / "work")
os.environ["OJ_PIPELINE_OUT"] = str(TMP / "out")
sys.path.insert(0, str(Path(__file__).parent))

import boards  # noqa: E402
import find_boards as fb  # noqa: E402


# ---------------------------------------------------------------- find_boards

def test_guesses_drop_legal_suffixes_and_try_joined_and_hyphenated():
    g = fb.guesses("FERNWICK ROBOTICS INC")
    assert "fernwickrobotics" in g and "fernwick-robotics" in g and "fernwick" in g, g
    assert all("inc" not in x for x in g)
    assert fb.guesses("QUILLON.COM SERVICES LLC")[0] == "quillonservices"
    assert "quillon" in fb.guesses("QUILLON.COM SERVICES LLC")
    assert "brightfield-services" in fb.guesses("BRIGHTFIELD SVCS LTD")
    assert len(fb.guesses("A VERY LONG COMPANY NAME WITH MANY WORDS HOLDINGS GROUP INTERNATIONAL CORP")) <= fb.MAX_GUESSES


def probe(**kw):
    return {"exists": True, "name": None, "jobs": 5, "us_jobs": 2, "sample": "", **kw}


def test_a_board_with_the_same_name_and_a_us_job_is_found():
    assert fb.verdict("FERNWICK ROBOTICS INC", probe(name="Fernwick Robotics"))[0] == "found"
    assert fb.verdict("FERNWICK ROBOTICS INC", probe(name="FernwickRobotics, Inc."))[0] == "found"


def test_a_board_of_another_company_is_not_taken():
    v = fb.verdict("MERCURA INC", probe(name="Mercura Systems Group"))
    assert v[0] == "review", v                       # starts the same: not sure
    assert fb.verdict("MERCURA INC", probe(name="Mercury Bank"))[0] == "none"
    assert fb.verdict("FERNWICK ROBOTICS INC", probe(name="Fernwick Robotics", us_jobs=0))[0] == "none"
    assert fb.verdict("FERNWICK ROBOTICS INC", {"exists": False})[0] == "none"
    assert fb.verdict("APEX LLC", probe(name="Apex"))[0] == "review"      # a common word is no proof


def test_a_board_without_a_name_needs_the_name_in_its_jobs():
    text = "About us: Fernwick Robotics builds warehouse robots."
    # a name only seen in job texts (Lever, Ashby) is a hint: always review, never found
    assert fb.verdict("FERNWICK ROBOTICS INC", probe(sample=text))[0] == "review"
    assert fb.verdict("FERNWICK ROBOTICS INC", probe(sample="We make bicycles."))[0] == "none"
    assert fb.verdict("ATLAS LLC", probe(sample="Atlas is hiring."))[0] == "review"


def test_nothing_left_to_look_for_is_not_an_error():
    import contextlib
    import io
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = fb.main(["--top", "0"])
    assert code == 0 and "没有需要找的公司" in buf.getvalue()


def test_asking_is_cached_and_a_failure_is_not_kept():
    calls = []

    def prober(ats, slug):
        calls.append((ats, slug))
        if slug == "boom":
            raise OSError("timeout")
        return probe(name="Fernwick Robotics")

    cache = fb.Cache(TMP / "cache1" / "probes.jsonl")
    assert fb.ask(cache, "greenhouse", "fernwick", prober)["exists"]
    fb.ask(cache, "greenhouse", "fernwick", prober)
    assert fb.ask(cache, "greenhouse", "boom", prober)["exists"] is False
    fb.ask(cache, "greenhouse", "boom", prober)
    assert calls == [("greenhouse", "fernwick"), ("greenhouse", "boom"), ("greenhouse", "boom")]
    assert fb.Cache(TMP / "cache1" / "probes.jsonl").get("greenhouse", "fernwick")["name"] == "Fernwick Robotics"


def test_results_split_into_found_review_and_missing():
    d = {"meta": {"uscis_years": ["2022"]}, "employers": {
        "fernwick robotics": {"display_name": "FERNWICK ROBOTICS INC", "top_states": ["TX", "CA"],
                              "approvals_by_year": {"2022": {"initial_approval": 40}}},
        "mercura": {"display_name": "MERCURA INC", "top_states": ["NY"], "approvals_by_year": {"2022": {"initial_approval": 30}}},
        "nobody": {"display_name": "NOBODY HOLDINGS LLC", "top_states": ["WA"], "approvals_by_year": {"2022": {"initial_approval": 20}}}}}

    def prober(ats, slug):
        if ats == "greenhouse" and slug == "fernwickrobotics":
            return probe(name="Fernwick Robotics")
        if ats == "greenhouse" and slug == "mercura":
            return probe(name="Mercura Systems Group")
        return {"exists": False, "name": None, "jobs": 0, "us_jobs": 0, "sample": ""}

    ranked = fb.rank_employers(d)
    assert [r[1] for r in ranked] == ["fernwick robotics", "mercura", "nobody"] and ranked[0][3] == 40
    found, review, missing = fb.build_results(ranked, fb.Cache(TMP / "cache2" / "probes.jsonl"), 3, prober, log=lambda *a, **k: None)
    assert [(f["name"], f["ats"], f["slug"], f["rank"]) for f in found] == [("Fernwick Robotics", "greenhouse", "fernwickrobotics", 1)]
    assert [r["slug"] for r in review] == ["mercura"]
    assert missing == [(3, "NOBODY HOLDINGS LLC", 20, "WA")]
    fb.write_results(found, review, missing, TMP / "out2")
    assert (TMP / "out2" / "missing.csv").read_text().splitlines() == ["rank,display_name,initial_approvals,top_states",
                                                                      "3,NOBODY HOLDINGS LLC,20,WA"]


def test_apply_adds_no_duplicates_and_keeps_the_blocks_sorted():
    cur = [{"name": "A", "ats": "ashby", "slug": "alpha"}, {"name": "B", "ats": "ashby", "slug": "zed"},
           {"name": "C", "ats": "greenhouse", "slug": "Beta"}, {"name": "D", "ats": "greenhouse", "slug": "beta2"},
           {"name": "E", "ats": "lever", "slug": "gamma"}]
    new = [{"name": "N1", "ats": "ashby", "slug": "mid"}, {"name": "N2", "ats": "greenhouse", "slug": "BETA"},   # already there
           {"name": "N3", "ats": "greenhouse", "slug": "aaa"}, {"name": "N4", "ats": "smartrecruiters", "slug": "sr1"},
           {"name": "N5", "ats": "ashby", "slug": "mid"}]                                                      # twice
    rows, added = fb.merge_boards(cur, new)
    assert added == 3
    assert [(b["ats"], b["slug"]) for b in rows] == [("ashby", "alpha"), ("ashby", "mid"), ("ashby", "zed"),
                                                      ("greenhouse", "Beta"), ("greenhouse", "aaa"), ("greenhouse", "beta2"),
                                                      ("lever", "gamma"), ("smartrecruiters", "sr1")]
    assert json.loads(fb.dump_boards(rows)) == rows
    real = json.loads((Path(__file__).parent / "boards.json").read_text())
    assert fb.dump_boards(real) == (Path(__file__).parent / "boards.json").read_text(), "boards.json keeps its layout"
    assert fb.merge_boards(real, [])[0] == real, "boards.json is already in this order"


def test_apply_file_refuses_an_unknown_system_and_writes_nothing():
    saved = fb.BOARDS
    fb.BOARDS = TMP / "boards.json"
    fb.BOARDS.write_text("[]")
    f = TMP / "extra.json"
    try:
        f.write_text(json.dumps([{"name": "N", "ats": "workdayy", "slug": "x"}]))
        assert fb.main(["--apply-file", str(f)]) == 2
        assert fb.BOARDS.read_text() == "[]"
        f.write_text(json.dumps([{"name": "N", "ats": "workday", "slug": "a/wd1/Site"}]))
        assert fb.main(["--apply-file", str(f)]) == 0
        assert "workday" in fb.BOARDS.read_text()
    finally:
        fb.BOARDS = saved


# ---------------------------------------------------------------- throttle

def test_the_throttle_key_is_the_host():
    assert boards.throttle_key("workday", "acme/wd5/AcmeCareers") == "acme.wd5.myworkdayjobs.com"
    assert boards.throttle_key("workday", "other/wd1/Site") == "other.wd1.myworkdayjobs.com"
    assert boards.throttle_key("smartrecruiters", "AcmeCo") == boards.throttle_key("smartrecruiters", "OtherCo") == "smartrecruiters"
    assert boards.throttle_key("greenhouse", "acme") == "greenhouse"


class FakeClock:
    """boards._wait on a clock that only moves when it sleeps: no real waiting, and every sleep is exact."""

    def __init__(self):
        self.now, self.slept = 1000.0, []

    def monotonic(self):
        return self.now

    def sleep(self, s):
        self.slept.append(s)
        self.now += s


def with_clock(fn):
    clock, real = FakeClock(), boards.time
    boards.time = clock
    boards._last.clear()
    boards._wd.update(gap=boards.WORKDAY_GLOBAL_GAP, until=0.0, last=0.0)
    try:
        fn(clock)
    finally:
        boards.time = real
        boards._last.clear()


def test_different_workday_hosts_only_share_the_global_gap():
    def run(clock):
        boards._wait("workday", "acme/wd5/AcmeCareers")
        boards._wait("workday", "other/wd1/Site")
        boards._wait("workday", "third/wd5/Site")
        # no per-host wait; only the shared Workday gap (WORKDAY_GLOBAL_GAP) between two requests
        assert clock.slept == [boards.WORKDAY_GLOBAL_GAP] * 2, clock.slept
    with_clock(run)


def test_one_workday_host_is_spaced_by_half_a_second():
    def run(clock):
        for _ in range(3):
            boards._wait("workday", "acme/wd5/AcmeCareers")
        assert clock.slept == [0.5, 0.5], clock.slept
        boards._wait("workday", "acme/wd5/OtherSite")       # the same host, another site of the same company
        assert len(clock.slept) == 3 and clock.slept[-1] == 0.5
    with_clock(run)


def test_smartrecruiters_companies_share_one_gap():
    def run(clock):
        boards._wait("smartrecruiters", "AcmeCo")
        boards._wait("smartrecruiters", "OtherCo")
        assert clock.slept == [0.5], clock.slept
    with_clock(run)


def test_at_most_six_workday_companies_are_read_at_once():
    now, peak, lock = [0], [0], threading.Lock()

    def fake(slug, known):
        with lock:
            now[0] += 1
            peak[0] = max(peak[0], now[0])
        time.sleep(0.05)
        with lock:
            now[0] -= 1
        return {}

    real = boards.fetch_workday
    boards.fetch_workday = fake
    try:
        ts = [threading.Thread(target=boards.fetch, args=("workday", f"t{i}/wd1/Site")) for i in range(14)]
        [t.start() for t in ts]
        [t.join() for t in ts]
    finally:
        boards.fetch_workday = real
    assert boards.WORKDAY_AT_ONCE == 6 and 1 < peak[0] <= 6, peak[0]


def test_workday_boards_are_submitted_last():
    order = []

    def fake_read_one(b, fresh_hours=20):
        order.append(b["ats"])
        return {"jobs": {}}, "read"

    real = boards.read_one
    boards.read_one = fake_read_one
    try:
        bs = [{"ats": "workday", "slug": "a/wd1/S"}, {"ats": "greenhouse", "slug": "g1"}, {"ats": "workday", "slug": "b/wd1/S"},
              {"ats": "lever", "slug": "l1"}]
        boards.read_all(bs, workers=1, log=lambda *a, **k: None)
    finally:
        boards.read_one = real
    assert order == ["greenhouse", "lever", "workday", "workday"], order


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
