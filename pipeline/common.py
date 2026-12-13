"""Shared pieces of the job pipeline: folders, the API key, HTTP for the job boards, US places, title tests, text.

Python's standard library only: nothing to install.

Folders
  pipeline/ref/     reference data kept in git (the H-1B employers file, matched company names)
  pipeline/.work/   this computer's working files: the board cache, the parses, the last run (not in git)
  pipeline/out/     what the web app imports: jobs.v1.jsonl.gz and employers.v1.jsonl.gz (not in git)
Set OJ_PIPELINE_WORK or OJ_PIPELINE_OUT to put the last two somewhere else.

The only key the pipeline can use is ANTHROPIC_API_KEY, and only with --ai: from the environment, else from the
.env.local file at the top of the repository (the same file the web app reads). Without --ai nothing needs a key.
"""
import gzip
import hashlib
import html
import json
import os
import re
import ssl
import urllib.error
import urllib.request
from pathlib import Path

PIPE = Path(__file__).resolve().parent
ROOT = PIPE.parent
REF = PIPE / "ref"
WORK = Path(os.environ.get("OJ_PIPELINE_WORK") or PIPE / ".work")
OUT = Path(os.environ.get("OJ_PIPELINE_OUT") or PIPE / "out")
# sponsor.py builds the employers file from USCIS downloads it finds here (see pipeline/README.md)
DATA = WORK


def ensure_dirs():
    for d in (WORK, OUT):
        d.mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------- the key (only for --ai)

def env_value(name):
    """A value from the environment, else from ROOT/.env.local (KEY=value lines; # starts a comment)."""
    if os.environ.get(name):
        return os.environ[name].strip()
    f = ROOT / ".env.local"
    if f.exists():
        for line in f.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip() == name:
                return v.strip().strip('"').strip("'")
    return ""


# ---------------------------------------------------------------- HTTP

def _ssl():
    try:
        import certifi   # used when present (python.org builds on macOS ship without system certificates)
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


SSL = _ssl()
UA = "open-jobhunt/1.0 (+https://github.com; reads public job board APIs)"


def get_json(url, timeout=60, etag=None):
    """GET a JSON document. -> (data, etag). data is None when the server answered 304 (unchanged since etag)."""
    h = {"User-Agent": UA, "Accept": "application/json"}
    if etag:
        h["If-None-Match"] = etag
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=timeout, context=SSL) as r:
            return json.loads(r.read()), r.headers.get("ETag")
    except urllib.error.HTTPError as e:
        if e.code == 304:
            return None, etag
        raise


def post_json(url, body, headers, timeout=120):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "User-Agent": UA, **headers})
    with urllib.request.urlopen(req, timeout=timeout, context=SSL) as r:
        return json.loads(r.read())


# ---------------------------------------------------------------- places

US_STATES = ("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH "
             "OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC").split()
STATE_NAMES = ("alabama alaska arizona arkansas california colorado connecticut delaware florida georgia hawaii idaho "
               "illinois indiana iowa kansas kentucky louisiana maine maryland massachusetts michigan minnesota "
               "mississippi missouri montana nebraska nevada new.hampshire new.jersey new.mexico new.york "
               "north.carolina north.dakota ohio oklahoma oregon pennsylvania rhode.island south.carolina south.dakota "
               "tennessee texas utah vermont virginia washington west.virginia wisconsin wyoming").split()
US_WORDS = ["united states", "usa", "u.s.", "us-", " us ", "san francisco", "new york", "nyc", "seattle", "austin", "boston",
            "los angeles", "denver", "atlanta", "miami", "dallas", "palo alto", "mountain view", "bay area", "san jose",
            "sunnyvale", "menlo park", "redwood city", "houston", "philadelphia", "phoenix", "san diego", "portland",
            "salt lake", "raleigh", "chicago", "north america", "americas"]
ELSEWHERE = re.compile(r"\b(?:vancouver|british columbia|ontario|montreal|quebec|emea|europe|uk|united kingdom|london|canada|"
                       r"toronto|india|latam|germany|berlin|france|paris|ireland|dublin|australia|sydney|japan|tokyo|"
                       r"singapore|brazil|mexico|israel|poland|spain|netherlands|amsterdam|korea|seoul|dubai|uae|sweden|"
                       r"switzerland|portugal|italy|denmark|norway|finland|austria|bangalore|bengaluru|taiwan|colombia|"
                       r"argentina|chile|philippines|vietnam|indonesia|malaysia|thailand|pakistan|new zealand|china|"
                       r"hong kong|hyderabad|pune|mumbai|delhi|chennai|costa rica|romania|ukraine|serbia|greece|turkey)\b")
