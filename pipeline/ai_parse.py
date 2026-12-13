"""Optional: break JDs into structured fields with Claude, on the user's own API key (run.py --ai).

Without --ai the pipeline reads every JD with the free rules in rough.py. With --ai, the jobs not parsed yet are
counted and priced first (estimate); nothing is sent until the user says yes (or passes --yes). One request per
distinct job; structured outputs make the answer valid JSON. Results are kept in pipeline/.work/parsed.jsonl.gz, so
a job is paid for once: a later run parses only new jobs and jobs whose text changed.

The model is Claude Haiku by default (JD_MODEL in .env.local to change it), thinking off and effort low (pure
extraction), the fixed instructions cached. Prices in PRICE are list prices when this was written and may change;
the estimate says so.
"""
import concurrent.futures as cf
import json
import os
import time
import urllib.error

import common

MODEL = common.env_value("JD_MODEL") or "claude-haiku-5-5"
PRICE = {"claude-haiku-5-5": (0.10, 0.50), "claude-sonnet-5-5": (2.0, 10.0), "claude-opus-5-5": (4.0, 20.0)}  # $/M in, out (2026-11)
PARSE_VERSION = "jd-v4.2"
MAX_TEXT = 16000            # characters of JD sent; longer texts are cut (the tail is almost always benefits and EEO text)
PARSED = common.WORK / "parsed.jsonl.gz"

FUNCTIONS = ["software_engineering", "data_analytics", "data_science_ml", "research_science", "product_management",
             "design", "user_research", "marketing", "sales", "customer_success", "solutions_engineering", "operations",
             "program_project_management", "finance_accounting", "consulting", "people_hr", "legal_compliance",
             "hardware_engineering", "civil_engineering", "supply_chain_logistics", "healthcare_clinical", "life_sciences", "it_security",
             "communications_content", "education_training", "other"]
DEGREES = ["none", "high_school", "associate", "bachelor", "master", "phd", "unclear"]


def nullable(t):
    return {"type": [t, "null"]}


STR_LIST = {"type": "array", "items": {"type": "string"}}

SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "summary": {"type": "string"},
        "posting_type": {"type": "string", "enum": ["job", "talent_pool", "gig"]},
        "is_us_job": {"type": "boolean"},
        "function": {"type": "string", "enum": FUNCTIONS},
        "function_also": {"type": "string"},   # comma-separated names, checked in build.py: a list or an enum here makes the grammar too large
        "seniority": {"type": "string", "enum": ["internship", "entry", "junior", "mid", "senior", "unclear"]},
        "employment_type": {"type": "string", "enum": ["full_time", "part_time", "contract", "internship", "temporary", "unclear"]},
        "workplace": {"type": "string", "enum": ["onsite", "hybrid", "remote", "unclear"]},
        "locations": {"type": "array", "items": {
            "type": "object", "additionalProperties": False,
            "properties": {"city": nullable("string"), "state": nullable("string"), "country": {"type": "string"}},
            "required": ["city", "state", "country"]}},
        "remote_scope": nullable("string"),
        "exp_min": nullable("number"),
        "exp_max": nullable("number"),
        "exp_text": nullable("string"),
        "degree_min": {"type": "string", "enum": DEGREES},
        "degree_preferred": {"type": "string", "enum": DEGREES},
        "degree_or_equivalent": {"type": "boolean"},
        "student_required": {"type": "boolean"},
        "majors": STR_LIST,
        "skills_required": STR_LIST,
        "skills_preferred": STR_LIST,
        "competencies": STR_LIST,
        "languages_required": STR_LIST,
        "languages_preferred": STR_LIST,
        "salary": {"type": "object", "additionalProperties": False,
                   "properties": {"min": nullable("number"), "max": nullable("number"), "currency": nullable("string"),
                                  "period": {"type": "string", "enum": ["year", "hour", "month", "week", "unclear"]},
                                  "text": nullable("string"),
                                  "pay_type": {"type": "string", "enum": ["base", "ote", "per_task", "unclear"]}},
                   "required": ["min", "max", "currency", "period", "text", "pay_type"]},
        "start_date": nullable("string"),
        "grad_window": nullable("string"),
        "application_deadline": nullable("string"),
        "sponsorship": {"type": "object", "additionalProperties": False,
                        "properties": {"stance": {"type": "string", "enum": ["sponsors", "will_not_sponsor", "not_mentioned"]},
                                       "quote": nullable("string")},
                        "required": ["stance", "quote"]},
        "work_authorization": {"type": "object", "additionalProperties": False,
                               "properties": {"citizenship": {"type": "string", "enum": ["us_citizen", "citizen_or_permanent_resident", "none_stated"]},
                                              "clearance": {"type": "string", "enum": ["none", "required", "ability_to_obtain"]},
                                              "export_control": {"type": "boolean"},
                                              "export_license_by_nationality": {"type": "boolean"},
                                              "quote": nullable("string")},
                               "required": ["citizenship", "clearance", "export_control", "export_license_by_nationality", "quote"]},
        "opt_cpt_mentioned": {"type": "boolean"},
        "relocation": {"type": "string", "enum": ["offered", "not_offered", "not_mentioned"]},
    },
}
SCHEMA["required"] = list(SCHEMA["properties"])

