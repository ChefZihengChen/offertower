"""Checks for build.py and sponsor.py: which jobs are kept, and the sponsorship status read from JD sentences
(python3 pipeline/test_build.py). Every posting sentence here is invented or generic."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import build  # noqa: E402
import sponsor  # noqa: E402


def test_rules_keep_leaves_out_jobs_abroad():
    """A job is judged on its title and board location."""
    out = [("Software Engineer - Costa Rica", "Remote"), ("Software Engineer", "San José, Costa Rica"),
           ("Engineer", "Heredia, Costa Rica / Remote"), ("Data Analyst", "Dublin, Ireland"), ("Analyst", "Toronto, CA"),
           ("Data Analyst", "Vancouver, BC"), ("Analyst", "Barcelona; Remote"), ("Engineer", "Guatemala City"),
           ("Engineer", "Manila, Philippines; Remote"), ("Engineer", "Tel Aviv - IL"), ("Engineer", "Berlin, DE"),
           ("Analyst", "Tbilisi, Georgia"), ("Spanish Bilingual Rep - Mexico", "Remote"),
           ("Account Executive, LATAM", "Remote"), ("Engineer", "Lausanne, Switzerland")]
    keep = [("Software Engineer", "San Jose, CA"), ("Data Analyst", "Dublin, CA"), ("Data Analyst", "Vancouver, WA"),
            ("Analyst", "Remote - US or Canada"), ("Analyst", "Remote"), ("Analyst", ""), ("Analyst", "Albuquerque, New Mexico"),
            ("Engineer", "San Juan, Puerto Rico"), ("Analyst (US)", "Remote"), ("Campus Recruiter", "Remote"),
            ("Analyst", "New York City; London"), ("Analyst", "Atlanta, Georgia"), ("Analyst", "Indianapolis, Indiana"),
            ("Bilingual Spanish Support", "Austin, TX"), ("Product Manager, India Growth", "San Francisco, CA"),
            ("Engineer", "Remote, United States"), ("Analyst", "Lima, OH")]
    for title, loc in out:
        assert not build.keep({"title": title, "board_location": loc}), (title, loc)
    for title, loc in keep:
        assert build.keep({"title": title, "board_location": loc}), (title, loc)


def test_jd_sponsorship_sentences():
    """The rules' reading of work-authorization sentences (the web app reads pasted jobs with the same cases:
    web/scripts/sponsor-rules.test.mjs)."""
    import json
    for c in json.loads((Path(__file__).parent / "test_sponsor_cases.json").read_text(encoding="utf-8")):
        got = sponsor.jd_signals(c["text"])
        assert got["citizens_only"] == c.get("citizens", False), (c, got)
        if "stance" in c:
            assert got["stance"] == c["stance"], (c, got)
        assert got["opt"] == c.get("opt", False), (c, got)
    st, detail = sponsor.status_for(sponsor.jd_signals("OPT candidates welcome."), None, "none", {})
    assert detail.get("opt") and detail.get("opt_quote") == "OPT candidates welcome."


def test_status_is_read_from_the_jd_by_rules():
    def status(text):
        return sponsor.status_for(sponsor.jd_signals(text), None, "none", {})
    assert status("We will sponsor H-1B visas.")[0] == "jd_yes"
    st, d = status("We do not sponsor at this time.")
    assert st == "jd_no" and d["jd_quote"] == "We do not sponsor at this time." and d["jd_read_by"] == "rules"
    assert status("This position is open to U.S. citizens and permanent residents only.")[0] == "citizens_only"
    assert status("Nothing about work authorization here.")[0] == "no_record"
    assert status("OPT candidates are welcome.")[1].get("opt") is True


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
