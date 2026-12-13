"""Turn the jobs read from the boards into rows of the job data format v1 (shared/schema/jobs.v1.json).

One row per distinct job (group): the board fields, the JD text (tailoring reads it), the parsed fields and the
sponsorship status. The parsed fields come from an AI parse when there is one (parse_source "claude", run.py --ai);
otherwise from the rules in rough.py (parse_source "rules"), and the sponsorship stance is read from the JD by rules.
keep() leaves out talent pools, gigs and jobs placed only outside the US, once an AI parse has said so; a job read
only by the rules is judged on its title and board location (rules_keep).
"""
import datetime
import re

import ai_parse
import common
import rough
import sponsor

POOL_TITLE = re.compile(r"talent|general (application|candidate|interest|submission)|\bpositions\b|future|pipeline|community|network|opportunit|interest|evergreen|resume drop", re.I)
# "continuing education provider", "education reimbursement" and the like are not an education requirement
EDUCATION = re.compile(r"degree|diploma|\bGED\b|bachelor|high school|(?<!continuing )(?<!business )education(?! (reimbursement|assistance|benefits?|provider|stipend|budget))", re.I)


def money(x):
    try:
        return float(x) if x is not None else None
    except (TypeError, ValueError):
        return None




DEGREE_WORD = re.compile(r"\b(high school|ged|associate|bachelor|master|doctora|phd|ph\.d|bs|ms|ba|ma|mba)(s|'s|te|l)?\b")
NO_YEARS = re.compile(r"not required|n't need|\bno (prior |previous )?(\w+ )?experience|in lieu|\bor\b[^.;]{0,40}\b(\d+|one|two|three|four|five)\+? ?(years?|yrs?)|\b0\s*(–|-|to)|\bzero\b|entry.level|new grad|will train", re.I)
_NUM = r"(\d+(\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)"
_YEARS = re.compile(_NUM + r"\+?\s*(-|–|to)?\s*" + r"(\d+)?\s*\+?\s*(years?|yrs?)", re.I)



def _num(w):
    words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]
    w = w.lower()
    return float(w) if w.replace(".", "", 1).isdigit() else float(words.index(w)) if w in words else None


def years_of(p):
    """The parse's exp_min, checked against its own quote (exp_text), because the model does not always follow the
    years examples: "...not required" is 0; years that are only preferred or desired are null; years offered in lieu
    of a degree are 0."""
    n, text = p.get("exp_min"), p.get("exp_text") or ""
    # judged on the sentences that give the years (parentheses aside), or the whole quote when none does
    sentences = [re.sub(r"\([^)]*\)", "", x) for x in re.split(r"(?<=[.;])\s+", text) if _YEARS.search(x)]
    if any(re.search(r"\bnot required\b|\bno (prior )?experience (is )?(needed|required)\b", x, re.I) for x in sentences or [text]):
        return 0
    if all(re.search(r"\b(preferred|desired|a plus|nice to have|helpful)\b", x, re.I)
           and not re.search(r"\brequired\b|\bmust\b|\bminimum\b(?!.*\bdesired\b)", x, re.I) for x in sentences or [text]) and text:
        return None
    if n == 0 and not NO_YEARS.search(text):   # "no years needed" has to come from a sentence that says so
        return None
    m = re.search(r"(\d+)\+?\s*(years?|yrs?)[^.;]*\bin lieu of (a |the )?degree", text, re.I)
    if m and n is not None and float(n) == float(m.group(1)):
        return 0
    # "an associate's degree or three+ years of experience": the years are an alternative to the degree
    m = re.search(r"\b(degree|diploma|GED)\b[^.;]{0,25}?\bor\s+(\w+)\+?\s*(years?|yrs?)\b", re.sub(r"\([^)]*\)", "", text), re.I)
    if m and n is not None and _num(m.group(2)) == float(n):
        return 0
    # a degree ladder ("Bachelor's with 3+ years, or Master's with 1-2 years"): the smallest path, which the model
    # often misses; a master's student qualifies on the master's path
    found = [float(x.group(1)) for x in _YEARS.finditer(text) if x.group(1)[0].isdigit()]
    if n is not None and len(found) >= 2 and len(set(DEGREE_WORD.findall(text.lower()))) >= 2:
        return min(min(found), float(n))
    return n




PRODUCT_TITLE = re.compile(r"\bproduct (manager|owner|management|lead)\b|\bAPM\b|\bassociate product\b", re.I)


