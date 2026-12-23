"""Cached HTTP file downloads with scheme validation, timeout, and atomic writes."""
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_HEADERS = {"User-Agent": "acroaterium/1.0 (personal study tool)"}


def fetch_cached(url, path, *, headers=DEFAULT_HEADERS, timeout=60, stream=False):
    """Download `url` to `path` if missing (validating scheme, writing atomically), and return Path(path)."""
    path = Path(path)
    if path.exists():
        return path
    if urllib.parse.urlparse(url).scheme not in ("http", "https"):
        raise ValueError(f"unsupported URL scheme: {url!r}")
    path.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers=headers or {})
    tmp = path.with_name(path.name + ".tmp")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            if stream:
                with tmp.open("wb") as out:
                    while chunk := r.read(1 << 20):
                        out.write(chunk)
            else:
                tmp.write_bytes(r.read())
        tmp.replace(path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    return path
