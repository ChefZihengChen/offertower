"""Checks for the code rules build.py applies on top of the Claude parse (python3 pipeline/test_build.py).
Each case is a posting sentence an AI parse got wrong once."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import build  # noqa: E402
import sponsor  # noqa: E402


def years(exp_min, text):
    return build.years_of({"exp_min": exp_min, "exp_text": text})


def test_years():
    # not required -> 0, judged on the sentence that gives the years
    assert years(1, "1-3 years of relevant experience in footwear design preferred, but not required.") == 0
    assert years(None, "Previous experience in scheduling is helpful but not required.") == 0
    assert years(3, "Minimum 3 years of experience in a related role; experience within the art market is preferred but not required.") == 3
    # only preferred -> null; a preference inside parentheses does not count
    assert years(2, "Bachelor's degree or equivalent years of experience. 2+ years of relevant professional experience preferred.") is None
    assert years(5, "Minimum of five years of professional experience operating a treatment facility is desired.") is None
    assert years(8, "8+ years of relevant engineering experience (SOF, C5ISR, EW, aerospace, or defense systems preferred).") == 8
    assert years(0, "Previous experience as a license and title clerk or in a similar role is preferred.") is None
    # years offered in lieu of a degree -> 0
    assert years(2, "Bachelor's degree in computer science; OR 2+ years of professional experience in software development in lieu of a degree") == 0
    assert years(3, "Associate's degree (A.A.) or three+ years related experience or equivalent combination of training.") == 0
    assert years(4, "Bachelor's degree and 4 years of experience, or 8 years of experience without a degree.") == 4
    # 0 with no sentence behind it -> null; plain requirements stay
    assert years(0, None) is None
    assert years(0, "Financial services experience or applicable internship experience") is None
    assert years(0, "No prior sales experience required! Customer service experience is helpful.") == 0
    assert years(0, "0–3 years of experience in a manufacturing environment.") == 0
    assert years(3, "3+ years of experience in product management.") == 3
    assert years(1, "1+ year(s) of professional experience. Sales experience is preferred.") == 1


def test_level_and_degree():
    assert build.level_of("Product Analyst", {"seniority": "mid", "exp_min": 2, "exp_text": "2+ years of experience"}) == "junior"
    assert build.level_of("Software Engineer Intern", {"seniority": "internship", "exp_min": 0, "exp_text": "no experience needed"}) == "internship"
    no_edu = {"text": "We are hiring a coach. Must love fitness."}
    assert build.degree_of(no_edu, {"degree_min": "none"}) == "unclear"
    assert build.degree_of({"text": "Bachelor's degree preferred."}, {"degree_min": "none"}) == "none"
    assert build.degree_of({"text": "Currently pursuing a degree."}, {"degree_min": "none", "student_required": True}) == "unclear"
    assert build.EDUCATION.search("tuition and continuing education reimbursement") is None
    assert build.EDUCATION.search("High school diploma or GED required")


def test_pool_titles():
    assert build.POOL_TITLE.search("Cargado - Talent Network")
    assert build.POOL_TITLE.search("Opportunistic - General Application")
    assert not build.POOL_TITLE.search("American Sign Language Interpreter - Liberty, MO")


def test_export_license_is_a_caution():
    def status(wa):
        p = {"sponsorship": {"stance": "not_mentioned", "quote": None}, "work_authorization": dict(
            {"citizenship": "none_stated", "clearance": "none", "export_control": False, "export_license_by_nationality": False, "quote": "q"}, **wa)}
        return sponsor.status_for(p, None, None, "none", {})[0]
    assert status({"export_control": True, "export_license_by_nationality": True}) != "citizens_only"
    assert status({"export_control": True, "quote": "Export control laws require that applicants be U.S. persons."}) == "citizens_only"
    assert status({"export_control": True, "export_license_by_nationality": True, "citizenship": "citizen_or_permanent_resident"}) == "citizens_only"
    itar = "To conform to U.S. Government export regulations (ITAR), applicant must be a U.S. person or be eligible to obtain the required authorizations from the U.S. Department of State."
    assert status({"export_control": True, "export_license_by_nationality": True, "quote": itar}) == "citizens_only"


def test_level_exceptions():
    assert build.level_of("Maintenance Apprentice", {"seniority": "internship", "exp_min": 2, "exp_text": "2+ years of grounds experience."}) == "junior"
    assert build.level_of("Summer Analyst", {"seniority": "internship", "exp_min": None, "exp_text": None}) == "internship"
    assert build.level_of("Brand Event Consultant", {"seniority": "senior", "exp_min": 4, "exp_text": "4+ years of brand events experience."}) == "mid"
    assert build.level_of("Records Analyst", {"seniority": "senior", "exp_min": 5, "exp_text": "At least 5 years of experience required."}) == "senior"



def test_also():
    assert build.also_of({"function": "marketing", "function_also": "software_engineering, marketing, other, made_up"}) == ["software_engineering"]
    assert build.also_of({"function": "sales", "function_also": ""}) == []



def test_clearance_and_export_from_full_run():
    def status(wa, text):
        p = {"sponsorship": {"stance": "not_mentioned", "quote": None}, "work_authorization": dict(
            {"citizenship": "none_stated", "clearance": "none", "export_control": False, "export_license_by_nationality": False, "quote": None}, **wa)}
        return sponsor.status_for(p, None, None, "none", {}, text)
    kids = "All instructors must complete and pass a background check and state-specific clearances requirements in order to work with children."
    assert status({"clearance": "ability_to_obtain", "quote": kids}, "Teach STEM after school. " + kids)[0] != "citizens_only"
    secret = "Active Secret, Top Secret, TS/SCI clearance required, depending on position"
    assert status({"clearance": "required", "quote": secret}, secret)[0] == "citizens_only"
    tech = "This position requires access to information that is subject to U.S. export controls."
    st, detail = status({"export_control": True, "quote": tech}, tech)
    assert st != "citizens_only" and detail.get("export_license")
    person = "If this role is based in the United States, it requires access to export-controlled information that requires \"U.S. Person\" status."
    assert status({"export_control": True, "quote": person}, person)[0] == "citizens_only"


def test_product_titles():
    p = {"function": "program_project_management", "function_also": []}
    assert build.function_of("Technical Product Owner", p) == "product_management" and p["function_also"] == ["program_project_management"]
    assert build.function_of("Product Marketing Manager", {"function": "marketing"}) == "marketing"
    assert build.POOL_TITLE.search("Research, General Agents") is None


def test_rules_keep_leaves_out_jobs_abroad():
    """A job read only by the rules (no --ai) is judged on its title and board location."""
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
        assert not build.keep({"parsed": None, "title": title, "board_location": loc}), (title, loc)
    for title, loc in keep:
        assert build.keep({"parsed": None, "title": title, "board_location": loc}), (title, loc)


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
    st, detail = sponsor.status_for(None, sponsor.jd_signals("OPT candidates welcome."), None, "none", {})
    assert detail.get("opt") and detail.get("opt_quote") == "OPT candidates welcome."


def test_ai_and_rules_agree_or_the_stricter_wins():
    def parse(stance="not_mentioned", citizenship="none_stated", opt=True):
        return {"sponsorship": {"stance": stance, "quote": "AI quote" if stance != "not_mentioned" else None},
                "work_authorization": {"citizenship": citizenship, "clearance": "none", "export_control": False,
                                       "export_license_by_nationality": False, "quote": None},
                "opt_cpt_mentioned": opt}

    def status(p, text):
        return sponsor.status_for(p, sponsor.jd_signals(text), None, "none", {}, text)
    # the AI and the rules agree
    assert status(parse("sponsors"), "We will sponsor H-1B visas.")[0] == "jd_yes"
    assert status(parse("will_not_sponsor"), "We are unable to sponsor visas.")[0] == "jd_no"
    # the rules found a "no" the AI missed: "no" stands, with the rules' sentence
    st, d = status(parse("sponsors"), "We do not sponsor at this time.")
    assert st == "jd_no" and d["jd_quote"] == "We do not sponsor at this time." and d["rules_stricter"] == ["will_not_sponsor"]
    # the rules found a citizens-only sentence the AI missed
    st, d = status(parse(), "This position is open to U.S. citizens and permanent residents only.")
    assert st == "citizens_only" and d["rules_stricter"] == ["citizens_only"]
    # "sponsors" from the rules alone does not stand against an AI that read nothing of the kind
    assert status(parse(), "We will sponsor H-1B visas.")[0] == "no_record"
    # the AI's own stricter reading is kept
    assert status(parse(citizenship="us_citizen"), "We will sponsor H-1B visas.")[0] == "citizens_only"
    # the OPT/CPT tag: rules find it welcome, the AI saw OPT or CPT mentioned
    assert status(parse(opt=True), "OPT candidates are welcome.")[1].get("opt") is True
    assert "opt" not in status(parse(opt=False), "OPT candidates are welcome.")[1]
    assert "rules_stricter" not in status(parse("sponsors"), "We will sponsor H-1B visas.")[1]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
