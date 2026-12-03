#!/usr/bin/env python3
"""Fetch a small Nigerian Pidgin benchmark set (audio + true transcript) from the
CC-BY-4.0 dataset michaelodafe/pidgin-asr-combined, via the public Hugging Face
datasets-server (no auth). Clips land in .claude/audio/pidgin-combined/ which is
gitignored, so nothing copyrighted is re-hosted in the repo. The repo keeps only
this script, the attribution, and the measured numbers.

    python -I app/scripts/fetch-benchmark-clips.py [count] [min_sec] [max_sec]

Licence: CC-BY-4.0 (attribution). Source dataset bundles asr-nigerian-pidgin and
community real-world Pidgin speech. Run from the repo root.
"""
import json, os, sys, urllib.request, urllib.parse

DATASET = "michaelodafe/pidgin-asr-combined"
SPLIT = "test"
COUNT = int(sys.argv[1]) if len(sys.argv) > 1 else 15
MIN_SEC = float(sys.argv[2]) if len(sys.argv) > 2 else 5.0
MAX_SEC = float(sys.argv[3]) if len(sys.argv) > 3 else 16.0
OUT = os.path.join(".claude", "audio", "pidgin-combined")
ROWS = "https://datasets-server.huggingface.co/rows"

def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "sikio-benchmark/1.0"})
    with urllib.request.urlopen(req, timeout=40) as r:
        return r.read()

def main():
    os.makedirs(OUT, exist_ok=True)
    picked, offset, manifest = 0, 0, []
    while picked < COUNT and offset < 893:
        q = urllib.parse.urlencode({"dataset": DATASET, "config": "default",
                                    "split": SPLIT, "offset": offset, "length": 100})
        data = json.loads(get(f"{ROWS}?{q}"))
        rows = data.get("rows", [])
        if not rows:
            break
        for r in rows:
            if picked >= COUNT:
                break
            row = r["row"]
            dur = float(row.get("duration") or 0)
            text = (row.get("text") or "").strip()
            audio = row.get("audio") or []
            src = audio[0]["src"] if audio and isinstance(audio[0], dict) else None
            if not src or not text or not (MIN_SEC <= dur <= MAX_SEC):
                continue
            name = f"pcm-{picked:02d}"
            try:
                wav = get(src)
            except Exception as e:
                print(f"  skip {name}: download failed ({e})")
                continue
            with open(os.path.join(OUT, f"{name}.wav"), "wb") as f:
                f.write(wav)
            with open(os.path.join(OUT, f"{name}.txt"), "w", encoding="utf-8") as f:
                f.write(text + "\n")
            manifest.append({"clip": name, "duration": round(dur, 2),
                             "source": row.get("source"), "words": len(text.split())})
            picked += 1
            print(f"  {name}  {dur:5.1f}s  {len(text.split()):3d} words  [{row.get('source')}]")
        offset += 100
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump({"dataset": DATASET, "licence": "CC-BY-4.0", "split": SPLIT,
                   "clips": manifest}, f, indent=2)
    with open(os.path.join(OUT, "ATTRIBUTION.txt"), "w", encoding="utf-8") as f:
        f.write("Nigerian Pidgin benchmark clips\n"
                "Source: michaelodafe/pidgin-asr-combined (Hugging Face), CC-BY-4.0\n"
                "Bundles asr-nigerian-pidgin-1.0 and community Pidgin speech.\n"
                "Clips are used only to measure ASR accuracy; not re-hosted in the public repo.\n")
    total = sum(m["duration"] for m in manifest)
    print(f"\nsaved {picked} clips, {total:.1f}s total, to {OUT}")

if __name__ == "__main__":
    main()
