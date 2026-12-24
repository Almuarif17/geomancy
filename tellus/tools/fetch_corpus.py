#!/usr/bin/env python3
"""Get the newest records-vNNN-NNNN.jsonl from the public Drive folder of the corpus.

    python3 tellus/tools/fetch_corpus.py OUT_DIR

Prints the path of the file, or nothing when pack.json is already made from the newest one. No sign-in and no key: the
folder is shared with everyone who has the link. To use another folder, set TELLUS_CORPUS_FOLDER to its id.
Standard library only.
"""
import html, json, os, re, sys, urllib.request
from pathlib import Path

FOLDER = os.environ.get("TELLUS_CORPUS_FOLDER") or "1GDamw3GP6lgNjZmSHK42uwYoWM0gnSXm"
PACK = Path(__file__).resolve().parent.parent / "pack.json"
NAME = re.compile(r"records-v(\d+)-(\d+)\.jsonl$")


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "tellus-data"}), timeout=180) as r:
        return r.read()


def version(name):
    m = NAME.match(name)
    return (int(m[1]), int(m[2])) if m else (0, 0)


def main(out):
    page = get(f"https://drive.google.com/embeddedfolderview?id={FOLDER}#list").decode()
    files = [(html.unescape(n), i) for i, n in re.findall(r'id="entry-([\w-]+)".*?flip-entry-title">([^<]*)<', page, re.S)]
    files = [f for f in files if NAME.match(f[0])]
    if not files:
        sys.exit("No records file is visible. Is the Drive folder still shared with everyone who has the link?")
    name, file_id = max(files, key=lambda f: version(f[0]))
    have = json.loads(PACK.read_text())["corpus"] + ".jsonl"
    if version(name) <= version(have):
        print(f"{have} is still the newest", file=sys.stderr)
        return
    data = get(f"https://drive.usercontent.google.com/download?id={file_id}&export=download&confirm=t")
    rows = data.decode("utf-8").splitlines()
    for row in rows:
        json.loads(row)  # stops when the file is damaged or when Drive sent a web page
    path = Path(out) / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    print(f"{name}: {len(rows)} records, the app has {have}", file=sys.stderr)
    print(path)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else sys.exit(__doc__))
