#!/usr/bin/env python3
"""Download the Suda On Line (SOL, https://www.cs.uky.edu/~raphael/sol/) into
data/raw/suda/sol/: every entry's headword, Adler number, Greek (Beta Code), English
translation, notes and keywords, as the site's own search pages (200 entries a page,
one request at a time). Pages already saved are skipped, so a broken run resumes.

SOL's translations and notes: CC BY-NC-SA, crediting SOL and each entry's translator
(both are in the pages). The Greek is Adler's (Teubner, 1928-38).

    python3 scripts/fetch_suda.py [LETTER ...]   (default: all 24, alpha … omega)
"""
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "raw" / "suda" / "sol"
URL = "https://www.cs.uky.edu/~raphael/sol/sol-cgi-bin/search.cgi"
LETTERS = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota",
           "kappa", "lambda", "mu", "nu", "xi", "omicron", "pi", "rho", "sigma", "tau",
           "upsilon", "phi", "chi", "psi", "omega"]
PER_PAGE = 200
PAUSE = 3  # seconds between requests: the site is one university server


def fetch(letter, page):
    q = {"db": "REAL", "search_method": "QUERY", "login": "guest", "enlogin": "guest",
         "user_list": "LIST", "page_num": page, "searchstr": letter, "field": "adlerhw_gr",
         "num_per_page": PER_PAGE, "filter": "Betacode"}
    req = urllib.request.Request(URL + "?" + urllib.parse.urlencode(q),
                                 headers={"User-Agent": "acroaterium/1.0 (personal study tool)"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:
            print(f"  {letter} p{page}: {e}; retrying", file=sys.stderr)
            time.sleep(30 * (attempt + 1))
    raise SystemExit(f"{letter} page {page}: giving up")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    wanted = sys.argv[1:] or LETTERS
    bad = [x for x in wanted if x not in LETTERS]
    if bad:
        raise SystemExit(f"unknown Suda letter(s): {', '.join(bad)}")
    for letter in wanted:
        page, pages = 1, None
        while pages is None or page <= pages:
            path = OUT / f"{letter}_{page:03}.html"
            if path.exists():
                text = path.read_text()
                found = re.search(r"records found:\s*(?:<[^>]+>\s*)*(\d+)", text)
                if not found:
                    raise SystemExit(f"{path}: no record count")
            else:
                text = fetch(letter, page)
                found = re.search(r"records found:\s*(?:<[^>]+>\s*)*(\d+)", text)
                if not found:
                    raise SystemExit(f"{path}: no record count (not cached)")
                tmp = path.with_suffix(".html.tmp")
                tmp.write_text(text)
                tmp.replace(path)
                time.sleep(PAUSE)
            pages = -(-int(found.group(1)) // PER_PAGE)
            n = len(re.findall(r"Adler number:", text))
            print(f"{letter} {page}/{pages}: {n} entries", flush=True)
            page += 1


if __name__ == "__main__":
    main()
