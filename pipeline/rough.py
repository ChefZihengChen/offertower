"""Rules that read a JD before Claude has (parse_source = "rules").

The product has to work before the Claude parse has run (it costs money and waits for a key), and for jobs it has
not reached yet. These rules fill the columns the matcher and the cards use: function, seniority, employment type,
workplace, years of experience, degree, majors, skills, languages, salary. They are rough on purpose and never
guess: a field they cannot read stays empty. The Claude parse replaces all of them when there is one (build.py).

The skill and major lists are shared with the web app: shared/vocab.json.
"""
import json
import re
from pathlib import Path

VOCAB = json.load(open(Path(__file__).resolve().parent.parent / "shared" / "vocab.json"))


def _alias_re(alias):
    # word boundaries that also work for names with symbols ("c++", "a/b testing", ".net")
    return r"(?<![a-z0-9])" + re.escape(alias) + r"(?![a-z0-9])"


# one pass over the text: split it into word tokens (keeping symbols inside names: c++, a/b, node.js, scikit-learn)
# and look up every run of 1 to 4 tokens in the alias table.
_ALIAS = {a: sk["name"] for sk in VOCAB["skills"] for a in sk["aliases"]}
_MAJOR = {m.lower(): m for m in VOCAB["majors"]}
TOKEN = re.compile(r"[a-z0-9][a-z0-9+#./&'-]*")


def _terms(text, table, longest=4):
    toks = [t.rstrip(".-/'&") for t in TOKEN.findall(text.lower())]
    hits = []  # (position, name)
    for i in range(len(toks)):
        for n in range(longest, 0, -1):
            if i + n > len(toks):
                continue
            name = table.get(" ".join(toks[i:i + n]))
            if name:
                hits.append((i, name, toks[max(0, i - 6):i + n + 6]))
                break
    return hits


# one-letter and very common words would match everywhere: only count them in a list-like context
LISTY = {"R", "Go", "Operations", "Statistics", "Interviews", "Surveys", "Chemistry", "Networking"}

# ---------------------------------------------------------------- function, by title first

FUNCTION_RULES = [
    ("data_science_ml", r"machine learning|\bml\b|data scien|\bai (engineer|researcher|residen)|applied (ai|scien)|deep learning|nlp|computer vision|"
                         r"inference|post-training|perception|robot learning|\bllm|agent systems|research engineer"),
    ("user_research", r"user research|ux research|design research"),
    ("software_engineering", r"software|developer|swe\b|founding engineer|integration engineer|gtm engineer|product engineer|"
                             r"infrastructure|cloud engineer|design technologist|applications administrator|frontend|front-end|backend|back-end|full[- ]?stack|"
                             r"mobile engineer|ios|android|devops|site reliability|sre\b|platform engineer|web developer"),
    ("data_analytics", r"data analy|business intelligence|\bbi\b|analytics|data engineer|reporting analyst|insights analyst"),
    ("research_science", r"research scien|postdoc|research fellow|scientist|researcher"),
    ("product_management", r"product manag|\bpm\b|product owner|associate product|\bapm\b|product analyst|product operations"),
    ("design", r"designer|\bux\b|\bui\b|product design|visual design|graphic design|interaction design"),
    ("solutions_engineering", r"solutions? (engineer|consultant|architect)|sales engineer|implementation|technical consultant|forward deployed"),
    ("customer_success", r"customer success|account manag|client success|support (specialist|engineer)|customer support|onboarding specialist|"
                         r"professional services|client services"),
    ("sales", r"\bsales\b|account executive|business development|\bbdr\b|\bsdr\b|partnerships"),
    ("marketing", r"marketing|marketer|growth|seo|content strateg|brand|social media|demand gen|\bgtm\b|communications? (specialist|coordinator)"),
    ("communications_content", r"writer|editor|content|communications|public relations|\bpr\b|journalis|reporter|producer"),
    ("finance_accounting", r"financ|accountant|accounting|audit|tax|treasury|investment|\bfp&a\b|controller|actuar|underwrit|m&a"),
    ("consulting", r"consultant|consulting|advisory"),
    ("program_project_management", r"program manag|project manag|project coordinator|\btpm\b|scrum master"),
    ("operations", r"operations|strategy|bizops|business analyst|chief of staff|associate,? strategy|\behs\b|environmental health"),
    ("people_hr", r"recruit|talent|\bhr\b|human resources|people (partner|operations)"),
    ("legal_compliance", r"legal|counsel|paralegal|compliance|regulatory|privacy"),
    ("it_security", r"security|cyber|\bit\b|systems administrator|network engineer|help ?desk"),
    ("hardware_engineering", r"hardware|mechanical|electrical|firmware|embedded|asic|fpga|rf engineer|manufacturing engineer|"
                             r"process engineer|robotics|controls engineer|aerospace|test engineer|quality engineer|supplier development|prototype|"
                             r"simulation engineer|radar|\bcnc\b|machinist|design engineer|softgoods|tactile|mechatronic|technician"),
    ("supply_chain_logistics", r"supply chain|logistics|procurement|sourcing|buyer|planner|inventory"),
    ("healthcare_clinical", r"nurse|clinical|physician|therapist|pharmac|medical"),
    ("life_sciences", r"biolog|chemist|laboratory|lab |biotech|research associate"),
    ("education_training", r"teacher|tutor|instructor|curriculum|education"),
]
FUNCTION_RES = [(k, re.compile(p)) for k, p in FUNCTION_RULES]


