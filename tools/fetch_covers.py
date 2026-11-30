#!/usr/bin/env python3
"""
Save a cover picture for every catalogue file into covers/, so the website can load covers from
GitHub instead of asking Google Drive for ~600 thumbnails at once (Drive refuses some of them).

Normally run by the "Fetch covers" GitHub Action (.github/workflows/covers.yml).
It can also be run on any computer:
    pip install requests pymupdf pillow gdown
    python tools/fetch_covers.py            # only files without a saved cover
    python tools/fetch_covers.py --force    # redo every cover

For each file, in order:
  1. Drive's thumbnail service (fast; works for files shared "anyone with the link")
  2. Drive's image server
  3. Download the file and draw its first page (PDF, EPUB, MOBI) - slower, used only when 1 and 2 fail
Writes covers/<Drive file ID>.jpg and covers/index.json. Never changes anything in Drive.
"""
import argparse, io, json, os, re, sys, tempfile, time
from pathlib import Path

import requests
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
COVERS = ROOT / "covers"
SHEET_ID = "10mrjkAJ132oyz8acsF80VDGkaHMZqhiitY_cVC_BNLI"
WIDTH = 480
TYPES = re.compile(r"^(pdf|epub|mobi|jpe?g|png)$", re.I)
UA = {"User-Agent": "Mozilla/5.0 (WoodsLibrary cover fetcher)"}
S = requests.Session()
S.headers.update(UA)


def log(*a):
    print(*a, flush=True)


def live_files():
    """Files tab of the live Sheet (so files added by the Drive scanner get covers too)."""
    url = (f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/gviz/tq"
           f"?sheet=Files&range=A5:Z&headers=1&tqx=out:json")
    t = S.get(url, timeout=60).text
    j = json.loads(t[t.index("(") + 1: t.rindex(")")])
    heads = [str(c.get("label") or "").strip().lower() for c in j["table"]["cols"]]
    out = []
    for r in j["table"]["rows"]:
        row = {heads[i]: (c or {}).get("v") for i, c in enumerate(r["c"]) if i < len(heads)}
        fid = str(row.get("drive file id") or "").strip()
        if not fid:
            m = re.search(r"/d/([A-Za-z0-9_-]{10,})", str(row.get("file link") or ""))
            fid = m.group(1) if m else ""
        if fid and row.get("file"):
            out.append({"id": fid, "name": str(row["file"]), "type": str(row.get("type") or "")})
    return out


def snapshot_files():
    p = ROOT / "data" / "catalogue.json"
    if not p.exists():
        return []
    return [{"id": f["id"], "name": f["name"], "type": f.get("type", "")} for f in json.loads(p.read_text("utf-8"))["files"]]


def get_image(url, tries=4):
    """Return image bytes, or None. Backs off when Google throttles."""
    for n in range(tries):
        try:
            r = S.get(url, timeout=60, allow_redirects=True)
        except requests.RequestException:
            time.sleep(2 * (n + 1))
            continue
        ctype = r.headers.get("content-type", "")
        if r.status_code == 200 and ctype.startswith("image/") and len(r.content) > 1500:
            return r.content
        if r.status_code in (429, 500, 502, 503, 504):
            time.sleep(5 * (n + 1))
            continue
        return None  # 403/404 or an HTML sign-in page: no thumbnail for this file
    return None


def render_first_page(fid, ftype, max_mb):
    """Download the file and draw page 1. Returns PNG bytes or None."""
    try:
        import gdown
        try:
            import pymupdf as fitz
        except ImportError:
            import fitz
    except ImportError:
        log("   (pymupdf/gdown not installed; skipping page render)")
        return None
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, f"f.{ftype.lower() or 'pdf'}")
        try:
            gdown.download(id=fid, output=out, quiet=True)
        except Exception as e:
            log(f"   download failed: {e}")
            return None
        if not os.path.exists(out):
            return None
        if os.path.getsize(out) > max_mb * 1024 * 1024:
            log("   file too large to render; skipped")
            return None
        try:
            doc = fitz.open(out)
            page = doc[0]
            zoom = (WIDTH * 1.5) / max(page.rect.width, 1)
            return page.get_pixmap(matrix=fitz.Matrix(zoom, zoom)).tobytes("png")
        except Exception as e:
            log(f"   render failed: {e}")
            return None


