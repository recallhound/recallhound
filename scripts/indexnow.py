#!/usr/bin/env python3
"""IndexNow: tell Bing (and Yandex, Seznam, Naver) which pages changed in this build.

Run it AFTER the new build is live, so the engines find the new pages and the key file.

    python3 indexnow.py SITE_DIR --origin https://example.com --key KEY --state STATE_FILE

How it works
  * Reads the sitemap in SITE_DIR to get every page that should be indexed.
  * Takes a fingerprint of each page's main content. Text that changes on every
    build ("Page updated <date>", "Data as of <date>", the footer) is ignored, so
    a page only counts as changed when what it says has changed.
  * Compares with the fingerprints saved last time (STATE_FILE) and submits pages
    that are new, changed or removed: at most 10,000 a run (the IndexNow limit per
    request). Pages left over wait for the next run.
  * First run, with no saved fingerprints: saves them and submits nothing, so the
    whole site is never sent at once.
  * The key file (<KEY>.txt holding the key) must be published at the site root.
  * Never fails the build: problems are printed and the next run tries again.

Standard library only (Python 3.8+).
"""
import argparse
import gzip
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

ENDPOINT = "https://api.indexnow.org/indexnow"
MAX_PER_RUN = 10000
NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
MONTHS = r"(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?"
DATE = rf"(?:{MONTHS}\s+\d{{1,2}},?\s+\d{{4}}|\d{{4}}-\d{{2}}-\d{{2}}(?:[T ][\d:]+Z?)?)"
# Build-date text that appears on every page and means nothing changed.
VOLATILE = re.compile(rf"(?i)\b(?:as of|updated|built|refreshed)\s*:?\s*(?:on\s+)?{DATE}")


def sitemap_urls(site_dir):
    """Every <loc> in sitemap.xml, following a sitemap index to its local files."""
    out, todo, seen = [], ["sitemap.xml"], set()
    while todo:
        name = todo.pop()
        if name in seen:
            continue
        seen.add(name)
        path = os.path.join(site_dir, name)
        if not os.path.exists(path):
            continue
        root = ET.parse(path).getroot()
        if root.tag == NS + "sitemapindex":
            for loc in root.iter(NS + "loc"):
                todo.append(urllib.parse.urlparse(loc.text.strip()).path.lstrip("/"))
        else:
            out += [loc.text.strip() for loc in root.iter(NS + "loc")]
    return out


def page_file(site_dir, url_path):
    p = urllib.parse.unquote(url_path).lstrip("/")
    for cand in ([p + "index.html"] if p.endswith("/") or not p else [p, p + ".html", p + "/index.html"]):
        f = os.path.join(site_dir, cand)
        if os.path.isfile(f):
            return f
    return None


def fingerprint(html):
    m = re.search(r"<main\b.*?</main>", html, re.S | re.I)
    body = m.group(0) if m else html
    body = re.sub(r"<(script|style|noscript|footer)\b.*?</\1>", " ", body, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", body)
    text = VOLATILE.sub(" ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


def load_state(path):
    try:
        with gzip.open(path, "rt", encoding="utf-8") as f:
            return json.load(f).get("pages")
    except FileNotFoundError:
        return None
    except Exception as e:
        print(f"IndexNow: could not read saved fingerprints ({e}); starting fresh.")
        return None


def save_state(path, pages):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with gzip.open(tmp, "wt", encoding="utf-8") as f:
        json.dump({"v": 1, "pages": pages}, f, separators=(",", ":"))
    os.replace(tmp, path)


def submit(origin, key, urls):
    host = urllib.parse.urlparse(origin).netloc
    body = json.dumps({"host": host, "key": key, "keyLocation": f"{origin}/{key}.txt", "urlList": urls}).encode()
    req = urllib.request.Request(ENDPOINT, data=body, headers={"Content-Type": "application/json; charset=utf-8"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code
    except Exception as e:
        print(f"IndexNow: request failed ({e}).")
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("site_dir")
    ap.add_argument("--origin", required=True, help="e.g. https://recallbeagle.com")
    ap.add_argument("--key", required=True)
    ap.add_argument("--state", required=True, help="where fingerprints are kept between runs (.json.gz)")
    ap.add_argument("--dry-run", action="store_true", help="show what would be sent; send and save nothing")
    a = ap.parse_args()
    origin = a.origin.rstrip("/")

    if not os.path.isfile(os.path.join(a.site_dir, f"{a.key}.txt")):
        print(f"IndexNow: {a.key}.txt is missing from {a.site_dir}; not submitting.")
        return

    now = {}
    for url in sitemap_urls(a.site_dir):
        path = urllib.parse.urlparse(url).path or "/"
        f = page_file(a.site_dir, path)
        if f:
            with open(f, encoding="utf-8", errors="ignore") as fh:
                now[path] = fingerprint(fh.read())
    if not now:
        print("IndexNow: no pages found in the sitemap; not submitting.")
        return

    before = load_state(a.state)
    if before is None:
        print(f"IndexNow: first run. Saved fingerprints of {len(now):,} pages; nothing submitted.")
        if not a.dry_run:
            save_state(a.state, now)
        return

    new = [p for p in now if p not in before]
    changed = [p for p in now if p in before and before[p] != now[p]]
    removed = [p for p in before if p not in now]
    queue = (new + changed + removed)[:MAX_PER_RUN]
    print(f"IndexNow: {len(now):,} pages; {len(new):,} new, {len(changed):,} changed, {len(removed):,} removed.")
    if not queue:
        return
    if a.dry_run:
        for p in queue[:20]:
            print("  would send", origin + p)
        print(f"  ({len(queue):,} in all)")
        return

    status = submit(origin, a.key, [origin + p for p in queue])
    if status in (200, 202):
        sent = set(queue)
        for p in sent:
            if p in now:
                before[p] = now[p]
            else:
                before.pop(p, None)
        save_state(a.state, before)
        left = len(new) + len(changed) + len(removed) - len(queue)
        print(f"IndexNow: sent {len(queue):,} pages (HTTP {status})." + (f" {left:,} left for the next run." if left else ""))
    else:
        print(f"IndexNow: not accepted (HTTP {status}). Nothing saved; the next run will try again.")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # never break a deploy over this
        print(f"IndexNow: skipped because of an error: {e}")
    sys.exit(0)