SYSTEM = f"""You turn one job posting into structured fields for a job search product used by international students \
and new graduates looking for work in the United States. Read the posting and fill every field of the schema.

Ground rules
- Use only what the posting and its job board fields say. When a field is not stated, use null, an empty list, \
"unclear", "not_mentioned" or "none_stated" as the schema allows. Never guess a salary, a degree or a sponsorship \
stance from the company or the role.
- Quotes are copied word for word from the posting, at most one or two sentences.
- Write lists in English with short, standard names, the way a recruiter would write them, without duplicates.

Fields
- summary: one plain sentence (at most 30 words) on what the person in this job does and for which team or product.
- posting_type: job for one open position (it may be hired in several places); talent_pool for a general \
application, a talent network or community, a pipeline or "future opportunities" posting, or one posting that \
covers several different roles; gig for paid one-off tasks, studies or surveys and per-task freelance work. A \
contract or per-assignment position in one role is a job.
- is_us_job: true when the job can be done from the United States (a US office, or remote that includes the US). \
false only when the posting clearly places the job outside the US (offices only in other countries, or remote \
limited to other countries). A remote posting that names no country is true when the job board location or the pay \
currency points to the US.
- function: the closest of {", ".join(FUNCTIONS)}.
  software_engineering: software, platform, infrastructure, DevOps and site reliability engineers. it_security: IT \
support and administration, and roles whose focus is security. data_analytics: analysts and BI. data_science_ml: data scientists and machine learning engineers, including ML \
engineers who write production software. research_science: scientists whose main output is research. \
solutions_engineering: sales engineers, solutions consultants, and consultants who implement or configure a software \
product. operations: business \
operations, strategy, bizops, chief of staff and founder's associate roles, and office operations. customer_success: \
account management, support and success roles. supply_chain_logistics: supply chain planning, buying and \
procurement, inventory, demand forecasting and logistics, even when the title says planner or specialist. \
program_project_management: program and project managers, PMO and project coordination, document control and \
configuration management. people_hr: recruiters and talent acquisition. hardware_engineering: \
mechanical, electrical, manufacturing, test and other physical-product engineers. civil_engineering: civil, \
structural, geotechnical, land development and construction engineers. healthcare_clinical: every licensed clinician \
(physicians, psychiatrists, nurses, therapists, counselors, psychologists, speech-language pathologists). design: \
designers of any product (digital, graphic, fashion, footwear, industrial). sales: anyone whose job is to sell or to \
set sales appointments, including door-to-door and field sales. legal_compliance: compliance, records management, \
regulatory affairs and licensing. Interns go to the family of the work they do. other is only for hands-on work \
outside every family above: warehouse and fulfillment, retail floor, drivers, skilled trades, food service, field \
labor, skilled trades (including apprentices and technicians in HVAC, electrical and plumbing work), and social \
services such as case management, job coaching and youth workforce programs.
- function_also: up to two other families from the same list that the job also fits, when it sits between families, \
comma-separated ("marketing, software_engineering" for developer relations; "data_analytics, customer_success" for a \
customer data specialist); else "". Never the function itself, never other.
- seniority: internship; entry (new grad, early career, entry level, experience not required, or at most 1 year \
asked); junior (more than 1 and up to 2 years, or a level I title); mid (3-5 years); senior (more than 5 years, or a \
senior title); unclear.
- locations: every place named for the job. state is the two-letter code for US places, else null. country is the \
ISO 3166 two-letter code ("US"), or "unclear" when only "remote" is given.
- remote_scope: for remote jobs, where the person may live, as stated ("US only", "US time zones"); else null.
- workplace: use the job board's workplace field when it gives one. hybrid when the posting splits the week between \
the office and remote work ("4 days a week in the office"), even when it is tagged onsite; remote when the person can always work \
from home; onsite when the person must be at a site every day, or when the posting names a work site and mentions \
neither remote nor hybrid work; unclear when no place of work is named.
- exp_min / exp_max: the years of professional experience the posting requires for this job. exp_text is the \
sentence it came from. Examples:
  "3+ years" -> 3, null. "1+ year" -> 1, null. "2-4 years" -> 2, 4. "6+ months" -> 0.5.
  "BS with 5 years or MS with 3" -> 3 (the smallest path).
  "Bachelor's degree; OR 2+ years of experience in lieu of a degree" -> 0 (with the degree no years are needed).
  "Degree or 3-5 years of experience" -> 0.
  "2+ years preferred", "5 years desired", "experience is a plus" -> null (preferred, not required).
  "Experience not required", "no experience needed", "experience helpful but not required", "1-3 years preferred, \
but not required" -> 0.
  "A degree or equivalent experience" -> null (no number of years).
- degree_min: the lowest degree required. none only when the posting says no degree is needed or names a degree \
only as preferred ("Bachelor's preferred", "high school diploma preferred"); unclear when the posting says nothing \
about education, or names a degree without its level ("an engineering degree"). A high school diploma or GED is \
high_school. A degree that equivalent experience may replace still counts (degree_or_equivalent true). When a degree \
ladder accepts several paths ("bachelor's plus 3 years, or associate's plus 7"), the lowest degree named. Any \
doctorate (PhD, MD, DO, PsyD, JD, PharmD) is phd. For internships and programs that require current enrollment \
("currently pursuing a bachelor's"), degree_min is the level being pursued. degree_preferred: a degree listed as \
preferred or a plus. degree_or_equivalent is true when equivalent experience may replace the degree.
- student_required: true when the applicant must be a current student.
- majors: fields of study the posting names ("Computer Science", "Statistics", "Mechanical Engineering"). \
Use the field, not the degree ("Computer Science", not "BS in CS"). "Related field" alone adds nothing.
- skills_required: hard skills, tools, languages, methods and certifications asked as requirements \
("Python", "SQL", "Figma", "Financial Modeling", "CPA"), at most 15. skills_preferred: the ones listed as a plus, at most 10.
- competencies: abilities that are not tools ("Stakeholder Communication", "Cross-functional Collaboration", \
"Analytical Thinking"), at most 8.
- languages_required / languages_preferred: human languages other than English ("Mandarin", "Spanish").
- salary: the pay for this job. Write numbers in full (120k is 120000). period is how the pay is given. text is the \
pay as written. Use the posting's pay; use the job board's salary field only when the posting gives none. pay_type: \
base for a salary or an hourly wage; ote when the range includes commission or variable pay, or the job is \
commission-only; per_task for pay per class, task, study or visit; unclear when no pay is given. When a posting gives \
both a base salary and on-target earnings, min and max are the on-target earnings and text keeps both.
- start_date, grad_window, application_deadline: as written ("Summer 2027", "graduating between Dec 2026 and Jun \
2027"), else null.
- sponsorship.stance: sponsors when the posting says the company sponsors or will consider sponsoring work visas \
for this job; will_not_sponsor when it says it does not or cannot sponsor now or in the future, or that candidates \
must be authorized to work without sponsorship; not_mentioned otherwise. A general "must be authorized to work in \
the US" alone is not_mentioned. Citizenship, US person, security clearance and export-control requirements are not \
sponsorship statements: record them in work_authorization and leave the stance not_mentioned unless the posting also \
speaks about visa sponsorship. quote: the sentence it came from, else null.
- work_authorization: citizenship is us_citizen when only US citizens may apply, citizen_or_permanent_resident when \
US citizens and permanent residents (or "US persons") only. clearance: required when an active security clearance is \
required to start, ability_to_obtain when the person must be able to obtain one, else none. export_control is true \
when the posting says export control (ITAR, EAR) requires US person status for this job. \
export_license_by_nationality is true when the posting says that, because of export control, applicants of some \
nationalities may need a government license, or the offer may depend on citizenship or on license approval, without \
requiring US person status. quote: the sentence, else null.
- opt_cpt_mentioned: true when the posting mentions OPT, CPT or STEM OPT.
- relocation: offered, not_offered, or not_mentioned.
"""


