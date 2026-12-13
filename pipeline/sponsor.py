"""Step 4: the sponsorship status of every job, from what the JD says and the employer's H-1B record.

Employer records (build_employers):
  USCIS H-1B Employer Data Hub, one CSV per fiscal year (data/uscis/h1b_datahubexport-<FY>.csv, from
  uscis.gov/archive/h-1b-employer-data-hub-files): initial and continuing approvals and denials per employer.
  DOL LCA disclosure data (data/lca/*.xlsx or *.csv, from dol.gov's OFLC performance page), when present: certified
  H-1B labor condition applications per employer, with job titles, SOC codes, states and wages.
Both name employers as they file ("OPENAI OPCO, LLC"). Board company names ("OpenAI") are matched to them by
normalized name (match_why): a hand-checked list, then what Claude answered for the name when it was checked
(pipeline/ref/employer_matches.json), then the name itself, then a few strict name rules. The method is kept in
sponsor_detail.match (manual, verified, exact, dba, stripped, none).

Status of one job (status_for), first rule that applies:
  citizens_only   the JD limits the job to US citizens / permanent residents, or needs a security clearance or
                  US-person status for export control
  jd_no           the JD says the company will not sponsor
  jd_yes          the JD says the company sponsors
  history_strong  the employer has 10 or more H-1B approvals (USCIS) or certified LCAs (DOL) in the recent years
  history_some    1 to 9
  history_old     filings only before the recent years
  no_record       no filing found under a matching name (it may file under another name)

Usage: python3 pipeline/sponsor.py          builds pipeline/.work/employers.json from the files in pipeline/.work/uscis
                                            (and pipeline/.work/lca) and prints what it found
       python3 pipeline/sponsor.py --ref    copies it to pipeline/ref/employers.json.gz (kept in git, read by run.py)
"""
import argparse
import collections
import csv
import glob
import gzip
import json
import re
import sys

import common

RECENT_YEARS = 2          # "recent" = the latest two fiscal years present in each source
STRONG = 10

SUFFIX = re.compile(r"\b(incorporated|inc|llc|l l c|corp|corporation|co|company|ltd|limited|lp|llp|pllc|plc|pc|pa|"
                    r"na|n a|usa|us|u s|america|americas|holdings?|group|the|opco|international|intl)\b")


def norm_name(name):
    n = (name or "").lower().replace("&", " and ")
    n = re.sub(r"\bd/?b/?a\b.*$", "", n)                       # "X DBA Y": the legal name X
    n = re.sub(r"[^a-z0-9 ]+", " ", n)
    n = SUFFIX.sub(" ", n)
    return re.sub(r"\s+", " ", n).strip()


def dba_name(name):
    m = re.search(r"\bd/?b/?a\b\s*(.+)$", (name or "").lower())
    return norm_name(m.group(1)) if m else ""


# ---------------------------------------------------------------- employer records

def _int(x):
    try:
        return int(str(x).replace(",", "").strip() or 0)
    except ValueError:
        return 0


def read_uscis():
    """-> ({norm: {"names": Counter, "years": {fy: {initial_approval, initial_denial, continuing_approval, continuing_denial}}}},
    the fiscal years found, sorted)"""
    out = collections.defaultdict(lambda: {"names": collections.Counter(), "years": collections.defaultdict(collections.Counter),
                                           "states": collections.Counter()})
    files = sorted(glob.glob(str(common.DATA / "uscis" / "h1b_datahubexport-*.csv")))
    years = set()
    for f in files:
        with open(f, newline="", encoding="utf-8-sig", errors="replace") as fh:
            for r in csv.DictReader(fh):
                name = r.get("Employer") or r.get("Employer (Petitioner) Name") or ""
                key = norm_name(name)
                if not key:
                    continue
                fy = str(r.get("Fiscal Year") or "").strip()
                if re.fullmatch(r"\d{4}", fy):
                    years.add(fy)
                e = out[key]
                e["names"][name.strip()] += 1
                y = e["years"][fy]
                y["initial_approval"] += _int(r.get("Initial Approval"))
                y["initial_denial"] += _int(r.get("Initial Denial"))
                y["continuing_approval"] += _int(r.get("Continuing Approval"))
                y["continuing_denial"] += _int(r.get("Continuing Denial"))
                if r.get("State"):
                    e["states"][r["State"].strip()] += 1
                d = dba_name(name)
                if d and d != key:
                    out[d]["names"][name.strip()] += 0      # make the DBA name findable; counted under the legal name
                    out[d].setdefault("alias_of", key)
    # The years come from the rows' Fiscal Year column, not from the file names (as they did until 12/11): the counts
    # are stored under the column's year, and "recent" (shown to users as "approvals in FY2022-23") is the last two
    # of these years. A file saved under another name would otherwise leave every recent count at 0 without a word.
    return out, sorted(years)