def function_of(title, p):
    """The parse's family, except that a product manager or product owner title is product management (the full run
    put 28 of 59 product owners under project management); the parse's own choice moves to the second family."""
    f = p.get("function")
    if PRODUCT_TITLE.search(title or "") and f != "product_management" and not re.search(r"\bproduct (marketing|design)", title, re.I):
        p["function_also"] = ([f] if f and f != "other" else []) + [x for x in (p.get("function_also") or []) if x != f][:1]
        return "product_management"
    return f


def also_of(p):
    """Other families the job also fits (matching looks at them too), from the parse's comma-separated text: known
    names only, not the main family, not "other", at most two."""
    raw = p.get("function_also") or []
    names = [x.strip() for x in (raw.split(",") if isinstance(raw, str) else raw)]
    return [f for f in dict.fromkeys(names) if f in ai_parse.FUNCTIONS and f not in (p.get("function"), "other")][:2]


def level_of(title, p):
    """The level, made consistent. The parse's internship stays unless a year or more is required (an apprentice is not
    an intern); its senior stays unless fewer than 5 years are required (the posting may call the job senior-level).
    Otherwise, when the years are stated, the level follows from them (title words first, then the years:
    rough.seniority_of), so the same "2+ years" always gives the same level; otherwise the parse's level, or the title
    alone when the parse could not tell."""
    lvl, years = p.get("seniority"), years_of(p)
    if (lvl == "internship" and (years is None or years < 1)) or (lvl == "senior" and (years is None or years >= 5)):
        return lvl
    if years is not None or lvl in (None, "unclear"):
        return rough.seniority_of(title, years)
    return lvl


def degree_of(job, p):
    """The parse sometimes writes "none" (no degree needed) for a posting that never mentions education, or for an
    internship that requires being a student: show nothing then."""
    d = p.get("degree_min")
    if d == "none" and (p.get("student_required") or not EDUCATION.search(job.get("text") or "")):
        return "unclear"
    return d


