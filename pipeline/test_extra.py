"""Checks for the optional outside job data (extra.py and its part of run.py): python3 pipeline/test_extra.py

Every company, posting and address here is invented, and nothing goes on the internet: the job boards' answers are faked
(common.get_json) and the two files the web app's reader would leave in pipeline/.work/extra/ are written by the tests."""
import contextlib
import datetime
import gzip
import io
import json
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path

TMP = Path(tempfile.mkdtemp(prefix="oj-extra-test-"))
os.environ["OJ_PIPELINE_WORK"] = str(TMP / "work")
os.environ["OJ_PIPELINE_OUT"] = str(TMP / "out")
sys.path.insert(0, str(Path(__file__).parent))
import common  # noqa: E402

import extra  # noqa: E402
import run  # noqa: E402

REAL_CONFIG = json.load(open(Path(__file__).parent / "extra_sources.json", encoding="utf-8"))

LONG = ("You will help our customers understand their data. Requirements: a bachelor's degree in Computer Science, "
        "Statistics or a related field; 1+ year of experience with SQL and Python. ") * 3

WD_HOST, WD_SITE = "brindlemoor.wd5.myworkdayjobs.com", "BMExternal"
WD_BOARD = f"workday:brindlemoor/wd5/{WD_SITE}"
SELF_BOARD = "selfhosted:glassfern"
CONFIG = {"max_age_days": 3, "new_within_days": 30, "skip_title": REAL_CONFIG["skip_title"], "companies": [
    {"name": "Brindlemoor Systems", "source": "workday", "board": WD_BOARD, "host": WD_HOST, "site": WD_SITE},
    {"name": "Glassfern Labs", "source": "selfhosted", "board": SELF_BOARD, "host": "careers.glassfern.example"},
    {"name": "Lumenfield Analytics", "source": "selfhosted", "board": "selfhosted:lumenfield", "host": "jobs.lumenfield.example"}]}

OWN = {}   # greenhouse slug -> jobs


def fake_get_json(url, timeout=60, etag=None):
    slug = url.split("/boards/")[1].split("/")[0]
    if slug not in OWN:
        raise OSError("board down")
    return {"jobs": OWN[slug]}, None


def no_post(*a, **k):
    raise AssertionError("an unexpected POST")


common.get_json = fake_get_json
common.post_json = no_post


def gh_job(id_, title, place, text=LONG):
    return {"id": id_, "title": title, "location": {"name": place}, "absolute_url": f"https://boards.example/{id_}",
            "content": f"<p>{text}</p>", "first_published": "2026-01-10T00:00:00Z"}


def now_minus(days=0, hours=0):
    t = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=days, hours=hours)
    return t.isoformat().replace("+00:00", "Z")


def wd_row(req, title="Data Analyst", place="Austin, TX", posted="2026-12-10", text=LONG, board=WD_BOARD, locale=""):
    return {"board": board, "id": f"ignored-{req}", "company": "whatever", "title": title, "location": place,
            "url": f"https://{WD_HOST}/{locale}{WD_SITE}/job/Austin-TX/{title.replace(' ', '-')}_{req}", "posted": posted, "text": text}


def self_row(id_, title="Data Analyst", place="Austin, TX", posted="2026-12-10", text=LONG):
    return {"board": SELF_BOARD, "id": id_, "company": "x", "title": title, "location": place,
            "url": f"https://careers.glassfern.example/jobs/{id_}", "posted": posted, "text": text}


def reset():
    for d in (common.WORK, common.OUT):
        shutil.rmtree(d, ignore_errors=True)
    OWN.clear()
    (TMP / "extra_sources.json").write_text(json.dumps(CONFIG))


def put_extra(rows, meta=None, raw=None):
    d = common.WORK / "extra"
    d.mkdir(parents=True, exist_ok=True)
    if raw is not None:
        (d / "jobs.jsonl.gz").write_bytes(raw)
    else:
        with gzip.open(d / "jobs.jsonl.gz", "wt", encoding="utf-8") as f:
            for r in rows:
                f.write((r if isinstance(r, str) else json.dumps(r)) + "\n")
    if meta is None:
        counts = {}
        for r in rows:
            if isinstance(r, dict) and isinstance(r.get("board"), str):
                counts[r["board"]] = counts.get(r["board"], 0) + 1
        meta = {"on": True, "generated_at": now_minus(hours=2), "checked_at": now_minus(hours=1), "boards": counts}
    (d / "meta.json").write_text(meta if isinstance(meta, str) else json.dumps(meta))