STATE_RE = re.compile(r"(?:,\s*|\s-\s)(" + "|".join(US_STATES) + r")\b(?!\.)")
STATE_NAME_RE = re.compile(r"\b(" + "|".join(STATE_NAMES) + r")\b")


def us_place(loc):
    """'us' when the board location names a US place (or is only "remote" with no other country), 'maybe' when it
    names the US and another country, '' when it names only places elsewhere or nothing."""
    loc = loc or ""
    l = " " + loc.lower() + " "
    us = any(w in l for w in US_WORDS) or bool(STATE_RE.search(loc)) or bool(STATE_NAME_RE.search(l))
    other = bool(ELSEWHERE.search(l))
    if us:
        return "maybe" if other else "us"
    if re.search(r"\bremote\b|\banywhere\b", l) and not other:
        return "maybe"
    return ""


def states_in(loc):
    out = set(STATE_RE.findall(loc or ""))
    l = (loc or "").lower()
    for i, name in enumerate(STATE_NAMES):
        if re.search(r"\b" + name + r"\b", l):
            out.add(US_STATES[i] if i < len(US_STATES) else "")
    return sorted(s for s in out if s)


# ---------------------------------------------------------------- titles

SENIOR = re.compile(r"\b(senior|sr|staff|principal|lead|leader|manager|mgr|director|head|vp|vice president|chief|"
                    r"architect|distinguished|fellow|partner|executive|supervisor|superintendent|attorney|counsel|"
                    r"physician|surgeon|professor|iii|iv|ii|l[4-9]|level [2-9])\b", re.I)
# Jobs that do not ask for a degree cannot be an H-1B "specialty occupation", so they are of little use to an
# international student. Dropped by title before anything is read.
NO_DEGREE = re.compile(r"\b(driver|cdl|cashier|retail|store|barista|cook|chef|server|bartender|host|hostess|dishwasher|"
                       r"janitor|custodian|housekeep\w*|cleaner|security officer|guard|delivery|courier|mover|installer|"
                       r"mechanic|laborer|labourer|forklift|picker|packer|warehouse|stocker|crew member|caregiver|cna|hha|"
                       r"home health aide|nurse aide|nursing assistant|medical assistant|caretaker|receptionist|front desk|"
                       r"valet|porter|groundskeeper|landscap\w*|painter|plumber|electrician|welder|carpenter|hvac|roofer|"
                       r"technician|tech|cosmetologist|stylist|nanny|tutor|lifeguard|dental assistant|phlebotomist|"
                       r"pharmacy technician|veterinary assistant|kennel|groomer|seasonal|part[- ]time|per diem|prn|lpn|"
                       r"rn|registered nurse|nurse|therapist|veterinarian|optometr\w*|pharmacist|dentist|hygienist|"
                       r"personal trainer|team member|sales associate|cookie crew)\b", re.I)


def title_ok(title):
    """'' when the title is worth reading, else why not."""
    if SENIOR.search(title or ""):
        return "senior"
    if NO_DEGREE.search(title or ""):
        return "no degree"
    return ""


def norm_title(title):
    return re.sub(r"[^a-z0-9]+", " ", (title or "").lower()).strip()


def group_key(company, title):
    return (company or "").strip().lower() + "|" + norm_title(title)


# ---------------------------------------------------------------- text and files

def html_to_text(h):
    """Posting HTML -> plain text that keeps headings and bullets on their own lines."""
    if not h:
        return ""
    t = html.unescape(h)
    if "<" in t and ">" in t and re.search(r"&lt;|&gt;", h):   # Greenhouse sends escaped HTML
        t = html.unescape(t)
    t = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", t)
    t = re.sub(r"(?i)<li[^>]*>", "\n- ", t)
    t = re.sub(r"(?i)<br\s*/?>|</p>|</div>|</h[1-6]>|</ul>|</ol>|<h[1-6][^>]*>", "\n", t)
    t = re.sub(r"<[^>]+>", " ", t)
    t = re.sub(r"[ \t ]+", " ", t)
    t = re.sub(r"\n\s*\n\s*(\n\s*)+", "\n\n", t)
    return "\n".join(line.strip() for line in t.splitlines()).strip()


def sha(text):
    return hashlib.sha256((text or "").encode()).hexdigest()


def write_jsonl_gz(path, rows):
    """Written to a temporary file first, so a run stopped half way never leaves a cut-off file behind."""
    path = Path(path)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as z:
        for r in rows:
            z.write((json.dumps(r, ensure_ascii=False) + "\n").encode("utf-8"))
    os.replace(tmp, path)


def read_jsonl_gz(path):
    if not Path(path).exists():
        return []
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]
