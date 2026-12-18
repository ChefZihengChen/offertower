"""The optional second source of jobs: public data that someone else collected (Stapply), already downloaded and cut
down to the companies in pipeline/extra_sources.json by the web app's reader. This module only READS the two files the
reader left in pipeline/.work/extra/ and says what run.py should do with them. It never goes on the internet.

  jobs.jsonl.gz   one job per line: {board, id, company, title, location, url, posted, text}
  meta.json       {on, generated_at, checked_at, boards: {board: rows of that company in the data}}

What comes from outside is not trusted: a wrong type, a link that is not https or whose host is not the company's
host in extra_sources.json, a line that is too long or not JSON is skipped and counted. A damaged file never stops a
refresh: the answer is then "do not take new jobs, do not close any" and a sentence that says why.

load() answers with a Result. state is one of
  absent  no meta.json: the switch was never asked; nothing changes
  off     the user switched it off: run.py drops the jobs that came from here
  stale   the data is older than max_age_days: take nothing new, close nothing
  broken  meta.json, the file or extra_sources.json is not usable: same as stale
  ok      jobs holds the postings; boards says which companies the data has rows for
"""
import datetime
import gzip
import json
import re
import urllib.parse
import zlib

import boards as boards_mod
import common

SOURCE = "stapply"
MAX_LINE = 400_000          # bytes in one line of jobs.jsonl.gz (a JD is cut to 20,000 characters later)
MAX_ROWS = 400_000          # lines in the file: the data is about 10,000 jobs; more than this is not our file
MAX_TITLE, MAX_LOCATION, MAX_URL, MAX_ID = 300, 1000, 2000, 200
DEFAULT_MAX_AGE_DAYS = 3
BOARD_RE = re.compile(r"^[a-z][a-z0-9_-]{0,30}:[A-Za-z0-9_./~-]{1,150}$")
LOCALE_RE = re.compile(r"^[a-z]{2}-[A-Za-z]{2}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class Result:
    def __init__(self, state, reason="", jobs=None, boards=None, source_date=None, skipped=None, rows=0):
        self.state, self.reason = state, reason
        self.jobs = jobs or []
        self.taken = len(self.jobs)         # run.py lets go of jobs once they are grouped; this stays
        self.boards = boards or {}          # board -> rows of that company in the data (> 0)
        self.source_date = source_date      # YYYY-MM-DD, the data's generated_at
        self.skipped = skipped or {}        # why rows were left out -> how many
        self.rows = rows                    # lines read from the file

    def summary(self):
        return {"state": self.state, "reason": self.reason, "jobs": self.taken, "rows_read": self.rows,
                "skipped": dict(self.skipped), "source_date": self.source_date}


def extra_dir():
    return common.WORK / "extra"


def parse_time(s):
    """An ISO time as an aware UTC datetime; None when it is not one. Python 3.9 has no 'Z' in fromisoformat."""
    if not isinstance(s, str) or not s or len(s) > 40:
        return None
    try:
        t = datetime.datetime.fromisoformat(s.strip().replace("Z", "+00:00").replace("z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=datetime.timezone.utc)


def load_config():
    """-> (config dict, {board: company dict}); raises ValueError when extra_sources.json is not usable."""
    try:
        cfg = json.load(open(common.PIPE / "extra_sources.json", encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise ValueError(f"extra_sources.json cannot be read ({type(e).__name__})")
    if not isinstance(cfg, dict) or not isinstance(cfg.get("companies"), list):
        raise ValueError("extra_sources.json has no companies list")
    by = {}
    for c in cfg["companies"]:
        if isinstance(c, dict) and all(isinstance(c.get(k), str) and c[k] for k in ("name", "source", "board", "host")):
            by[c["board"]] = c
    if not by:
        raise ValueError("extra_sources.json lists no usable company")
    return cfg, by


def site_of(path):
    """The Workday site in an address path: the first segment, after an optional language one (en-US)."""
    parts = [p for p in path.split("/") if p]
    if len(parts) > 1 and LOCALE_RE.match(parts[0]):
        parts = parts[1:]
    return parts[0].lower() if parts else ""


def url_ok(url, company):
    """https, no user name or odd port, and the host (and for Workday the site) of the company it claims."""
    try:
        u = urllib.parse.urlsplit(url)
        host, port = u.hostname, u.port
    except ValueError:
        return False
    if u.scheme != "https" or not host or u.username is not None or u.password is not None or port not in (None, 443):
        return False
    if host.lower() != company["host"].lower():
        return False
    if company.get("site") and site_of(u.path) != company["site"].lower():
        return False
    return True


def clean_row(raw, by_board, meta_boards):
    """One line of the file -> a posting for run.group(), or the reason it is left out (a string)."""
    if not isinstance(raw, dict):
        return "not an object"
    board, id_, title, url, text = raw.get("board"), raw.get("id"), raw.get("title"), raw.get("url"), raw.get("text")
    loc, posted = raw.get("location"), raw.get("posted")
    if not isinstance(board, str) or board not in by_board:
        return "board not in extra_sources.json"
    if board not in meta_boards:
        return "board not in meta.json"
    if isinstance(id_, bool) or not isinstance(id_, (str, int)) or not str(id_).strip():
        return "bad id"
    id_ = str(id_).strip()
    if len(id_) > MAX_ID or re.search(r"\s", id_):
        return "bad id"
    if not isinstance(title, str) or not title.strip():
        return "bad title"
    if not isinstance(url, str) or len(url) > MAX_URL:
        return "bad url"
    if not isinstance(text, str):
        return "bad text"
    if loc is not None and not isinstance(loc, str):
        return "bad location"
    if posted is not None:
        if not isinstance(posted, str) or not DATE_RE.match(posted):
            return "bad date"
        try:
            datetime.date.fromisoformat(posted)
        except ValueError:
            return "bad date"
    company = by_board[board]
    if not url_ok(url, company):
        return "url not https or host not the company's"
    if company["source"] == "workday":
        # our own Workday reader names a job by the last part of its address (boards.fetch_workday: externalPath), and
        # a job_key is workday:<tenant>/<wdN>/<site>:<that>, so the same job gets the same key from either source
        id_ = [x for x in urllib.parse.urlsplit(url).path.split("/") if x][-1:]
        id_ = id_[0] if id_ else ""
        if not id_ or len(id_) > MAX_ID or re.search(r"\s", id_) or id_.lower() == company["site"].lower():
            return "bad id"
    p = {"board_id": board, "job_key": f"{board}:{id_}", "company": company["name"], "title": title.strip()[:MAX_TITLE],
         "location": (loc or "").strip()[:MAX_LOCATION], "url": url, "posted": posted, "ats": board.split(":", 1)[0],
         "text": text, "meta": {}, "source": SOURCE}
    # the reader only passes US rows, but Apple writes "Cupertino" with no state: a place no US word names is taken as
    # a US place for this test. A place that names another country is still dropped later by build.keep (rules_keep).
    probe = dict(p, location=p["location"] if common.us_place(p["location"]) else (p["location"] + ", United States"))
    if not boards_mod.worth_keeping(probe):
        return "not for us (place, title or text)"
    p["group_key"] = common.group_key(p["company"], p["title"])
    return p


def iter_lines(path):
    """The lines of a gzip file one by one, each at most MAX_LINE bytes (a longer line comes as None). Raises on a file
    that is not gzip or is cut short: the caller then drops everything it read, a half file is not taken as the data."""
    if path.stat().st_size < 20:           # not even a gzip header and trailer: an empty or cut file
        raise ValueError("file too small")
    n = 0
    with gzip.open(path, "rb") as f:
        while True:
            line = f.readline(MAX_LINE + 1)
            if not line:
                return
            if len(line) > MAX_LINE and not line.endswith(b"\n"):
                while True:                          # drop the rest of the long line
                    rest = f.readline(MAX_LINE)
                    if not rest or rest.endswith(b"\n"):
                        break
                line = None
            n += 1
            if n > MAX_ROWS:
                raise ValueError("too many lines")
            yield line


def load(now=None):
    """Read pipeline/.work/extra/ -> Result. Never raises."""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    d = extra_dir()
    mp = d / "meta.json"
    if not mp.exists():
        return Result("absent")
    try:
        meta = json.load(open(mp, encoding="utf-8"))
        if not isinstance(meta, dict):
            raise ValueError("meta.json is not an object")
    except (OSError, ValueError) as e:
        return Result("broken", f"meta.json cannot be read ({type(e).__name__})")
    on = meta.get("on")
    if on is False:
        return Result("off")
    if on is not True:
        return Result("broken", "meta.json: 'on' is not true or false")
    gen = parse_time(meta.get("generated_at"))
    if gen is None:
        return Result("broken", "meta.json: generated_at is not a date")
    source_date = gen.astimezone(datetime.timezone.utc).date().isoformat()
    try:
        cfg, by_board = load_config()
    except ValueError as e:
        return Result("broken", str(e), source_date=source_date)
    max_age = cfg.get("max_age_days")
    max_age = max_age if isinstance(max_age, (int, float)) and not isinstance(max_age, bool) and max_age > 0 else DEFAULT_MAX_AGE_DAYS
    age = now - gen
    if age > datetime.timedelta(days=max_age):
        return Result("stale", f"the data is from {source_date}, more than {max_age:g} days old", source_date=source_date)
    if age < -datetime.timedelta(days=1):
        return Result("broken", "meta.json: generated_at is in the future", source_date=source_date)
    raw_boards = meta.get("boards")
    if not isinstance(raw_boards, dict):
        return Result("broken", "meta.json has no boards", source_date=source_date)
    meta_boards = {b: n for b, n in raw_boards.items()
                   if isinstance(b, str) and b in by_board and isinstance(n, int) and not isinstance(n, bool) and n > 0}
    fp = d / "jobs.jsonl.gz"
    skipped, jobs, seen, n_lines = {}, [], set(), 0
    try:
        for line in iter_lines(fp):          # one line at a time: the whole file is never held as text
            n_lines += 1
            if line is None:
                why = "line too long"
            else:
                try:
                    row = json.loads(line)
                except (ValueError, RecursionError):
                    row, why = None, "not JSON"
                else:
                    row = clean_row(row, by_board, meta_boards)
                    why = row if isinstance(row, str) else ""
            if why:
                skipped[why] = skipped.get(why, 0) + 1
                continue
            if row["job_key"] in seen:
                skipped["duplicate"] = skipped.get("duplicate", 0) + 1
                continue
            seen.add(row["job_key"])
            row["source_date"] = source_date
            jobs.append(row)
    except (OSError, EOFError, ValueError, zlib.error) as e:
        return Result("broken", f"jobs.jsonl.gz cannot be read ({type(e).__name__})", source_date=source_date)
    return Result("ok", jobs=jobs, boards=meta_boards, source_date=source_date, skipped=skipped, rows=n_lines)
