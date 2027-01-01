#!/usr/bin/env python3
"""Keep the state's laser points round homes, so that what stands on a house is read from them without the laser again.

  uv run --script scripts/heights.py <homes.json> <out_dir> [--square NNNEEE]... [--may-fail N]

`homes.json` is a list of buildings as a tile has them (`etak`, `x`, `y`, `size`, `northDeg`). Maa- ja Ruumiamet publishes the points
by the square kilometre as LAZ, 30 to 450 MB each: one is fetched, the points on each home and AROUND_M round it are kept, and
the file is deleted. Writes <out_dir>/<square>_<flight>.npz.xz (`pack`, read by `unpack`): each home's points in metres from its
middle, the height from sea level, and the state's class of a point. They are small enough for those of the whole country to
be kept: 25 kB a home in a town. A square that is there already with all of these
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
import io
import json
import lzma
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

# the yard by the house, where a terrace is
AROUND_M = 6
# finer than the laser measures
GRAIN_M = 0.03
# a low flight older than this is not worth more than a new high one
TOWN_FROM = 2017
PAGE = "https://geoportaal.maaruum.ee/index.php?lang_id=1&plugin_act=otsing&kaardiruut={square}&andmetyyp=lidar_laz_{kind}&page_id=614"
# what the page says over its list, an empty one too, and not when it is down
LIST = "LAZ formaadis"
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
        text = page.read().decode("utf-8", "replace")
    if LIST not in text:
        raise OSError(f"no list of files: {text[:80]!r}")
    return choose({(int(year), kind) for year, kind in NAME.findall(text)})


def round_home(home: dict, points: np.ndarray) -> np.ndarray:
    """Those of the points, metres from the home's middle, that are on it or near it."""
    a = np.radians(home["northDeg"])
    east, north = points[:, 0], points[:, 1]
    beside = np.maximum(np.abs(east * np.cos(a) + north * np.sin(a)) - home["size"][0] / 2, np.abs(east * np.sin(a) - north * np.cos(a)) - home["size"][2] / 2)
    return points[beside < AROUND_M]


def pack(homes: list[dict], whole: list[np.ndarray]) -> bytes:
    """Each home's points, metres east and north of its middle, the height from sea level and the class, in as little as they go:
    grains of GRAIN_M as steps from one point to the next, those near each other one after another."""
    steps, kinds, base = [], [], []
    for points in whole:
        base.append(float(np.floor(points[:, 2].min())) if len(points) else 0.0)
        points = points[np.lexsort((points[:, 0] // 0.5, points[:, 1] // 0.5))]
        grains = np.round((points[:, :3] - [0, 0, base[-1]]) / GRAIN_M).astype(np.int16)
        steps.append(np.diff(grains, axis=0, prepend=np.zeros((1, 3), np.int16)))
        kinds.append(points[:, 3].astype(np.uint8))
    file = io.BytesIO()
    np.savez(file, etak=np.array([str(h["etak"]) for h in homes]), start=np.cumsum([0, *map(len, whole)]), base=np.array(base), steps=np.vstack(steps).T, kind=np.concatenate(kinds))
    return lzma.compress(file.getvalue())


def homes_in(file: Path) -> dict[str, int]:
    """Which homes a file has, and how many points of each."""
    with np.load(io.BytesIO(lzma.decompress(file.read_bytes()))) as kept:
        return {str(e): int(n) for e, n in zip(kept["etak"], np.diff(kept["start"]))}


def unpack(file: Path) -> dict[str, np.ndarray]:
    """The points of each home in a file, as `pack` was given them."""
    with np.load(io.BytesIO(lzma.decompress(file.read_bytes()))) as kept:
        etak, start, base, steps, kind = (kept[k] for k in ("etak", "start", "base", "steps", "kind"))
    out = {}
    for n, home in enumerate(etak):
        part = slice(start[n], start[n + 1])
        out[str(home)] = np.c_[np.cumsum(steps[:, part], axis=1, dtype=np.int16).T * GRAIN_M + [0, 0, base[n]], kind[part]]
    return out


def keep(laz: str, homes: list[dict]) -> bytes:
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
                    # a town's square has 60 million points: no more of them is held than is kept
                    got[n].append(round_home(homes[n], np.c_[x[part][near] - at[n, 0], y[part][near] - at[n, 1], z[part][near], kind[part][near]]).astype(np.float32))
    # noise below the ground or far over it is dropped
    low = min((float(g[g[:, 3] == 2, 2].min()) for home in got for g in home if (g[:, 3] == 2).any()), default=-45.0) - 5
    whole = []
    for n in range(len(homes)):
        w = np.vstack(got[n]) if got[n] else np.zeros((0, 4), np.float32)
        got[n] = []
        whole.append(w[(w[:, 2] > low) & (w[:, 2] < low + 300) & (w[:, 3] != 7) & (w[:, 3] != 18)])
    return pack(homes, whole)


def read(square: str, homes: list[dict], out: Path) -> None:
    for year, kind in flights_of(square):
        to = out / f"{square}_{year}_{kind}.npz.xz"
        if to.exists():
            if {str(h["etak"]) for h in homes} <= homes_in(to).keys():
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
        part.write_bytes(kept)
        part.rename(to)
        print(f"{square}_{year}_{kind}: {size / 1e6:.0f} MB, {len(homes)} homes, {len(kept) / 1e3:.0f} kB kept, {time.monotonic() - started:.0f} s", flush=True)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("homes", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--square", action="append", help="only these")
    ap.add_argument("--may-fail", type=int, default=0, help="with no more squares than this unread it is still done: a file may be broken at its source")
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
    return 1 if failed > args.may_fail else 0


if __name__ == "__main__":
    raise SystemExit(main())