def read_lca():
    """DOL LCA disclosure files (xlsx or csv) in data/lca/, H-1B rows only.
    -> {norm: {"names", "years": {fy: Counter(certified, denied, withdrawn)}, "titles": Counter, "soc": Counter, "wages": {title: [..]}}}"""
    files = sorted(glob.glob(str(common.DATA / "lca" / "*.xlsx")) + glob.glob(str(common.DATA / "lca" / "*.csv")))
    out = collections.defaultdict(lambda: {"names": collections.Counter(), "years": collections.defaultdict(collections.Counter),
                                           "titles": collections.Counter(), "soc": collections.Counter(),
                                           "states": collections.Counter(), "wages": collections.defaultdict(list)})
    years = set()
    for f in files:
        fy_m = re.search(r"FY(\d{4})", f, re.I)
        for r in _rows(f):
            if str(r.get("VISA_CLASS", "")).strip().upper() not in ("H-1B", "H1B"):
                continue
            name = str(r.get("EMPLOYER_NAME") or "").strip()
            key = norm_name(name)
            if not key:
                continue
            fy = fy_m.group(1) if fy_m else str(r.get("RECEIVED_DATE", ""))[:4]
            years.add(fy)
            st = str(r.get("CASE_STATUS", "")).lower()
            e = out[key]
            e["names"][name] += 1
            if st.startswith("certified") and "withdrawn" not in st:
                e["years"][fy]["certified"] += 1
                title = str(r.get("JOB_TITLE") or "").strip().title()
                e["titles"][title] += 1
                e["soc"][(str(r.get("SOC_CODE") or "").strip(), str(r.get("SOC_TITLE") or "").strip().title())] += 1
                e["states"][str(r.get("WORKSITE_STATE") or "").strip()] += 1
                w = _wage(r)
                if w:
                    e["wages"][title].append(w)
            elif "denied" in st:
                e["years"][fy]["denied"] += 1
            elif "withdrawn" in st:
                e["years"][fy]["withdrawn"] += 1
    return out, sorted(years)


def _rows(path):
    if path.endswith(".csv"):
        with open(path, newline="", encoding="utf-8-sig", errors="replace") as fh:
            yield from csv.DictReader(fh)
        return
    import openpyxl
    wb = openpyxl.load_workbook(path, read_only=True)
    ws = wb.active
    it = ws.iter_rows(values_only=True)
    head = [str(h or "").strip().upper() for h in next(it)]
    for row in it:
        yield dict(zip(head, row))


def _wage(r):
    try:
        w = float(str(r.get("WAGE_RATE_OF_PAY_FROM") or "").replace(",", "").replace("$", ""))
    except ValueError:
        return None
    unit = str(r.get("WAGE_UNIT_OF_PAY") or "").lower()
    return w * {"hour": 2080, "week": 52, "bi-weekly": 26, "month": 12}.get(unit, 1) if w else None


