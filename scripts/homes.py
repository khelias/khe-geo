#!/usr/bin/env python3
"""The homes that are read from the laser, out of the v1 tiles, in parts that are read one beside another.

  python3 -I scripts/homes.py <v1_dir> <out_dir> [--parts N] [--only 0,7]

Writes <out_dir>/<part>.json, each a list of buildings that heights.py and found.py take, and prints the numbers of the parts as
JSON, for a workflow's matrix. A part has about as many square kilometres as another and they lie together, so that few are
fetched twice. A square is whole in one part, so each file that found.py writes comes from one part only.
"""
from __future__ import annotations

import argparse
import gzip
import json
import sys
from collections import defaultdict
from pathlib import Path

DWELLING = 10
# taller than this it is a block of flats, smaller than that a shed
MOST_UP_M = 13
LEAST_M2 = 40
# how wide the strips are that the parts are cut from
STRIP_KM = 10
KEYS = ("etak", "x", "y", "size", "northDeg", "roofs")


def is_home(b: dict) -> bool:
    return b["tyyp"] == DWELLING and b["h"] <= MOST_UP_M and b["size"][0] * b["size"][2] >= LEAST_M2 and bool(b["roofs"])


def parts_of(homes: list[dict], parts: int) -> list[list[dict]]:
    """The homes in parts of as many square kilometres each, strip by strip."""
    squares: dict[tuple[int, int], list[dict]] = defaultdict(list)
    for home in homes:
        squares[int(home["x"] // 1000), int(home["y"] // 1000)].append(home)
    order = sorted(squares, key=lambda s: (s[0] // STRIP_KM, s[1], s[0]))
    cuts = [round(k * len(order) / parts) for k in range(parts + 1)]
    return [[home for square in order[a:b] for home in squares[square]] for a, b in zip(cuts, cuts[1:])]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("tiles", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--parts", type=int, default=80)
    ap.add_argument("--only", default="", help="the numbers of the parts to write, with commas; all of them without it")
    args = ap.parse_args()
    homes = []
    for tile in sorted(args.tiles.glob("*_*.json.gz")):
        homes += [{k: b[k] for k in KEYS} for b in json.loads(gzip.decompress(tile.read_bytes()))["buildings"] if is_home(b)]
    only = {int(n) for n in args.only.split(",") if n.strip()}
    if not only <= set(range(args.parts)):
        ap.error(f"--only takes 0 to {args.parts - 1}")
    args.out.mkdir(parents=True, exist_ok=True)
    wrote = []
    for n, part in enumerate(parts_of(homes, args.parts)):
        if part and (not only or n in only):
            (args.out / f"{n}.json").write_text(json.dumps(part, separators=(",", ":")))
            wrote.append(n)
    print(f"{len(homes)} homes", file=sys.stderr)
    print(json.dumps(wrote))
    return 0 if wrote else 1


if __name__ == "__main__":
    raise SystemExit(main())