def runit(*boards_):
    f = TMP / "boards.json"
    f.write_text(json.dumps([{"name": "Lumenfield Analytics", "ats": "greenhouse", "slug": "lumenfield"}]))
    old = common.PIPE
    common.PIPE = TMP
    try:
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = run.main(["--fresh-hours", "0", "--workers", "2", *boards_])
        return code, buf.getvalue()
    finally:
        common.PIPE = old


def rows():
    with gzip.open(common.OUT / "jobs.v1.jsonl.gz", "rt") as f:
        return {r["group_key"]: r for r in map(json.loads, f)}


BM = "brindlemoor systems|data analyst"
GF = "glassfern labs|data analyst"
LF = "lumenfield analytics|data analyst"


def test_no_meta_is_exactly_the_old_behaviour():
    reset()
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    code, out = runit()
    assert code == 0 and "outside job data" not in out
    r = rows()
    assert set(r) == {LF}
    assert r[LF]["source"] is None and r[LF]["source_date"] is None
    assert r[LF]["job_key"] == "greenhouse:lumenfield:1"
    s, enums = run.schema()
    assert run.problems(r[LF], s, enums) == []
    # a stapply row of the last output is carried over untouched, closed or not, when there is no meta.json
    prev = dict(r[LF], group_key=BM, job_key=f"{WD_BOARD}:x1", job_keys=[f"{WD_BOARD}:x1"], source="stapply",
                source_date="2026-12-01", company="Brindlemoor Systems")
    common.write_jsonl_gz(common.OUT / "jobs.v1.jsonl.gz", list(r.values()) + [prev])
    code, out = runit()
    r2 = rows()
    assert r2[BM]["status"] == "open" and r2[BM]["source"] == "stapply" and r2[BM]["source_date"] == "2026-12-01"
    assert r2[BM] == prev, "a carried row is written back whole, every field as it was"
    assert r2[LF]["job_key"] == "greenhouse:lumenfield:1"


def test_fresh_data_is_merged_with_keys_in_the_own_format():
    reset()
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    put_extra([wd_row("R100", locale="en-US/"), wd_row("R101", "Product Analyst"), self_row("g-7")])
    code, out = runit()
    assert code == 0 and "outside job data" in out, out
    r = rows()
    assert set(r) == {LF, BM, "brindlemoor systems|product analyst", GF}
    a = r[BM]
    # the same name our own Workday reader gives: workday:<tenant>/<wdN>/<site>:<last part of the address>
    assert a["job_key"] == f"{WD_BOARD}:Data-Analyst_R100" and a["ats"] == "workday"
    assert a["source"] == "stapply" and a["source_date"] == extra.parse_time(json.load(open(common.WORK / "extra" / "meta.json"))["generated_at"]).date().isoformat()
    assert a["company"] == "Brindlemoor Systems" and a["posted"] == "2026-12-10" and a["status"] == "open"
    assert r[GF]["job_key"] == f"{SELF_BOARD}:g-7" and r[GF]["ats"] == "selfhosted"
    assert r[LF]["source"] is None and r[LF]["source_date"] is None
    s, enums = run.schema()
    for x in r.values():
        assert run.problems(x, s, enums) == [], run.problems(x, s, enums)


def test_a_job_without_a_date_has_no_posted():
    reset()
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    put_extra([self_row("g-1", posted=None)])
    runit()
    assert rows()[GF]["posted"] is None


def test_off_drops_what_came_from_there_and_does_not_bring_it_back():
    reset()
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    put_extra([wd_row("R100"), self_row("g-1")])
    runit()
    assert BM in rows() and GF in rows()
    # the switch is turned off (the app writes this and deletes the data file), run.py is run by hand
    (common.WORK / "extra" / "jobs.jsonl.gz").unlink()
    (common.WORK / "extra" / "meta.json").write_text(json.dumps({"on": False}))
    code, out = runit()
    assert code == 0 and set(rows()) == {LF}, rows().keys()
    # and again, even with the data file still lying there
    put_extra([wd_row("R100")], meta={"on": False})
    runit()
    assert set(rows()) == {LF}


