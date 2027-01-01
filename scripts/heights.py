#!/usr/bin/env python3
"""Keep the state's laser points round homes, so that what stands on a house is read from them without the laser again.

  uv run --script scripts/heights.py <homes.json> <out_dir> [--square NNNEEE]...

`homes.json` is a list of buildings as a tile has them (`etak`, `x`, `y`, `size`). Maa- ja Ruumiamet publishes the points
by the square kilometre as LAZ, 30 to 450 MB each: one is fetched, the points within AROUND_M of each home are kept, and the
file is deleted. Writes <out_dir>/<square>_<flight>.npz: `etak`, `start` (where each home's points begin, with the end as
the last), `xyz` (centimetres from the home's middle; the height from sea level less `base`) and `kind` (the state's class of
a point). A square that is there already with all of these
homes is left, so a run can be taken up again.

Over towns the newest low flight is used, 18 points a square metre. Elsewhere there are two or three, so the last two
flights are kept, to be held against each other.
"""
# /// script
# requires-python = ">=3.12"
# dependencies = ["laspy[lazrs]==2.7.0", "lazrs==0.8.2", "numpy==2.6.0"]
# ///
from __future__ import annotations

import argparse
import json
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request
from collections import defaultdict
from pathlib import Path

import laspy
import numpy as np

AROUND_M = 12
# a low flight older than this is not worth more than a new high one
TOWN_FROM = 2017
PAGE = "https://geoportaal.maaruum.ee/index.php?lang_id=1&plugin_act=otsing&kaardiruut={square}&andmetyyp=lidar_laz_{kind}&page_id=614"
NAME = re.compile(r"f=\d{6}_(\d{4})_(madal|tava)\.laz")


def square_of(x: float, y: float) -> str:
    """The state's number of the square kilometre a point is in."""
    return f"{int(y // 1000) - 6000:03d}{int(x // 1000):03d}"


def reach(home: dict) -> float:
    """How far from a home's middle its points are kept, metres."""
    return float(np.hypot(home["size"][0], home["size"][2])) / 2 + AROUND_M


def squares_of(homes: list[dict]) -> dict[str, list[dict]]:
    """The homes of each square, one near an edge in all the squares that it reaches into."""
    out: dict[str, list[dict]] = defaultdict(list)
    for home in homes:
        far = reach(home)
        for square in {square_of(home["x"] + dx, home["y"] + dy) for dx in (-far, far) for dy in (-far, far)}:
            out[square].append(home)
    return out


def choose(flights: set[tuple[int, str]]) -> list[tuple[int, str]]:
    """The flights to read: the newest low one, or the last two high ones."""
    low = sorted(f for f in flights if f[1] == "madal" and f[0] >= TOWN_FROM)
    return low[-1:] or sorted(f for f in flights if f[1] == "tava")[-2:]


def ask(url: str, tries: int = 4) -> urllib.request.addinfourl:
    for n in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "khe-geo"}), timeout=120)
        except (urllib.error.URLError, TimeoutError):
            if n == tries - 1:
                raise
            time.sleep(5 * 3**n)
    raise AssertionError


def flights_of(square: str) -> list[tuple[int, str]]:
    with ask(PAGE.format(square=square, kind="madal")) as page:
        return choose({(int(year), kind) for year, kind in NAME.findall(page.read().decode("utf-8", "replace"))})


def keep(laz: str, homes: list[dict]) -> dict[str, np.ndarray]:
    """The points round each home, packed."""
    got: list[list[np.ndarray]] = [[] for _ in homes]
    at = np.array([[h["x"], h["y"]] for h in homes])
    far = np.array([reach(h) for h in homes])
    with laspy.open(laz) as reader:
        for points in reader.chunk_iterator(2_000_000):
            x, y = np.asarray(points.x), np.asarray(points.y)
            # in order of x, so that each home looks at its own strip only
            order = np.argsort(x)
            x, y = x[order], y[order]
            z, kind = np.asarray(points.z)[order], np.asarray(points.classification)[order]
            lo, hi = np.searchsorted(x, at[:, 0] - far), np.searchsorted(x, at[:, 0] + far)
            for n in np.flatnonzero(hi > lo):
                part = slice(lo[n], hi[n])
                near = np.hypot(x[part] - at[n, 0], y[part] - at[n, 1]) < far[n]
                if near.any():
                    got[n].append(np.c_[x[part][near] - at[n, 0], y[part][near] - at[n, 1], z[part][near], kind[part][near]])
    whole = [np.vstack(g) if g else np.zeros((0, 4)) for g in got]
    every = np.vstack(whole)
    # the lowest ground, so that heights fit in 16 bits; noise below it or above 300 m is dropped
    ground = every[every[:, 3] == 2, 2]
    base = float(np.floor(ground.min())) - 5 if len(ground) else 0.0
    whole = [w[(w[:, 2] > base) & (w[:, 2] < base + 300) & (w[:, 3] != 7) & (w[:, 3] != 18)] for w in whole]
    every = np.vstack(whole)
    return {
        "etak": np.array([h["etak"] for h in homes]), "start": np.cumsum([0, *map(len, whole)]), "base": np.array(base),
        "xyz": np.round(np.c_[every[:, :2], every[:, 2] - base] * 100).astype(np.int16), "kind": every[:, 3].astype(np.uint8),
    }


def read(square: str, homes: list[dict], out: Path) -> None:
    for year, kind in flights_of(square):
        to = out / f"{square}_{year}_{kind}.npz"
        if to.exists():
            with np.load(to) as kept:
                if {str(h["etak"]) for h in homes} <= set(map(str, kept["etak"])):
                    continue
        started = time.monotonic()
        url = PAGE.format(square=square, kind=kind) + f"&dl=1&f={square}_{year}_{kind}.laz"
        with tempfile.NamedTemporaryFile(suffix=".laz", dir=out) as laz:
            with ask(url) as answer:
                while block := answer.read(1 << 20):
                    laz.write(block)
            laz.flush()
            size = laz.tell()
            kept = keep(laz.name, homes)
        part = to.with_suffix(".part")
        with part.open("wb") as file:
            np.savez_compressed(file, **kept)
        part.rename(to)
        print(f"{to.stem}: {size / 1e6:.0f} MB, {len(homes)} homes, {len(kept['xyz'])} points, {to.stat().st_size / 1e3:.0f} kB kept, {time.monotonic() - started:.0f} s", flush=True)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("homes", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--square", action="append", help="only these")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    squares = squares_of(json.loads(args.homes.read_text()))
    failed = 0
    for square in args.square or sorted(squares, key=lambda s: -len(squares[s])):
        try:
            read(square, squares.get(square, []), args.out)
        except Exception as error:  # noqa: BLE001 - one square does not stop the rest
            failed += 1
            print(f"{square}: {error!r}", file=sys.stderr, flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
