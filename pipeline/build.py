"""Turn the jobs read from the boards into rows of the job data format v1 (shared/schema/jobs.v1.json).

One row per distinct job (group): the board fields, the JD text (tailoring reads it), the parsed fields and the
sponsorship status. The parsed fields come from the rules in rough.py (parse_source "rules"), and the sponsorship
stance is read from the JD by rules. keep() leaves out jobs placed only outside the US, judged on the title and the
board location (rules_keep).
"""
import datetime
import re

import common
import rough
import sponsor

def rows_for(cands, jobs, emps, aliases, meta, progress=None):
    first_seen, posted = {}, {}
    for c in cands:
        g = c["group_key"]
        first_seen[g] = min(filter(None, [first_seen.get(g), c.get("first_seen")]), default=None)
        if c.get("posted"):
            posted[g] = max(filter(None, [posted.get(g), str(c["posted"])[:10]]))
    by_first = sponsor.index_first(emps)
    matched, out, used = {}, [], set()
    if progress:
        progress(0, len(jobs))
    for n, j in enumerate(jobs, 1):
        if progress and n % 500 == 0 and n < len(jobs):
            progress(n, len(jobs))
        if j["company"] not in matched:
            matched[j["company"]] = sponsor.match_employer(j["company"], emps, aliases, by_first)
        eid, method = matched[j["company"]]
        signals = sponsor.jd_signals(j["text"])
        status, detail = sponsor.status_for(signals, emps.get(eid), method, meta)
        if eid:
            used.add(eid)
        row = {
            "job_key": j["job_keys"][0], "group_key": j["group_key"], "job_keys": j["job_keys"],
            "company": j["company"], "employer_id": eid, "title": j["title"], "url": j["url"], "ats": j["ats"],
            "board_location": j["location"][:1000], "status": "open", "first_seen": first_seen.get(j["group_key"]) or str(datetime.date.today()),
            "closed_on": None, "posted": posted.get(j["group_key"]), "jd_text": (j.get("text") or "")[:16000],
            "jd_hash": j["hash"], "sponsor_status": status, "sponsor_detail": detail,
            "sponsor_jd": signals["stance"],
            "sponsor_quote": detail.get("jd_quote"), "states": common.states_in(j["location"]),
            "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "source": j.get("source"), "source_date": j.get("source_date") if j.get("source") else None,
        }
        r = rough.read(j)
        row.update(r, parse_source="rules", parsed=None, parse_version=None, parsed_at=None, summary=None, locations=[], skills_preferred=[], competencies=[],
                   start_date=None, grad_window=None, deadline=None, clearance=None,
                   citizenship_only=status == "citizens_only")
        out.append(row)
    if progress:
        progress(len(jobs), len(jobs))
    return out, used


def employer_rows(emps, used):
    cols = ("employer_id", "display_name", "lca_by_year", "lca_recent", "last_lca_year", "approvals_by_year", "top_titles",
            "top_soc", "top_states", "sources")
    return [{k: emps[e][k] for k in cols} for e in sorted(used)]


# common.US_WORDS as words. common.us_place looks for them as letters anywhere, and "usa" is inside "Lausanne" and
# "Busan", "us-" inside "Belarus-Minsk": good enough to choose what to read, not to decide what a user is shown.
US_WORD = re.compile("(?<![a-z])(?:" + "|".join(re.escape(w.strip()) + ("(?![a-z])" if w.strip()[-1].isalpha() else "")
                                                for w in common.US_WORDS) + ")")


def keep(r):
    """Does this job belong in the product? A job whose every location is outside the US stays out: judged by
    rules_keep on its title and board location."""
    return rules_keep(r.get("title"), r.get("board_location"))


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
    """Does a job belong in the product? Decided on the title and the board location only:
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