def test_on_without_new_data_closes_nothing():
    """The switch is on, but the data is old (nothing new came): every job from it stays open, exit code 0."""
    reset()
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    put_extra([wd_row("R100"), self_row("g-1")])
    runit()
    before = {k: v for k, v in rows().items()}
    # the data is 4 days old, and it has no job of Brindlemoor any more
    put_extra([self_row("g-1")], meta={"on": True, "generated_at": now_minus(days=4), "checked_at": now_minus(hours=1),
                                       "boards": {SELF_BOARD: 1}})
    code, out = runit()
    assert code == 0 and "not used this time" in out and "more than 3 days old" in out, out
    r = rows()
    assert r[BM]["status"] == "open" and r[GF]["status"] == "open"
    assert r[BM]["source_date"] == before[BM]["source_date"]
    # a stale file brings nothing new either
    put_extra([self_row("g-1"), self_row("g-2", "Data Engineer")], meta={"on": True, "generated_at": now_minus(days=5),
                                                                          "checked_at": now_minus(hours=1), "boards": {SELF_BOARD: 2}})
    runit()
    assert "glassfern labs|data engineer" not in rows()


def test_a_damaged_file_never_stops_the_refresh_or_closes_anything():
    reset()
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    put_extra([wd_row("R100"), self_row("g-1")])
    runit()
    good = (common.WORK / "extra" / "jobs.jsonl.gz").read_bytes()
    meta_good = (common.WORK / "extra" / "meta.json").read_text()
    cases = {"not gzip": b"this is not a gzip file", "cut short": good[:max(20, len(good) // 2)], "empty": b""}
    for name, raw in cases.items():
        put_extra([], meta=meta_good, raw=raw)
        code, out = runit()
        assert code == 0 and "not used this time" in out, (name, out)
        r = rows()
        assert r[BM]["status"] == "open" and r[GF]["status"] == "open", name
    for name, meta in {"bad json": "{not json", "not an object": "[1]", "on is a string": {"on": "yes"},
                       "no date": {"on": True, "boards": {}}, "future": {"on": True, "generated_at": "2999-01-01T00:00:00Z", "boards": {}},
                       "boards not a map": {"on": True, "generated_at": now_minus(hours=1), "boards": [1]}}.items():
        put_extra([], meta=meta, raw=good)
        code, out = runit()
        assert code == 0, (name, out)
        assert rows()[BM]["status"] == "open" and rows()[GF]["status"] == "open", name
    # extra_sources.json missing: same
    (TMP / "extra_sources.json").unlink()
    put_extra([], meta=meta_good, raw=good)
    code, out = runit()
    assert code == 0 and rows()[BM]["status"] == "open"
    (TMP / "extra_sources.json").write_text(json.dumps(CONFIG))


def test_a_whole_company_vanishing_is_not_closing_but_one_job_vanishing_is():
    reset()
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    put_extra([wd_row("R100"), wd_row("R101", "Product Analyst"), self_row("g-1")])
    runit()
    # Glassfern is gone from the data (its source failed), Brindlemoor still has rows but not R101
    put_extra([wd_row("R100")], meta={"on": True, "generated_at": now_minus(hours=1), "checked_at": now_minus(hours=1),
                                      "boards": {WD_BOARD: 5}})
    code, out = runit()
    r = rows()
    assert r[GF]["status"] == "open", "a company missing from the data is not read, so not closed"
    assert r[BM]["status"] == "open"
    assert r["brindlemoor systems|product analyst"]["status"] == "closed"
    assert r["brindlemoor systems|product analyst"]["closed_on"] == datetime.date.today().isoformat()
    # a company with a zero count is the same as a missing one
    put_extra([], meta={"on": True, "generated_at": now_minus(hours=1), "checked_at": now_minus(hours=1),
                        "boards": {WD_BOARD: 0}})
    runit()
    assert rows()[BM]["status"] == "open"


def test_a_job_older_than_30_days_that_is_still_in_the_data_stays_open():
    reset()
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    put_extra([self_row("g-1", posted="2026-01-02")])
    runit()
    assert rows()[GF]["status"] == "open" and rows()[GF]["posted"] == "2026-01-02"
    runit()
    assert rows()[GF]["status"] == "open"


def test_a_job_read_by_this_program_wins_and_keeps_the_key_cards_point_at():
    reset()
    OWN["lumenfield"] = []
    put_extra([{"board": "selfhosted:lumenfield", "id": "L-1", "company": "x", "title": "Data Analyst", "location": "Chicago, IL",
                "url": "https://jobs.lumenfield.example/L-1", "posted": "2026-12-01", "text": LONG + " outside words"}])
    runit()
    first = rows()[LF]
    assert first["source"] == "stapply" and first["job_key"] == "selfhosted:lumenfield:L-1"
    # now its own board lists the same job (same company, same title)
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL", text=LONG + " board words")]
    runit()
    r = rows()[LF]
    assert r["source"] is None and r["source_date"] is None
    assert r["url"] == "https://boards.example/1" and "board words" in r["jd_text"] and "outside words" not in r["jd_text"]
    assert r["posted"] == "2026-01-10"
    assert r["job_key"] == "selfhosted:lumenfield:L-1", "the key cards point at stays"
    assert r["job_keys"][0] == "selfhosted:lumenfield:L-1" and "greenhouse:lumenfield:1" in r["job_keys"]
    assert r["first_seen"] == first["first_seen"]
    # and again: still its own, still that key
    runit()
    r = rows()[LF]
    assert r["source"] is None and r["job_key"] == "selfhosted:lumenfield:L-1"


def test_group_prefers_its_own_posting_whatever_the_order():
    own = {"job_key": "greenhouse:a:1", "board_id": "greenhouse:a", "company": "Acme", "title": "Data Analyst", "location": "Austin, TX",
           "url": "https://own.example/1", "posted": "2026-02-01", "ats": "greenhouse", "text": "own text", "meta": {},
           "group_key": common.group_key("Acme", "Data Analyst")}
    out = dict(own, job_key="x:y:2", url="https://outside.example/2", posted="2026-12-01", text="outside text", ats="x",
               location="Dallas, TX", source="stapply", source_date="2026-12-14")
    for order in ([own, out], [out, own]):
        (g,) = run.group(order, {})
        assert g["url"] == own["url"] and g["text"] == "own text" and g["posted"] == "2026-02-01" and g["source"] is None
        assert g["location"] == "Austin, TX" and g["ats"] == "greenhouse"
    (g,) = run.group([out], {})
    assert g["source"] == "stapply" and g["source_date"] == "2026-12-14"
    # an old key stays in front
    (g,) = run.group([own, out], {own["group_key"]: {"job_key": "x:y:2"}})
    assert g["job_keys"][0] == "x:y:2"


def test_the_same_job_under_two_spellings_of_the_company_is_one_job_with_the_boards_words():
    own = {"job_key": "greenhouse:a:1", "board_id": "greenhouse:a", "company": "Acme, Inc.", "title": "Data Analyst",
           "location": "Austin, TX", "url": "https://own.example/1", "posted": None, "ats": "greenhouse", "text": "own text",
           "meta": {}, "group_key": common.group_key("Acme, Inc.", "Data Analyst")}
    out = dict(own, job_key="x:y:2", company="Acme", url="https://outside.example/2", text="outside text", ats="x",
               source="stapply", source_date="2026-12-14", group_key=common.group_key("Acme", "Data Analyst"))
    for order in ([own, out], [out, own]):
        for prev in ({}, {out["group_key"]: {"job_key": "x:y:2"}}):
            gs = run.group(order, prev)
            assert len(gs) == 1, gs
            g = gs[0]
            assert g["source"] is None and g["url"] == own["url"] and g["text"] == "own text" and g["company"] == "Acme, Inc."
            if prev:
                assert g["job_keys"][0] == "x:y:2" and g["group_key"] == out["group_key"]


def test_a_job_from_own_board_is_not_turned_into_outside_data_when_its_board_is_not_read():
    reset()
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    runit()
    assert rows()[LF]["source"] is None
    put_extra([{"board": "selfhosted:lumenfield", "id": "L-1", "company": "x", "title": "Data Analyst", "location": "Chicago, IL",
                "url": "https://jobs.lumenfield.example/L-1", "posted": None, "text": LONG}])
    OWN.clear()                                    # its own board is down today
    runit()
    r = rows()[LF]
    assert r["source"] is None and r["job_key"] == "greenhouse:lumenfield:1" and r["status"] == "open"


def test_bad_rows_are_skipped_and_counted_and_the_good_ones_still_come():
    reset()
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    good = self_row("g-1")
    bad = [
        dict(good, id="b1", url="http://careers.glassfern.example/jobs/b1"),                  # not https
        dict(good, id="b2", url="https://evil.example/jobs/b2"),                              # host not the company's
        dict(good, id="b3", url="https://careers.glassfern.example.evil.example/jobs/b3"),    # host only starts right
        dict(good, id="b4", url="https://user" + "@careers.glassfern.example/jobs/b4"),            # user name in the address
        dict(good, id="b5", title=5), dict(good, id="b6", text=None), dict(good, id="b7", posted="yesterday"),
        dict(good, id="b8", posted=20261201), dict(good, id=None), dict(good, id=["x"]),
        dict(good, id="b9", board="selfhosted:nobody"), dict(good, id="b10", location=["Austin, TX"]),
        dict(good, id="b11", title="Senior Data Analyst"),                                      # not for us
        dict(good, id="b13", text="too short"),
        wd_row("R1", locale="") | {"url": f"https://{WD_HOST}/OtherSite/job/Austin-TX/Data-Analyst_R1"},   # another Workday site
        wd_row("R2") | {"url": f"https://{WD_HOST}.evil.example/{WD_SITE}/job/x/Data-Analyst_R2"},
        [1, 2, 3], "just a string", 7, None,
        "{truncated json", "",
        dict(good, id="long", text="x" * 500_000),                                            # a line over the limit
    ]
    put_extra([good] + bad + [dict(good)], meta={"on": True, "generated_at": now_minus(hours=1), "checked_at": now_minus(hours=1),
                                                   "boards": {SELF_BOARD: 9, WD_BOARD: 9}})
    code, out = runit()
    assert code == 0, out
    r = rows()
    assert GF in r and r[GF]["job_key"] == f"{SELF_BOARD}:g-1"
    assert sum(1 for x in r.values() if x["source"] == "stapply") == 1, [x["job_key"] for x in r.values()]
    old, common.PIPE = common.PIPE, TMP
    try:
        res = extra.load()
    finally:
        common.PIPE = old
    assert res.state == "ok" and len(res.jobs) == 1
    assert sum(res.skipped.values()) >= 20, res.skipped
    assert res.skipped["duplicate"] == 1 and res.skipped["line too long"] == 1
    assert "left out" in out


def test_a_city_without_a_state_is_a_us_place_but_a_place_abroad_is_still_left_out():
    reset()
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    put_extra([self_row("g-1", place="Cupertino"), self_row("g-2", "Data Engineer", place="Berlin, Germany"),
               self_row("g-3", "Data Scientist", place="")])
    runit()
    r = rows()
    assert GF in r and "glassfern labs|data engineer" not in r and "glassfern labs|data scientist" in r


def test_texts_keep_the_existing_length_limits():
    reset()
    OWN["lumenfield"] = [gh_job(1, "Data Analyst", "Chicago, IL")]
    put_extra([self_row("g-1", text="a b " * 40_000, place="Austin, TX" + " " * 3000)])
    runit()
    r = rows()[GF]
    assert len(r["jd_text"]) <= 16000 and len(r["board_location"]) <= 1000


def test_skip_title_never_blocks_more_than_title_ok():
    skip = re.compile(REAL_CONFIG["skip_title"], re.I)
    words = [w for w in re.split(r"\|", REAL_CONFIG["skip_title"].strip("\\b()")) if w]
    titles = ["Senior Software Engineer", "Sr. Data Analyst", "Staff Engineer", "Principal Scientist", "Engineering Manager",
              "Director of Data", "VP, Finance", "Lead Designer", "Software Engineer III", "Warehouse Associate", "Retail Cashier",
              "Delivery Driver", "Registered Nurse", "Electrician", "Store Team Member", "Technician, Field Service",
              "Data Analyst", "Software Engineer, New Grad", "Product Analyst Intern", "Research Scientist", "Machine Learning Engineer",
              "University Recruiter", "Account Executive", "Financial Analyst II", "Software Engineer L5", "Associate Product Manager"]
    for w in words:
        w = w.replace(r"\w*", "x").replace("l[4-9]", "l5").replace("level [2-9]", "level 3")
        titles += [f"{w} Analyst", f"Analyst, {w}"]
    blocked = 0
    for t in titles:
        if skip.search(t):
            blocked += 1
            assert common.title_ok(t), f"skip_title blocks {t!r} but title_ok does not"
    assert blocked > 30
    assert not skip.search("Data Analyst") and not skip.search("Software Engineer, New Grad")


def test_every_company_in_the_real_list_is_well_formed():
    seen = set()
    for c in REAL_CONFIG["companies"]:
        assert c["board"] not in seen
        seen.add(c["board"])
        assert c["board"].startswith(c["source"] + ":")
        assert re.fullmatch(r"[a-z0-9.-]+", c["host"])
        if c["source"] == "workday":
            tenant, wd, site = c["board"].split(":", 1)[1].split("/")
            assert c["host"] == f"{tenant}.{wd}.myworkdayjobs.com" and c["site"] == site
            assert run.boards_mod.workday_parts(c["board"].split(":", 1)[1])[0] == f"https://{c['host']}"
    assert {"amazon", "google", "apple", "meta", "tesla", "tiktok"} <= {c["source"] for c in REAL_CONFIG["companies"]}
    assert len(REAL_CONFIG["companies"]) >= 40


def test_company_names_are_shown_to_people_so_they_have_no_bracket_notes_and_still_match_filings():
    import sponsor
    d = sponsor.load_employers()
    by = sponsor.index_first(d["employers"])
    names = [c["name"] for c in REAL_CONFIG["companies"]]
    for n in names:
        assert "(" not in n and ")" not in n, n
    matched = [n for n in names if sponsor.match_employer(n, d["employers"], d["aliases"], by)[0]]
    assert len(matched) >= 48, [n for n in names if n not in matched]      # all 48 matched when this was written
    assert sponsor.match_employer("CVS Health", d["employers"], d["aliases"], by)[0] == "cvs pharmacy"


NEW_ALIASES = ("amazon com", "dxc technology", "citi")      # added for the list; the first two were only "stripped" guesses


def test_every_company_in_the_list_is_tied_to_its_filing_by_a_certain_match():
    """A "stripped" match shows as "possible match, check" and ranks as no record, which is wrong for Amazon (23,000
    approvals). Each name in the list must be exact, dba, manual or verified (labels.ts TRUSTED_MATCH)."""
    import sponsor
    d = sponsor.load_employers()
    by = sponsor.index_first(d["employers"])
    for c in REAL_CONFIG["companies"]:
        eid, method = sponsor.match_employer(c["name"], d["employers"], d["aliases"], by)
        assert eid and method in ("manual", "exact", "dba", "verified"), (c["name"], eid, method)
    eid, method = sponsor.match_employer("Amazon.com", d["employers"], d["aliases"], by)
    assert d["employers"][eid]["display_name"] == "AMAZON.COM SERVICES LLC" and d["employers"][eid]["recent_approvals"] > 10000


def test_the_new_aliases_change_no_company_outside_the_list():
    import sponsor
    d = sponsor.load_employers()
    by = sponsor.index_first(d["employers"])
    names = {b["name"] for b in json.load(open(Path(__file__).parent / "boards.json", encoding="utf-8"))}
    names |= {c["name"] for c in REAL_CONFIG["companies"]} | set(sponsor.MANUAL) | {"Amazon", "Amazon Web Services", "Citi Bank", "Citigroup"}
    listed = {sponsor.norm_name(c["name"]) for c in REAL_CONFIG["companies"]}
    for k in NEW_ALIASES:
        assert k in sponsor.MANUAL and k in listed, k
    after = {n: sponsor.match_employer(n, d["employers"], d["aliases"], by) for n in names}
    full = sponsor.MANUAL
    sponsor.MANUAL = {k: v for k, v in full.items() if k not in NEW_ALIASES}
    try:
        before = {n: sponsor.match_employer(n, d["employers"], d["aliases"], by) for n in names}
    finally:
        sponsor.MANUAL = full
    changed = [n for n in names if before[n] != after[n]]
    assert changed, "the new aliases changed nothing"
    for n in changed:
        assert sponsor.norm_name(n) in NEW_ALIASES, (n, before[n], after[n])
    assert len(names) > 1000


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