def save_jpeg(data, dest):
    im = Image.open(io.BytesIO(data))
    im = im.convert("RGB")
    if im.width > WIDTH:
        im = im.resize((WIDTH, round(im.height * WIDTH / im.width)), Image.LANCZOS)
    im.save(dest, "JPEG", quality=80, optimize=True, progressive=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="redo covers that already exist")
    ap.add_argument("--retry-failed", action="store_true", help="try again for files that failed last time")
    ap.add_argument("--limit", type=int, default=0, help="stop after this many files (for testing)")
    ap.add_argument("--max-mb", type=int, default=400, help="largest file to download for page rendering")
    ap.add_argument("--no-render", action="store_true", help="never download files; thumbnails only")
    a = ap.parse_args()

    COVERS.mkdir(exist_ok=True)
    idx_path = COVERS / "index.json"
    idx = json.loads(idx_path.read_text("utf-8")) if idx_path.exists() else {}
    covers, failed = idx.get("covers", {}), idx.get("failed", {})

    try:
        files = live_files()
        log(f"Read {len(files)} files from the live Sheet")
    except Exception as e:
        files = snapshot_files()
        log(f"Live Sheet unavailable ({e}); using data/catalogue.json ({len(files)} files)")
    seen, todo = set(), []
    for f in files:
        if f["id"] in seen or not TYPES.match(f["type"] or Path(f["name"]).suffix.lstrip(".")):
            continue
        seen.add(f["id"])
        have = f["id"] in covers and (COVERS / covers[f["id"]]).exists()
        if a.force or (not have and (a.retry_failed or f["id"] not in failed)):
            todo.append(f)
    if a.limit:
        todo = todo[: a.limit]
    log(f"{len(todo)} covers to fetch ({len(covers)} already saved)")

    stats = {"thumbnail": 0, "image server": 0, "page render": 0, "failed": 0}
    for n, f in enumerate(todo, 1):
        fid, ftype = f["id"], (f["type"] or Path(f["name"]).suffix.lstrip("."))
        log(f"[{n}/{len(todo)}] {f['name']}")
        data, how = get_image(f"https://drive.google.com/thumbnail?id={fid}&sz=w{WIDTH * 2}"), "thumbnail"
        if not data:
            data, how = get_image(f"https://lh3.googleusercontent.com/d/{fid}=w{WIDTH * 2}"), "image server"
        if not data and not a.no_render and re.match(r"pdf|epub|mobi", ftype, re.I):
            data, how = render_first_page(fid, ftype, a.max_mb), "page render"
        name = f"{fid}.jpg"
        try:
            if not data:
                raise ValueError("no picture available")
            save_jpeg(data, COVERS / name)
            covers[fid] = name
            failed.pop(fid, None)
            stats[how] += 1
            log(f"   saved ({how})")
        except Exception as e:
            failed[fid] = f"{f['name']}: {e}"
            stats["failed"] += 1
            log(f"   no cover: {e}")
        time.sleep(0.4)  # be gentle with Drive
        if n % 25 == 0:  # save progress as we go
            idx_path.write_text(json.dumps({"version": int(time.time()), "covers": covers, "failed": failed}, indent=1), "utf-8")

    idx_path.write_text(json.dumps({"version": int(time.time()), "covers": covers, "failed": failed}, indent=1), "utf-8")
    log("Done: " + ", ".join(f"{k} {v}" for k, v in stats.items()) + f". Total saved covers: {len(covers)}.")


if __name__ == "__main__":
    main()