def function_of(title):
    t = " " + title.lower() + " "
    for key, rx in FUNCTION_RES:
        if rx.search(t):
            return key
    return None


# ---------------------------------------------------------------- seniority and experience

INTERN = re.compile(r"\b(intern|internship|co-?op|summer analyst|summer associate)\b")   # an apprentice is a paid job, not an intern (12/10 evaluation)
ENTRY = re.compile(r"\b(new grad|new graduate|entry[- ]level|early career|early-career|graduate (program|scheme)|university grad|"
                   r"recent grad|campus|rotational|associate (software|product|consultant|analyst))\b")
SENIOR = re.compile(r"\b(senior|sr\.?|staff|principal|lead|director|head of|vp)\b")
JUNIOR = re.compile(r"\b(junior|jr\.?)\b|\b(i|1)$")
MID = re.compile(r"\b(ii|iii|2|3)$")
YEARS = re.compile(r"(\d{1,2})(?:\s*\+|\s*(?:-|–|to)\s*(\d{1,2}))?\s*\+?\s*(?:years?|yrs?)\b[^.\n]{0,60}?\bexperience", re.I)
YEARS2 = re.compile(r"experience[^.\n]{0,25}?\b(\d{1,2})\s*\+?\s*(?:-|–|to)?\s*(\d{1,2})?\s*(?:years?|yrs?)", re.I)


def experience(text):
    found = []
    for rx in (YEARS, YEARS2):
        for m in rx.finditer(text[:12000]):
            lo = int(m.group(1))
            hi = int(m.group(2)) if m.group(2) else None
            if lo <= 15 and (hi is None or lo <= hi <= 20):
                found.append((lo, hi))
    if not found:
        return None, None
    # the smallest requirement stated (as the Claude prompt does for "BS with 5 or MS with 3")
    return min(found, key=lambda x: x[0])


def seniority_of(title, exp_min):
    t = title.lower().strip()
    if SENIOR.search(t):
        return "senior"
    if INTERN.search(t):
        return "internship"
    if ENTRY.search(t):
        return "entry"
    if JUNIOR.search(t):
        return "junior"
    if exp_min is not None:
        if exp_min <= 1:
            return "entry"
        if exp_min <= 2:
            return "junior"
        if exp_min <= 5:
            return "mid"
        return "senior"
    if MID.search(t):
        return "mid"
    return "unclear"


# ---------------------------------------------------------------- board fields

EMPLOYMENT = {"fulltime": "full_time", "full-time": "full_time", "full time": "full_time", "parttime": "part_time",
              "part-time": "part_time", "part time": "part_time", "contract": "contract", "contractor": "contract",
              "intern": "internship", "internship": "internship", "temporary": "temporary", "temp": "temporary"}


def employment_of(meta, title):
    e = str((meta or {}).get("employment") or "").lower().strip()
    if INTERN.search(title.lower()):
        return "internship"
    return EMPLOYMENT.get(e, "unclear")


def workplace_of(meta, location):
    w = str((meta or {}).get("workplace") or "").lower()
    if "remote" in w:
        return "remote"
    if "hybrid" in w:
        return "hybrid"
    if "onsite" in w or "on-site" in w or "office" in w:
        return "onsite"
    loc = (location or "").lower()
    if "hybrid" in loc:
        return "hybrid"
    if "remote" in loc:
        return "remote"
    return "unclear"


# ---------------------------------------------------------------- salary (US dollars only)

NUM = r"\$\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?\s?[kK]?)"
PAY = re.compile(NUM + r"\s*(?:USD)?\s*(?:-|–|—|to)\s*" + NUM + r"\s*(?:USD)?(?:\s*(?:per|/|an?)\s*(hour|hr|year|yr|annum|month|week))?", re.I)


def _money(s):
    s = s.replace(",", "").replace(" ", "")
    mult = 1000 if s[-1:] in "kK" else 1
    return float(s.rstrip("kK")) * mult