def build_employers():
    uscis, uscis_years = read_uscis()
    lca, lca_years = read_lca()
    u_recent = sorted(uscis_years)[-RECENT_YEARS:]
    l_recent = lca_years[-RECENT_YEARS:]
    emps = {}
    for key in set(uscis) | set(lca):
        u, l = uscis.get(key), lca.get(key)
        if u and u.get("alias_of") and not l:
            continue
        names = collections.Counter()
        for src in (u, l):
            if src:
                names.update(src["names"])
        approvals = {fy: dict(c) for fy, c in sorted((u or {}).get("years", {}).items())}
        lca_by_year = {fy: dict(c) for fy, c in sorted((l or {}).get("years", {}).items())}
        u_recent_n = sum(approvals.get(fy, {}).get("initial_approval", 0) + approvals.get(fy, {}).get("continuing_approval", 0)
                         for fy in u_recent)
        l_recent_n = sum(lca_by_year.get(fy, {}).get("certified", 0) for fy in l_recent)
        u_last = max((int(fy) for fy, c in approvals.items() if c.get("initial_approval", 0) + c.get("continuing_approval", 0)), default=None)
        l_last = max((int(fy) for fy, c in lca_by_year.items() if c.get("certified")), default=None)
        top_titles = []
        if l:
            for t, n in l["titles"].most_common(8):
                ws = sorted(l["wages"].get(t, []))
                top_titles.append({"title": t, "n": n, "median_wage": round(ws[len(ws) // 2]) if ws else None})
        emps[key] = {
            "employer_id": key,
            "display_name": names.most_common(1)[0][0] if names else key,
            "approvals_by_year": approvals,
            "lca_by_year": lca_by_year,
            "recent_approvals": u_recent_n,
            "recent_lca": l_recent_n,
            "lca_recent": l_recent_n,
            "last_year": max([y for y in (u_last, l_last) if y] or [0]) or None,
            "last_lca_year": l_last,
            "top_titles": top_titles,
            "top_soc": [{"soc": s[0], "name": s[1], "n": n} for s, n in (l["soc"].most_common(5) if l else [])],
            "top_states": [s for s, _ in ((l or u)["states"].most_common(5))],
            "sources": ([{"source": "USCIS H-1B Employer Data Hub", "years": f"FY{uscis_years[0]}-FY{uscis_years[-1]}"}] if u and uscis_years else [])
                       + ([{"source": "DOL LCA disclosure data", "years": f"FY{lca_years[0]}-FY{lca_years[-1]}"}] if l and lca_years else []),
        }
    aliases = {k: v["alias_of"] for k, v in uscis.items() if v.get("alias_of") and v["alias_of"] in emps}
    return emps, aliases, {"uscis_years": uscis_years, "uscis_recent": u_recent, "lca_years": lca_years, "lca_recent": l_recent}


# ---------------------------------------------------------------- matching board companies to employers

EXTRA = re.compile(r"\b(labs?|technologies|technology|tech|software|systems|ai|io|hq|health|bio|therapeutics|"
                   r"pharmaceuticals|financial|finance|capital|robotics|security|data|cloud|platforms?|solutions|"
                   r"services|studios?|games|media|network|networks|energy|motors|industries|markets|operating|operations|"
                   r"innovations?|enterprises|digital|interactive|aviation|aerospace|automation)\b")
GENERIC = {"apex", "atlas", "summit", "pioneer", "nova", "vertex", "zeta", "alpha", "beta", "delta", "omega", "orbit",
           "spark", "pulse", "bolt", "together", "general", "united", "american", "national",
           "global", "first", "advanced", "modern", "open", "clear", "bright", "true", "one", "core", "prime"}


# Of EXTRA, the words that say nothing about what a company does. A one-word board name may gain only these by rule:
# "notion" -> "notion labs", but not "gemini" -> "gemini health" or "loop" -> "loop capital markets".
FILLER = re.compile(r"\b(labs?|technologies|technology|tech|software|ai|io|hq|operating|operations|platforms?|innovations?)\b")


def employer_weight(e):
    return (e["recent_approvals"] or 0) + (e["recent_lca"] or 0) + 1


MANUAL = json.load(open(common.ROOT / "pipeline" / "employer_aliases.json"))   # board name -> filing name, checked by hand

# What Claude answered when asked whether a filer is the company on the board (checked once, kept in git):
# {normalized board name: {"employer": filer key or null, "confidence": high|medium|low, "reason", "model", "date"}}
MATCHES_FILE = common.REF / "employer_matches.json"
MATCHES = None            # read on first use


def load_matches():
    """The adjudicated matches, {} when the file is not there yet (the name rules then decide alone)."""
    if not MATCHES_FILE.exists():
        return {}
    return json.load(open(MATCHES_FILE, encoding="utf-8"))


def adjudicated(n):
    """The model's answer for one normalized board name, or None."""
    global MATCHES
    if MATCHES is None:
        MATCHES = load_matches()
    return MATCHES.get(n)


def rule_match(n, emps, by_first):
    """The name rules, for a board name nobody has checked: n is not a filer's name itself. -> (employer_id or None,
    method, why not). They were wrong too often on 12/10 (Mercury -> MERCURY SYSTEMS INC, The Real Deal -> REAL DEAL
    AUTO 1 LLC), and a wrong match shows a stranger's H-1B record on the badge, so they now match only where the
    name leaves no choice; the checked answers in pipeline/ref/employer_matches.json settle the rest.
      one_word    a one-word board name matches only when a single filer starts with that word and the rest of the
                  filer's name is filler ("notion" -> "notion labs"). Not "gemini" -> "gemini health": an industry
                  word names a different company as often as the same one.
      ambiguous   a one-word board name with several such filers ("mercury": systems, technologies, data) is no match;
                  the heaviest filer used to win.
      prefix      "the filer's name starts with the board name, whatever follows" is gone: the name alone cannot tell
                  "gibson dunn" -> "gibson dunn and crutcher" from "core one" -> "core one physical therapy ...".
    Words like "labs" are dropped from the board name only at its end and only when two or more other words are
    left ("oliver wyman labs" -> "oliver wyman"); "cato networks" -> "cato" (The Cato Corporation, a clothing chain)
    is no match any more."""
    toks = n.split()
    s = re.sub(r"\s+", " ", EXTRA.sub(" ", n)).strip()
    if s != n and len(s.split()) > 1 and n.startswith(s + " ") and s in emps:
        return s, "stripped", ""
    if len(n) < 3:
        return None, "none", ""
    cands = [k for k in by_first.get(toks[0], []) if k.split()[:len(toks)] == toks]
    # the rest of the filing name is only words like "labs", "technologies", "systems"
    clean = [k for k in cands if not EXTRA.sub(" ", " ".join(k.split()[len(toks):])).strip()]
    if not clean:
        return None, "none", "prefix" if cands and len(toks) > 1 else ""
    if len(toks) > 1:
        return max(clean, key=lambda k: employer_weight(emps[k])), "stripped", ""
    if len(clean) > 1:
        return None, "none", "ambiguous"
    if len(cands) > 1 or FILLER.sub(" ", " ".join(clean[0].split()[1:])).strip():
        return None, "none", "one_word"
    return clean[0], "stripped", ""


def match_why(company, emps, aliases, by_first):
    """-> (employer_id or None, method, why not). First rule that applies:
      manual     the hand-checked list (employer_aliases.json)
      verified   the model said, with high confidence, that this filer is the company (employer_matches.json)
      exact      a filer has exactly this name
      dba        a filer does business under this name
      none       the model said no filer is the company (confidence high or medium): the name rules are not asked
                 (why "rejected")
      stripped   the name rules (rule_match); a model answer that settles nothing (a pick it was not sure of, a "none"
                 it was not sure of) leaves the name to them
    why is "" for a match or a plain miss, else what kept the rules from matching: rejected, ambiguous, one_word,
    prefix."""
    n = norm_name(company)
    if n in MANUAL and norm_name(MANUAL[n]) in emps:
        return norm_name(MANUAL[n]), "manual", ""
    if not n:
        return None, "none", ""
    m = adjudicated(n) or {}
    if m.get("employer") and m.get("confidence") == "high" and m["employer"] in emps:
        return m["employer"], "verified", ""
    if n in emps:
        return n, "exact", ""
    if n in aliases:
        return aliases[n], "dba", ""
    if m and not m.get("employer") and m.get("confidence") in ("high", "medium"):
        return None, "none", "rejected"
    return rule_match(n, emps, by_first)


def match_employer(company, emps, aliases, by_first):
    """-> (employer_id or None, method)."""
    return match_why(company, emps, aliases, by_first)[:2]


def match_counts(companies, emps, aliases, by_first):
    """Distinct board companies per match method, and per reason the rules did not match -> (Counter, Counter)."""
    methods, whys = collections.Counter(), collections.Counter()
    for c in set(companies):
        _, method, why = match_why(c, emps, aliases, by_first)
        methods[method] += 1
        if why:
            whys[why] += 1
    return methods, whys


def index_first(emps):
    by = collections.defaultdict(list)
    for k in emps:
        by[k.split()[0]].append(k)
    return by


# ---------------------------------------------------------------- the status of one job

NO_SPONSOR = re.compile(r"(not|unable to|cannot|can't|won't|will not|do not|does not|are not able to)\s+(?:be able to\s+)?"
                        r"(?:provide|offer|sponsor|support)[^.]{0,60}(sponsor|visa)|without (?:\w+ ){0,5}?sponsorship|"
                        r"\b(?:not|unable to|cannot|can't|won't|don't|doesn't)\s+(?:be able to\s+)?sponsor\b|"
                        r"\bno (?:work )?(?:visa )?(?:or work permit )?sponsorship|not eligible for (?:visa )?sponsorship|"
                        r"sponsorship (?:is )?not (?:available|offered|provided)", re.I)
YES_SPONSOR = re.compile(r"(?:will|can|able to|happy to|do|does|may)\s+(?:consider\s+)?(?:provide\s+|offer\s+)?sponsor(?:ship)?\b|"
                         r"visa sponsorship (?:is )?(?:available|offered|provided)|sponsorship available|"
                         r"we sponsor|open to sponsoring|h-?1b sponsorship (?:is )?(?:available|provided)|\boffers? (?:h-?1b |visa )?sponsorship", re.I)
_CLEAR = r"(?:an? )?(?:active )?(?:u\.?s\.? )?(?:government |federal |dod )?(?:security|secret|top secret|ts/sci)(?: security)? clearance"
CITIZEN = re.compile(r"(?:must|required to) be (?:a )?(?:u\.?s\.? citizen|united states citizen)|us citizenship (?:is )?required|"
                     r"u\.s\. citizenship (?:is )?required|requires? (?:an? )?(?:active )?(?:secret|top secret|ts/sci)|"
                     r"active (?:secret|top secret|ts/sci) (?:security )?clearance|security clearance (?:is )?required|"
                     r"(?:must|required to) be (?:a )?u\.?s\.? person|"
                     r"(?:must|required to) (?:be|hold) (?:a )?(?:u\.?s\.? )?(?:lawful )?(?:permanent resident|green card)|"
                     r"(?:u\.?s\.? citizens?|green card holders?|(?:lawful )?permanent residents?)"
                     r"(?:,? (?:and|or) (?:u\.?s\.? )?(?:citizens?|green card holders?|(?:lawful )?permanent residents?))* only|"
                     r"(?:ability|able|eligib\w*) (?:to|for) (?:obtain|get|receive|hold)(?: and maintain)? " + _CLEAR, re.I)
# "Candidates who now or in the future require sponsorship will not be considered": a requirement read only with a
# refusal in the same sentence ("Will you now or in the future require sponsorship?" alone is a form question).
NEEDS_SPONSOR = re.compile(r"requir\w*\s+(?:\w+\s+){0,3}?sponsorship", re.I)
REFUSAL = re.compile(r"\bnot\b|n't|\bunable\b|\bineligible\b|\bcannot\b|\bno\b", re.I)
# F-1 students on OPT or CPT welcome. Upper case only: "opt in", "opt out" are other words, and CPT is also a
# medical billing code, so a sentence counts only when it also says they are welcome, eligible or accepted.
OPT_WORD = re.compile(r"\b(?:STEM[- ])?OPT\b(?![- ]?(?:in|out)\b)|\bCPT\b|\bF-?1\b(?= (?:visa|student|status|holder))")
OPT_YES = re.compile(r"welcome|encourage|eligible|accept|consider|open to|can apply|may apply|support|sponsor", re.I)


OR_AUTHORIZED = re.compile(r"\bor\b[^.]{0,80}?(?:authori[sz]ed to work|eligible to work|work authori[sz]ation|employment authori[sz]ation|right to work|work permit)", re.I)
VISA_WORD = re.compile(r"visa|h-?1b|immigra|green card|work authori[sz]ation|employment authori[sz]ation|sponsorship", re.I)


def jd_signals(text):
    """Regex reading of the JD, used until (and as a check on) the Claude parse.
    -> {citizens_only, stance (will_not_sponsor | sponsors | not_mentioned), quote, opt, opt_quote}"""
    text = text or ""

    def sentence(m):
        # a sentence ends at a full stop, a line break or a bullet
        a = max(text.rfind(c, 0, m.start()) for c in (". ", "\n", "•", "(")) + 1
        ends = [i for i in (text.find(c, m.end()) for c in (". ", "\n", "•", ")")) if i > 0]
        b = min(ends) if ends else m.end() + 120
        return text[a:b + 1].strip(" -•()\n")[:300]
    out = {"citizens_only": False, "stance": "not_mentioned", "quote": None, "opt": False, "opt_quote": None}
    # "must be a U.S. citizen, permanent resident, or otherwise authorized to work" is open to visa holders too
    m = next((x for x in CITIZEN.finditer(text) if not OR_AUTHORIZED.search(sentence(x))), None)
    if m:
        out["citizens_only"], out["quote"] = True, sentence(m)
    m = NO_SPONSOR.search(text) or next((x for x in NEEDS_SPONSOR.finditer(text) if REFUSAL.search(sentence(x))), None)
    if m:
        out["stance"], out["quote"] = "will_not_sponsor", out["quote"] or sentence(m)
    else:
        m = YES_SPONSOR.search(text)
        # "You will sponsor cross-team initiatives" is not about visas: the sentence must say what is sponsored
        if m and VISA_WORD.search(sentence(m)) and not re.search(r"\bnot\b|n't|unable|\bno\b|\bnor\b", sentence(m), re.I):
            out["stance"], out["quote"] = "sponsors", out["quote"] or sentence(m)
    for m in OPT_WORD.finditer(text):
        s = sentence(m)
        if OPT_YES.search(s) and not REFUSAL.search(s):
            out["opt"], out["opt_quote"] = True, s
            break
    return out


US_PERSON = re.compile(r"U\.?\s?S\.?\s+persons?|U\.?\s?S\.?\s+citizens?|\bcitizenship\b|permanent residen|green card", re.I)
SECURITY = re.compile(r"security clearance|\bsecret\b|TS/SCI|\bSCI\b|public trust|polygraph|\bDoD\b|\bDOW\b|clearance level|"
                      r"\bcleared\b|\b(DOE )?[QL] clearance|government clearance|federal clearance|national security", re.I)


def export_bar_of(wa):
    """Does the export-control clause bar non-US persons? ITAR does, even with "or be eligible to obtain the required
    authorizations" (a State Department license for a non-US person is rare: SpaceX, Epirus in the 12/10 evaluation).
    Otherwise only when the clause asks for US person status; "may need an export license" (EAR country groups) or
    "involves export-controlled technology" alone is a caution, shown on the job page, not a bar."""
    if not wa.get("export_control") and not wa.get("export_license_by_nationality"):
        return False
    q = wa.get("quote") or ""
    if re.search(r"\bITAR\b|International Traffic in Arms|Department of State", q, re.I):
        return True
    if not wa.get("export_control"):
        return False
    stated = wa.get("citizenship", "none_stated") != "none_stated"
    if wa.get("export_license_by_nationality") and not stated:
        return False
    return stated or bool(US_PERSON.search(q))


def status_for(parsed, signals, employer, method, meta, text=None):
    """-> (status, detail). parsed: the Claude parse or None; signals: jd_signals(); employer: record or None;
    text: the posting, to check that a clearance the parse read is a security clearance (not a background check)."""
    if parsed:
        wa = parsed.get("work_authorization") or {}
        sp = parsed.get("sponsorship") or {}
        export_bar = export_bar_of(wa)
        clearance = wa.get("clearance") in ("required", "ability_to_obtain") and (
            text is None or bool(SECURITY.search((wa.get("quote") or "") + " " + text)))
        citizens = wa.get("citizenship") in ("us_citizen", "citizen_or_permanent_resident") or clearance or export_bar
        stance, quote = sp.get("stance", "not_mentioned"), sp.get("quote") or wa.get("quote")
        if citizens:
            quote = wa.get("quote") or quote
        read_by = "claude"
        # The rules read the same posting. Where the two disagree, the answer that promises less to a student wins:
        # a "no" or a citizens-only sentence either one found stands, and "sponsors" stands only when the AI read it.
        stricter = []
        if signals and signals["citizens_only"] and not citizens:
            citizens, quote = True, signals["quote"]
            stricter.append("citizens_only")
        if signals and signals["stance"] == "will_not_sponsor" and stance != "will_not_sponsor":
            stance, quote = "will_not_sponsor", (quote if citizens else None) or signals["quote"]
            stricter.append("will_not_sponsor")
    else:
        citizens, stance, quote, read_by = signals["citizens_only"], signals["stance"], signals["quote"], "rules"
        stricter = []
    detail = {"jd_quote": quote, "jd_read_by": read_by, "match": method}
    if stricter:
        detail["rules_stricter"] = stricter     # the AI's reading was overruled by a stricter sentence the rules found
    # the posting says students on OPT or CPT are welcome: read by rules (which ask for "welcome", "eligible" and the
    # like, and no refusal); an AI parse that says the posting never mentions OPT or CPT takes the tag away
    if signals and signals.get("opt") and not (parsed and parsed.get("opt_cpt_mentioned") is False):
        detail["opt"], detail["opt_quote"] = True, signals.get("opt_quote")
    if parsed and not citizens and ((parsed.get("work_authorization") or {}).get("export_license_by_nationality")
                                    or (parsed.get("work_authorization") or {}).get("export_control")):
        # some nationalities may need an export license (EAR country groups, export-controlled technology without a US
        # person requirement): shown as a caution, the job is not hidden
        detail["export_license"] = True
        detail["export_quote"] = (parsed.get("work_authorization") or {}).get("quote")
    if employer:
        detail.update(employer=employer["display_name"], approvals_by_year=employer["approvals_by_year"],
                      lca_by_year=employer["lca_by_year"], last_year=employer["last_year"], sources=employer["sources"],
                      recent_approvals=employer["recent_approvals"], recent_lca=employer["recent_lca"],
                      top_titles=employer["top_titles"][:5])
    detail["recent_years"] = meta
    if citizens:
        return "citizens_only", detail
    if stance == "will_not_sponsor":
        return "jd_no", detail
    if stance == "sponsors":
        return "jd_yes", detail
    if employer:
        n = max(employer["recent_approvals"], employer["recent_lca"])
        if n >= STRONG:
            return "history_strong", detail
        if n > 0:
            return "history_some", detail
        if employer["last_year"]:
            return "history_old", detail
    return "no_record", detail


# ---------------------------------------------------------------- the built employers file

MIN_EMPLOYERS = 10000     # the 12/09 build has 81,884; far fewer means the source files were missing or cut short
EMPLOYERS = common.DATA / "employers.json"
EMPLOYERS_REF = common.REF / "employers.json.gz"


def load_employers(minimum=MIN_EMPLOYERS):
    """-> {"employers", "aliases", "meta"} from data/employers.json, else from the copy kept in git
    (pipeline/ref/employers.json.gz, used unless you built your own from newer USCIS files).
    Raises when there is no file or it holds too few employers: with no employers every job without a sponsorship
    sentence would be written as no_record, and users who need sponsorship would see those jobs ranked last."""
    if EMPLOYERS.exists():
        src, d = EMPLOYERS, json.load(open(EMPLOYERS, encoding="utf-8"))
    elif EMPLOYERS_REF.exists():
        with gzip.open(EMPLOYERS_REF, "rt", encoding="utf-8") as f:
            src, d = EMPLOYERS_REF, json.load(f)
    else:
        raise RuntimeError(f"no employers file: neither {EMPLOYERS} nor {EMPLOYERS_REF} exists")
    n = len(d.get("employers") or {}) if isinstance(d, dict) else 0
    if n < minimum:
        raise RuntimeError(f"employers file {src} holds {n} employers, under the minimum of {minimum}")
    d.setdefault("aliases", {})
    d.setdefault("meta", {})
    return d


def write_ref():
    """data/employers.json -> pipeline/ref/employers.json.gz, the copy that goes into git. Run it after sponsor.py
    has rebuilt the file from a new fiscal year. The gzip header carries no time, so the same data gives the same
    bytes and git shows a change only when the data changed."""
    if not EMPLOYERS.exists():
        raise SystemExit(f"{EMPLOYERS} does not exist: build it first (python3 pipeline/sponsor.py)")
    d = json.load(open(EMPLOYERS, encoding="utf-8"))
    if len(d.get("employers") or {}) < MIN_EMPLOYERS:
        raise SystemExit(f"{EMPLOYERS} holds {len(d.get('employers') or {})} employers, under {MIN_EMPLOYERS}: not copied")
    raw = json.dumps(d, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    EMPLOYERS_REF.parent.mkdir(parents=True, exist_ok=True)
    with open(EMPLOYERS_REF, "wb") as f, gzip.GzipFile(filename="", mode="wb", fileobj=f, compresslevel=9, mtime=0) as z:
        z.write(raw)
    print(f"wrote {EMPLOYERS_REF}: {len(d['employers'])} employers, {EMPLOYERS_REF.stat().st_size / 1e6:.1f} MB")


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--ref", action="store_true", help="only copy data/employers.json to pipeline/ref/employers.json.gz (no rebuild)")
    a = ap.parse_args(argv)
    if a.ref:
        return write_ref()
    emps, aliases, meta = build_employers()
    if len(emps) < MIN_EMPLOYERS:
        # without the USCIS files the build is empty and used to overwrite a good file without a word
        raise SystemExit(f"built only {len(emps)} employers (under {MIN_EMPLOYERS}): are the files in data/uscis/ there? "
                         f"{EMPLOYERS} was not touched")
    json.dump({"employers": emps, "aliases": aliases, "meta": meta}, open(EMPLOYERS, "w"), ensure_ascii=False)
    print(f"employers {len(emps)}; aliases {len(aliases)}; years {meta}")
    jobs = common.read_jsonl_gz(common.DATA / "jd.jsonl.gz")
    parsed = {r["group_key"]: r["parsed"] for r in common.read_jsonl_gz(common.DATA / "parsed.jsonl.gz")}
    by_first = index_first(emps)
    st, methods, matched = collections.Counter(), collections.Counter(), {}
    for j in jobs:
        if j["company"] not in matched:
            matched[j["company"]] = match_employer(j["company"], emps, aliases, by_first)
        eid, method = matched[j["company"]]
        methods[method] += 1
        s, _ = status_for(parsed.get(j["group_key"]), jd_signals(j["text"]), emps.get(eid), method, meta, j["text"])
        st[s] += 1
    comp = collections.Counter(m for _, m in matched.values())
    print(f"jobs {len(jobs)}; status {dict(st.most_common())}")
    print(f"companies {len(matched)}; matched by {dict(comp)}")


if __name__ == "__main__":
    sys.exit(main())
