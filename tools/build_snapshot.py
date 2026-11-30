#!/usr/bin/env python3
"""
Build data/catalogue.json (the website's offline snapshot) from the catalogue spreadsheet.

Usage:
    pip install openpyxl
    python tools/build_snapshot.py "Woodworking Catalogue.xlsx"
    python tools/build_snapshot.py "Woodworking Catalogue.xlsx" --package Woodworking_Catalogue.json

1. In Google Sheets: File > Download > Microsoft Excel (.xlsx).
2. Run this script from the repository folder. It writes data/catalogue.json.
3. Optional: --package points at Woodworking_Catalogue.json from the full database ZIP.
   That adds the raw contents-page text so the site can do the "fallback" search
   over contents text that could not be split into individual topic rows.

Columns are matched by their header names in row 5, so extra columns (for example a
"Skill level" column added to the Topics tab later) are picked up automatically.
"""
import argparse, datetime, json, re, sys
from pathlib import Path

try:
    import openpyxl
except ImportError:
    sys.exit("openpyxl is missing. Run:  pip install openpyxl")

ID_RE = re.compile(r"/d/([A-Za-z0-9_-]{10,})|[?&]id=([A-Za-z0-9_-]{10,})")


def drive_id(url):
    m = ID_RE.search(str(url or ""))
    return (m.group(1) or m.group(2)) if m else ""


def num(v):
    if v is None or v == "":
        return None
    try:
        f = float(v)
        return int(f) if f.is_integer() else f
    except (TypeError, ValueError):
        return str(v).strip() or None


def read_tab(wb, name):
    ws = wb[name]
    rows = list(ws.iter_rows(values_only=True))
    # Find the header row (row 5 in the current sheet, but search the first 10 rows to be safe).
    hi = next(i for i, r in enumerate(rows[:10]) if r and r[0] and str(r[0]).strip() in ("File", "Topic / project"))
    head = [str(h or "").strip().lower() for h in rows[hi]]
    out = []
    for r in rows[hi + 1:]:
        if not r or not any(v not in (None, "") for v in r):
            continue
        out.append({head[i]: r[i] for i in range(min(len(head), len(r))) if head[i]})
    return out


def pick(row, *names):
    for n in names:
        if n in row and row[n] not in (None, ""):
            return row[n]
    return None


SKILL_COLS = ("skill level", "skill", "complexity", "difficulty")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("xlsx")
    ap.add_argument("--package", help="Woodworking_Catalogue.json from the database ZIP (optional)")
    ap.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "data" / "catalogue.json"))
    a = ap.parse_args()

    wb = openpyxl.load_workbook(a.xlsx, read_only=True, data_only=True)
    files = []
    for r in read_tab(wb, "Files"):
        fid = str(pick(r, "drive file id") or "").strip() or drive_id(pick(r, "file link"))
        if not fid or not pick(r, "file"):
            continue
        files.append({
            "id": fid,
            "name": str(pick(r, "file")).strip(),
            "folder": str(pick(r, "folder") or "").strip(),
            "type": str(pick(r, "type") or "").strip(),
            "pages": num(pick(r, "pdf pages")),
            "contentsPages": str(pick(r, "contents pdf pages") or "").strip(),
            "status": str(pick(r, "catalogue status") or "").strip(),
            "url": str(pick(r, "file link") or "").strip(),
            "modified": str(pick(r, "modified (utc)") or "").strip(),
            "skill": str(pick(r, *SKILL_COLS) or "").strip(),
        })
    known = {f["id"] for f in files}

    topics, orphans = [], 0
    for r in read_tab(wb, "Topics"):
        t = pick(r, "topic / project")
        fid = drive_id(pick(r, "file link"))
        if not t:
            continue
        if fid not in known:
            orphans += 1
            continue
        # Compact row: [fileId, topic, printedPage, pdfPage, contentsPdfPage, source, skill]
        topics.append([fid, str(t).strip(), num(pick(r, "printed page")), num(pick(r, "pdf page")),
                       num(pick(r, "contents pdf page")), str(pick(r, "source") or "").strip(),
                       str(pick(r, *SKILL_COLS) or "").strip()])

    contents = {}
    if a.package:
        pkg = json.loads(Path(a.package).read_text(encoding="utf-8"))
        for c in pkg.get("contents_pages", []):
            fid = c.get("file_id")
            text = c.get("text") or c.get("raw_text") or ""
            if fid in known and text:
                contents.setdefault(fid, []).append({"page": c.get("pdf_page") or c.get("source_pdf_page"), "text": text})

    out = {
        "generated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": Path(a.xlsx).name,
        "files": files,
        "topics": topics,
        "contents": contents,
    }
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {a.out}: {len(files)} files, {len(topics)} topic rows, "
          f"{sum(len(v) for v in contents.values())} contents pages"
          + (f", {orphans} topic rows skipped (no matching file ID)" if orphans else ""))


if __name__ == "__main__":
    main()