def salary_of(meta, text):
    sources = [str((meta or {}).get("compensation") or ""), str((meta or {}).get("salary") or ""), text[:16000]]
    for src in sources:
        m = PAY.search(src)
        if not m:
            continue
        lo, hi = _money(m.group(1)), _money(m.group(2))
        if hi < lo:
            lo, hi = hi, lo
        unit = (m.group(3) or "").lower()
        if not unit:  # "$7,000 - $9,500 monthly", "$25 - $30 (hourly)"
            w = re.match(r"\s*[(,]?\s*(hourly|monthly|weekly|annually|annual|yearly)\b", src[m.end():m.end() + 24], re.I)
            if w:
                unit = {"hourly": "hour", "monthly": "month", "weekly": "week"}.get(w.group(1).lower(), "year")
        period = "hour" if unit in ("hour", "hr") else "month" if unit == "month" else "week" if unit == "week" else \
            "year" if unit in ("year", "yr", "annum") else ("hour" if hi < 300 else "year" if hi >= 20000 else "unclear")
        if period == "year" and hi < 20000 or period == "hour" and hi > 500:
            continue
        return {"min": lo, "max": hi, "period": period, "currency": "USD", "text": m.group(0)[:80]}
    return None


# ---------------------------------------------------------------- degree, majors, skills, languages

DEG = [("phd", re.compile(r"\b(ph\.?d|doctorate)\b", re.I)), ("master", re.compile(r"\b(master'?s|m\.s\.|mba|ms degree)\b", re.I)),
       ("bachelor", re.compile(r"\b(bachelor'?s|b\.s\.|b\.a\.|bs/ba|ba/bs|undergraduate degree|4-year degree)\b", re.I))]
LANG = re.compile(r"\b(mandarin|chinese|cantonese|spanish|japanese|korean|french|german|portuguese|vietnamese|hindi|arabic)\b"
                  r"[^.\n]{0,40}\b(fluen|proficien|bilingual|native|speak|required)|"
                  r"\b(fluen\w*|proficien\w*|bilingual)\b[^.\n]{0,40}\b(mandarin|chinese|cantonese|spanish|japanese|korean|french|"
                  r"german|portuguese|vietnamese|hindi|arabic)\b", re.I)


def degree_of(text):
    t = text[:12000]
    hits = [k for k, rx in DEG if rx.search(t)]
    if "bachelor" in hits:
        return "bachelor"
    return hits[-1] if hits else "unclear"


DEGREE_WORDS = {"degree", "degrees", "bachelor's", "bachelor", "bachelors", "master's", "masters", "major", "majoring",
                "bs", "ba", "ms", "ma", "phd", "b.s", "m.s", "ph.d", "mba", "discipline", "field", "fields"}


def majors_of(text):
    out = []
    for _, name, around in _terms(text[:12000], _MAJOR):
        if not DEGREE_WORDS & set(around):
            continue
        if name not in out:
            out.append(name)
    return out[:8]


def skills_of(text):
    out = []
    for _, name, around in _terms(text[:16000], _ALIAS):
        if name in out:
            continue
        # one-letter and common words count only in a list ("Python, R, SQL")
        if name in LISTY and sum(1 for t in around if t in _ALIAS) < 3:
            continue
        out.append(name)
    return out[:15]



def canon_skills(names):
    """Claude writes skill names freely ("Microsoft Excel", "PostgreSQL"); matching compares names from the shared
    list ("Excel", "SQL"). Each name becomes the shared names found in it; a name with none is kept as written,
    so the card can still show it."""
    out = []
    for n in names or []:
        for x in [h[1] for h in _terms(n, _ALIAS)] or [n.strip()]:
            if x and x not in out:
                out.append(x)
    return out


def languages_of(text):
    out = []
    for m in LANG.finditer(text[:12000]):
        lang = (m.group(1) or m.group(4) or "").capitalize()
        if lang == "Chinese":
            lang = "Mandarin"
        if lang and lang not in out:
            out.append(lang)
    return out


def read(job):
    """Rough fields for one job: the same column names build.py writes for a Claude parse."""
    text = job.get("text") or ""
    meta = job.get("meta") or {}
    if isinstance(meta, str):
        meta = {}
    lo, hi = experience(text)
    sal = salary_of(meta, text) or {}
    return {
        "function": function_of(job["title"]),
        "seniority": seniority_of(job["title"], lo),
        "employment_type": employment_of(meta, job["title"]),
        "workplace": workplace_of(meta, job.get("location")),
        "exp_min": lo, "exp_max": hi,
        "degree_min": degree_of(text),
        "majors": majors_of(text),
        "skills": skills_of(text),
        "languages": languages_of(text),
        "salary_min": sal.get("min"), "salary_max": sal.get("max"),
        "salary_period": sal.get("period"), "salary_currency": sal.get("currency"),
    }
