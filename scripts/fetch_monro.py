#!/usr/bin/env python3
"""Download D. B. Monro's A Grammar of the Homeric Dialect (2nd ed., Oxford, 1891) as
Dickinson College Commentaries has it (https://dcc.dickinson.edu/grammar/monro/preface)
into data/raw/monro/: each page of its contents as the site gives it, one request at a
time, and the pages' order (order.json). Pages already saved are skipped, so a broken run
resumes.

DCC's text (OCR by Bruce Robertson; corrected and edited by Meagan Ayer and Seth Levin,
2018): CC BY-SA, crediting Dickinson College Commentaries.

    python3 scripts/fetch_monro.py
"""
import html
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "raw" / "monro"
SITE = "https://dcc.dickinson.edu"
START = "/grammar/monro/preface"
PAUSE = 1.5  # seconds between requests


def fetch(path):
    req = urllib.request.Request(SITE + path, headers={"User-Agent": "acroaterium/1.0 (personal study tool)"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read().decode("utf-8")
        except Exception as e:
            print(f"  {path}: {e}; retrying", file=sys.stderr)
            time.sleep(10 * (attempt + 1))
    raise SystemExit(f"{path}: giving up")


def page(path):
    """A page's HTML, saved as its slug's name."""
    file = OUT / (urllib.parse.unquote(path.rsplit("/", 1)[1]) + ".html")
    if not file.exists():
        text = fetch(path)
        tmp = file.with_suffix(".tmp")
        tmp.write_text(text)
        tmp.replace(file)
        time.sleep(PAUSE)
    return file.read_text()


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    order = []
    for href, label in re.findall(r'<a[^>]*href="(/grammar/monro/[^"#]+)"[^>]*>(.*?)</a>', page(START), re.S):
        slug = urllib.parse.unquote(href.rsplit("/", 1)[1])
        if slug not in [s for s, _ in order]:
            order.append((slug, html.unescape(re.sub(r"<[^>]+>", "", label)).strip()))
    for i, (slug, _) in enumerate(order, 1):
        page("/grammar/monro/" + urllib.parse.quote(slug))
        if i % 20 == 0 or i == len(order):
            print(f"{i}/{len(order)}", flush=True)
    (OUT / "order.json").write_text(json.dumps(order, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