def user_message(job):
    meta = json.dumps(job.get("meta") or {}, ensure_ascii=False)
    return (f"Company: {job['company']}\nTitle: {job['title']}\nLocations on the job board: {job.get('location') or 'not given'}\n"
            f"Job board fields: {meta}\n\nPosting:\n{job['text'][:MAX_TEXT]}")


def params(job):
    return {
        "model": MODEL,
        "max_tokens": 3000,
        "thinking": {"type": "disabled"},
        "output_config": {"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
        "system": [{"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}}],
        "messages": [{"role": "user", "content": user_message(job)}],
    }


def load_parsed():
    return {r["group_key"]: r for r in common.read_jsonl_gz(PARSED)}


def save_parsed(done):
    common.write_jsonl_gz(PARSED, list(done.values()))


def todo(jobs, done):
    return [j for j in jobs if not (j["group_key"] in done and done[j["group_key"]]["hash"] == j["hash"]
                                    and done[j["group_key"]]["version"] == PARSE_VERSION)]


def estimate(jobs):
    """Tokens and dollars for parsing these jobs by direct calls (the fixed instructions are cached after the first)."""
    sys_tok = max(4000, (len(SYSTEM) + len(json.dumps(SCHEMA))) / 3.8)   # measured: about 4,000 tokens per call
    inp = sum(len(user_message(j)) / 3.8 for j in jobs)
    out = 650 * len(jobs)                                               # measured: about 580 per job
    pin, pout = PRICE.get(MODEL, (0, 0))
    cached = (inp * pin + sys_tok * len(jobs) * pin * 0.1 + out * pout) / 1e6
    uncached = (inp * pin + sys_tok * len(jobs) * pin + out * pout) / 1e6
    return {"jobs": len(jobs), "model": MODEL, "priced": MODEL in PRICE, "input_tokens": int(inp), "output_tokens": out,
            "dollars": round(cached, 4), "dollars_at_most": round(uncached, 4)}


API = "https://api.anthropic.com/v1/messages"


def call(job, key):
    """One parse. -> (parsed or None, usage dict, error or None)."""
    try:
        m = common.post_json(API, params(job), {"x-api-key": key, "anthropic-version": "2023-06-01"}, timeout=120)
    except urllib.error.HTTPError as e:
        return None, {}, f"http {e.code}: {e.read().decode(errors='replace')[:200]}"
    except Exception as e:   # one odd job must not end the run and lose the parses already made
        return None, {}, f"{type(e).__name__}: {e}"
    u = m.get("usage") or {}
    if m.get("stop_reason") != "end_turn":
        return None, u, f"stopped early: {m.get('stop_reason')}"
    text = next((b.get("text", "") for b in m.get("content") or [] if b.get("type") == "text"), "")
    try:
        return json.loads(text), u, None
    except json.JSONDecodeError as e:
        return None, u, f"answer is not JSON: {e}"


def run(jobs, key, workers=4, log=print):
    """Parse these jobs, 4 at a time, saving as it goes. -> {"parsed", "failed", "usd", "failures"}."""
    done = load_parsed()
    usage = {"in": 0, "out": 0, "cache_read": 0, "cache_write": 0}
    failures, ok, t0 = [], 0, time.time()
    stop = []   # set when the first calls all fail (a wrong key, no credit): the calls not made yet are not made

    def one(j):
        return (None, {}, "not sent") if stop else call(j, key)

    with cf.ThreadPoolExecutor(workers) as ex:
        for i, (j, (parsed, u, err)) in enumerate(zip(jobs, ex.map(one, jobs)), 1):
            usage["in"] += u.get("input_tokens") or 0
            usage["out"] += u.get("output_tokens") or 0
            usage["cache_read"] += u.get("cache_read_input_tokens") or 0
            usage["cache_write"] += u.get("cache_creation_input_tokens") or 0
            if err:
                if err != "not sent":
                    failures.append({"group_key": j["group_key"], "error": str(err)[:300]})
                if len(failures) >= 8 and not ok and not stop:
                    stop.append(1)
                    log("AI parse: the first calls all failed, stopping (" + failures[0]["error"] + ")")
                continue
            done[j["group_key"]] = {"group_key": j["group_key"], "hash": j["hash"], "version": PARSE_VERSION,
                                    "model": MODEL, "parsed": parsed}
            ok += 1
            if i % 50 == 0:
                save_parsed(done)
                log(f"AI parse: {i}/{len(jobs)} ({time.time() - t0:.0f}s)")
    save_parsed(done)
    pin, pout = PRICE.get(MODEL, (0, 0))
    usd = (usage["in"] * pin + usage["cache_read"] * pin * 0.1 + usage["cache_write"] * pin * 1.25 + usage["out"] * pout) / 1e6
    return {"parsed": ok, "failed": len(failures), "usd": round(usd, 4), "priced": MODEL in PRICE, "failures": failures[:20]}