def rows_for(cands, jobs, parsed, emps, aliases, meta):
    first_seen, posted = {}, {}
    for c in cands:
        g = c["group_key"]
        first_seen[g] = min(filter(None, [first_seen.get(g), c.get("first_seen")]), default=None)
        if c.get("posted"):
            posted[g] = min(filter(None, [posted.get(g), str(c["posted"])[:10]]))
    by_first = sponsor.index_first(emps)
    matched, out, used = {}, [], set()
    for j in jobs:
        if j["company"] not in matched:
            matched[j["company"]] = sponsor.match_employer(j["company"], emps, aliases, by_first)
        eid, method = matched[j["company"]]
        p = dict(parsed[j["group_key"]]) if j["group_key"] in parsed else None
        version = p.pop("_version", None) if p else None
        if p:
            p["function_also"] = also_of(p)
        status, detail = sponsor.status_for(p, sponsor.jd_signals(j["text"]), emps.get(eid), method, meta, j["text"])
        if eid:
            used.add(eid)
        row = {
            "job_key": j["job_keys"][0], "group_key": j["group_key"], "job_keys": j["job_keys"],
            "company": j["company"], "employer_id": eid, "title": j["title"], "url": j["url"], "ats": j["ats"],
            "board_location": j["location"][:1000], "status": "open", "first_seen": first_seen.get(j["group_key"]) or str(datetime.date.today()),
            "closed_on": None, "posted": posted.get(j["group_key"]), "jd_text": (j.get("text") or "")[:16000],
            "jd_hash": j["hash"], "sponsor_status": status, "sponsor_detail": detail,
            "sponsor_jd": (p or {}).get("sponsorship", {}).get("stance") if p else sponsor.jd_signals(j["text"])["stance"],
            "sponsor_quote": detail.get("jd_quote"), "states": common.states_in(j["location"]),
            "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        }
        if not p:
            r = rough.read(j)
            row.update(r, parse_source="rules", parsed=None, parse_version=None, parsed_at=None, summary=None, locations=[], skills_preferred=[], competencies=[],
                       start_date=None, grad_window=None, deadline=None, clearance=None,
                       citizenship_only=detail.get("jd_read_by") == "rules" and status == "citizens_only")
        if p:
            sal = p.get("salary") or {}
            wa = p.get("work_authorization") or {}
            locs = p.get("locations") or []
            row.update({
                "parse_source": "claude", "deadline": p.get("application_deadline"),
                "parsed": p, "parse_version": version, "parsed_at": row["updated_at"], "summary": p.get("summary"),
                "function": function_of(j["title"], p),
                "seniority": level_of(j["title"], p), "employment_type": p.get("employment_type"),
                "workplace": p.get("workplace"), "locations": locs,
                "states": sorted({l["state"] for l in locs if l.get("country") == "US" and l.get("state")} | set(row["states"])),
                "exp_min": money(years_of(p)), "exp_max": money(p.get("exp_max")),
                # the parse sometimes writes "none" (no degree needed) for a posting that never mentions education: show nothing then
                "degree_min": degree_of(j, p),
                "majors": p.get("majors") or [], "skills": rough.canon_skills(p.get("skills_required")),
                "skills_preferred": rough.canon_skills(p.get("skills_preferred")), "competencies": p.get("competencies") or [],
                "languages": p.get("languages_required") or [], "salary_min": money(sal.get("min")), "salary_max": money(sal.get("max")),
                "salary_period": sal.get("period"), "salary_currency": sal.get("currency"), "start_date": p.get("start_date"),
                "grad_window": p.get("grad_window"), "clearance": wa.get("clearance"),
                "citizenship_only": wa.get("citizenship") in ("us_citizen", "citizen_or_permanent_resident"),
            })
        out.append(row)
    return out, used


def employer_rows(emps, used):
    cols = ("employer_id", "display_name", "lca_by_year", "lca_recent", "last_lca_year", "approvals_by_year", "top_titles",
            "top_soc", "top_states", "sources")
    return [{k: emps[e][k] for k in cols} for e in sorted(used)]


REGION = re.compile(r"\b(latin america|central america|south america|apac|asia|africa|caribbean|middle east|international)\b")


# common.US_WORDS as words. common.us_place looks for them as letters anywhere, and "usa" is inside "Lausanne" and
# "Busan", "us-" inside "Belarus-Minsk": good enough to choose what to read, not to decide what a user is shown.
US_WORD = re.compile("(?<![a-z])(?:" + "|".join(re.escape(w.strip()) + ("(?![a-z])" if w.strip()[-1].isalpha() else "")
                                                for w in common.US_WORDS) + ")")


def names_us(board, abroad=frozenset()):
    """Does the board location name a US place? A two-letter code counts only when it is not the code of a country
    the parse named: "Toronto, CA", "Berlin, DE", "Tel Aviv - IL" and "Bangalore, IN" are not California, Delaware,
    Illinois and Indiana, and "Tbilisi, Georgia" is not the state."""
    states = set(common.states_in(board)) - abroad - ({"GA"} if "GE" in abroad else set())
    return bool(states) or bool(US_WORD.search(board.lower()))


def keep(r):
    """Does this job belong in the product? Talent pools, general applications and gigs stay out, and so does a job
    whose every location is outside the US. A job not parsed by AI is judged by rules_keep on its title and board
    location; a parsed one with a US place stays in, and so does a remote job that names no country, and a job
    whose place is unknown.

    The places are the ones the parse read from the posting (parsed.locations, each with a country; "unclear" names
    nothing). Until 12/11 the rule was "is_us_job false, unless the board gives a state or the pay is in dollars",
    and three kinds of job abroad passed it (of the 35,511 open rows of 12/10):
      "Toronto, CA", "Tel Aviv - IL", "Tbilisi, Georgia" read as US states from the board location, or a job in
        Wiesbaden listed under the Washington office;
      jobs in Manila, Katowice or Guatemala City paid in dollars;
      "Metro Manila; Remote", "Barcelona; Remote": the board's bare "Remote" became an "unclear" place and the
        parse answered is_us_job true, though the only place named is abroad."""
    p = r.get("parsed")
    if not p:
        return rules_keep(r.get("title"), r.get("board_location"))
    # a talent pool is dropped only when its title says so too: a real job read as a pool must not disappear
    if p.get("posting_type") == "gig" or (p.get("posting_type") == "talent_pool" and POOL_TITLE.search(r["title"] or "")):
        return False
    named = {l.get("country") for l in p.get("locations") or []} - {None, "", "unclear"}
    board = r.get("board_location") or ""
    if "US" in named:
        return True
    if named:
        # every place named is abroad: kept only when the parse says the US is possible and the board names a US
        # place too ("Remote: United States; Remote: Canada", "North America; Toronto")
        return p.get("is_us_job") is not False and names_us(board, named)
    if p.get("is_us_job") is False:
        # no place named and the parse says not the US: the board must name only US places, or the pay is in dollars
        # and neither the board nor the remote scope names a region elsewhere ("LATAM only", "Canada")
        scope = (board + " ; " + (p.get("remote_scope") or "")).lower()
        usd = (r.get("salary_currency") or "").upper() == "USD"
        only_us = names_us(board) and not common.ELSEWHERE.search(board.lower())
        return only_us or (usd and not common.ELSEWHERE.search(scope) and not REGION.search(scope))
    return True



# ---------------------------------------------------------------- jobs read only by the rules

# Countries and regions outside the US, as words. common.ELSEWHERE has the ones that decide what is cached; these add
# the ones seen in jobs that got through it (Central and South America, Eastern Europe, Africa, Asian cities).
ABROAD_PLACES = re.compile(
    r"\b(?:" + common.ELSEWHERE.pattern[len(r"\b(?:"):-len(r")\b")] + r"|guatemala|el salvador|honduras|nicaragua|panama|"
    r"dominican republic|ecuador|peru|bolivia|paraguay|uruguay|venezuela|bogota|bogotá|medellin|medellín|"
    r"sao paulo|são paulo|buenos aires|santiago|lima|montevideo|cdmx|mexico city|guadalajara|monterrey|"
    r"czech|czechia|prague|hungary|budapest|bucharest|bulgaria|sofia|croatia|lithuania|vilnius|latvia|riga|estonia|"
    r"tallinn|belgium|brussels|luxembourg|scotland|edinburgh|wales|cork|belfast|munich|hamburg|frankfurt|madrid|"
    r"barcelona|lisbon|milan|rome|zurich|geneva|stockholm|copenhagen|oslo|helsinki|vienna|warsaw|krakow|kraków|"
    r"wroclaw|wrocław|katowice|kyiv|kiev|lviv|belgrade|athens|istanbul|tel aviv|tbilisi|armenia|yerevan|"
    r"egypt|cairo|nigeria|lagos|kenya|nairobi|south africa|cape town|johannesburg|ghana|morocco|saudi|riyadh|"
    r"qatar|doha|abu dhabi|bahrain|manila|cebu|jakarta|kuala lumpur|bangkok|ho chi minh|hanoi|shanghai|beijing|"
    r"shenzhen|taipei|osaka|melbourne|brisbane|perth|auckland|gurgaon|gurugram|noida|calgary|edmonton|ottawa|"
    r"winnipeg|waterloo|mississauga|halifax|alberta|nova scotia|manitoba|saskatchewan|apac|asia|africa|"
    r"latin america|central america|south america|caribbean|middle east|nordics|dach|benelux)\b")
# Places abroad that are also US towns with jobs in them: abroad only when no US state code comes with them
# ("Dublin, CA" and "Vancouver, WA" are in the US, "Dublin" and "Vancouver, BC" are not).
TWIN_TOWNS = {"vancouver", "london", "dublin", "athens", "waterloo", "cambridge", "manchester", "birmingham", "lima"}
# Places in the US whose names hold a place abroad.
US_NAMES = re.compile(r"\bnew mexico\b|\bnew london\b|\bnew england\b|\bpuerto rico\b")
STRONG_US = re.compile(r"(?<![a-z])(?:united states|usa|u\.s\.a?\.?|us)(?![a-z])")
PART_SPLIT = re.compile(r"\s*(?:;|\||/|\bor\b|\band\b|&|\u2022|\n)\s*", re.I)


def place_of(part):
    """One place from a board location or a title -> 'us_strong' (a state code, United States, USA, US), 'us' (a US
    city or region name), 'abroad' (a country, region or city elsewhere) or '' (remote, hybrid, nothing)."""
    low = (part or "").lower()
    if STRONG_US.search(low):
        return "us_strong"
    abroad = {m.group(0) for m in ABROAD_PLACES.finditer(US_NAMES.sub(" ", low))}
    has_state = bool(common.states_in(part or "")) or bool(US_NAMES.search(low))
    if abroad and not (has_state and abroad <= TWIN_TOWNS):
        return "abroad"
    if has_state:
        return "us_strong"
    if US_WORD.search(" " + low + " "):
        return "us"
    return ""


def rules_keep(title, board):
    """Does a job no AI has read belong in the product? Decided on the title and the board location only:
      - a title naming a place abroad ("Software Engineer - Costa Rica", "Account Executive, LATAM") is out, unless
        the title names the US too, or the board names a US state or the United States;
      - a board location naming only places abroad ("San José, Costa Rica", "Remote - Canada", "Barcelona; Remote")
        is out: each part is judged alone, so "San Jose" next to "Costa Rica" is not California;
      - everything else stays (a US place, or only "Remote" / nothing)."""
    parts = [place_of(x) for x in PART_SPLIT.split(board or "") if x.strip()]
    title_place = place_of(title)
    if title_place == "abroad" and "us_strong" not in parts:
        return False
    if any(x in ("us", "us_strong") for x in parts) or title_place in ("us", "us_strong"):
        return True
    return "abroad" not in parts
