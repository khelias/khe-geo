#!/usr/bin/env python3
"""What stands on a house, read from the laser points that heights.py kept.

  uv run --script scripts/found.py <homes.json> <heights_dir> <out_dir>

`homes.json` is a list of buildings as a tile has them (`etak`, `x`, `y`, `size`, `northDeg`, `roofs`). Writes
<out_dir>/found/v1/<tx>_<ty>.json.gz, a file for each square of 500 m as the v1 tiles have them, which the page asks for beside
the tile: {"homes": {<etak>: {"year": 2023, "at": [x, y, northDeg], "chimneys": [[x, y, z, up]]}}}. `year` is the flight's,
since a house may have been finished after it. `at` is how the building lay in its tile, since places are measured from there
and a new tile may have it otherwise. A chimney is in the building's own metres, as its walls are: the foot on the state's roof and the height
over it. An empty list says that there is none; what the points do not tell of is left out.

Another thing read from the same points gets a key of its own beside `chimneys`, and a reader that does not know it goes past.
"""
# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy==2.6.0", "scipy==1.18.1"]
# ///
from __future__ import annotations

import argparse
import gzip
import json
from collections import defaultdict
from collections.abc import Iterator, Mapping
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

# a chimney stands at least this high over the roof round it, and no higher than that
LEAST_UP_M = 0.4
MOST_UP_M = 2.3
# with few points the roof's own unevenness is more
SPARSE_UP_M = 0.6
# the roof round it is looked at between these, in six directions
RING_M = (0.75, 1.7)
# the widest, a row of flues
WIDEST_M = 2.6
# points of one chimney are no further from each other
TOGETHER_M = 0.7
# and in a flight with few points the next one in a row is no further
APART_M = 1.4
# from the roof's edge: nearer it is a parapet, a tree or the neighbour
EDGE_M = 0.5
# half as wide as a crack in the state's roof may be
CRACK_M = 0.3
# over this many points a square metre of roof one flight is enough to find one, and over this many to say that there is none
DENSE = 8
NONE_DENSE = 12
# the most roof that one takes, square metres: a larger thing is a dormer that the state's roof lacks
MOST_M2 = 2.2
# of the roof, in squares of a metre, this much has to have points
COVERED_SHARE = 0.9
# a chimney of a dense flight has this many points, and in its middle at least this share of them is high: through an aerial
# or beside the lip of a gable the roof is seen
LEAST_POINTS = 6
SOLID_SHARE = 0.3
# nearer to a tree a point is a twig; where fewer of the points round it than this share are of plants, it is no tree: the
# state takes some chimneys for plants
TWIG_M = 3.0
TREE_M = 2.5
TREE_SHARE = 0.2
# with more of the roof than this under trees, what is not seen may still be there
HIDDEN_SHARE = 0.15
# the same chimney in two flights
SAME_M = 0.9
MOST = 4
# a v1 tile
SQUARE_M = 500


def to_east_north(x: np.ndarray, z: np.ndarray, north_deg: float) -> tuple[np.ndarray, np.ndarray]:
    """From the building's own metres, x to its right and z to its front, to east and north."""
    a = np.radians(north_deg)
    return x * np.cos(a) + z * np.sin(a), x * np.sin(a) - z * np.cos(a)


def to_own(east: np.ndarray, north: np.ndarray, north_deg: float) -> tuple[np.ndarray, np.ndarray]:
    a = np.radians(north_deg)
    return east * np.cos(a) + north * np.sin(a), east * np.sin(a) - north * np.cos(a)


def roof_at(roofs: list[float], x: np.ndarray, z: np.ndarray, grow: float = 0.0) -> np.ndarray:
    """The height of the topmost roof over each place, NaN beside the house."""
    top = np.full(len(x), np.nan)
    for t in np.array(roofs, float).reshape(-1, 3, 3):
        a, b, c = t
        d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2])
        if abs(d) < 1e-6:
            continue
        u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d
        v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d
        w = 1 - u - v
        inside = (u >= -grow) & (v >= -grow) & (w >= -grow)
        y = u * a[1] + v * b[1] + w * c[1]
        higher = inside & ~(top >= y)
        top[higher] = y[higher]
    return top


def whole_roof(roofs: list[float], x: np.ndarray, z: np.ndarray) -> np.ndarray:
    """The same without the cracks that the state's shapes have between two faces, most of them along the ridge."""
    top = roof_at(roofs, x, z)
    open_ = np.flatnonzero(np.isnan(top))
    for dx, dz in [(CRACK_M, 0), (0, CRACK_M)]:
        sides = np.array([roof_at(roofs, x[open_] + k * dx, z[open_] + k * dz) for k in (-1, 1)])
        # with roof on both sides of it
        top[open_] = np.where(np.isnan(top[open_]), sides.mean(0), top[open_])
    return top


def plan_area(roofs: list[float]) -> float:
    a, b, c = np.array(roofs, float).reshape(-1, 3, 3).transpose(1, 0, 2)
    return float(np.abs((b - a)[:, 0] * (c - a)[:, 2] - (b - a)[:, 2] * (c - a)[:, 0]).sum() / 2)


def covered(roofs: list[float], at: np.ndarray) -> float:
    """How much of the roof has points: a home at the edge of a square may have only half of them."""
    x, _, z = np.array(roofs, float).reshape(-1, 3).T
    gx, gz = (a.ravel() + 0.5 for a in np.meshgrid(np.arange(x.min(), x.max()), np.arange(z.min(), z.max())))
    there = ~np.isnan(roof_at(roofs, gx, gz))
    if not there.any() or not len(at):
        return 0.0
    return float(np.mean(cKDTree(at).query(np.c_[gx, gz][there])[0] < 0.7))


def over_roof(at: np.ndarray, h: np.ndarray, off: np.ndarray, try_: np.ndarray, sides: int = 6) -> np.ndarray:
    """How high each tried point stands over the roof round it, 0 where it does not or some side is as high. `off` is how far
    each point is from the state's roof: a ridge is high over its sides too, but not over that roof, and where that roof is
    wrong, what lies round the point is as far from it."""
    tree = cKDTree(at)
    up = np.zeros(len(at))
    # most points are on the roof, and are not looked at twice
    for i in np.flatnonzero(try_ & (off > LEAST_UP_M / 2)):
        near = np.array(tree.query_ball_point(at[i], RING_M[1]))
        d = at[near] - at[i]
        ring = np.hypot(d[:, 0], d[:, 1]) > RING_M[0]
        side = ((np.arctan2(d[ring, 1], d[ring, 0]) + np.pi) / (2 * np.pi / sides)).astype(int) % sides
        over = off[i] - np.array([np.median(off[near][ring][side == s]) for s in range(sides) if (side == s).any()])
        drop = h[i] - np.array([np.median(h[near][ring][side == s]) for s in range(sides) if (side == s).any()])
        # one side may be higher than it should: the next flue, or an aerial. A chimney stands over the roof on both sides of
        # a step between two, the lip of the higher one does not
        if len(over) == sides and min(np.sort(over)[1], np.sort(drop)[1]) > LEAST_UP_M and np.median(over) < MOST_UP_M:
            up[i] = np.median(over)
    return up


def clumps(at: np.ndarray, far: float) -> list[np.ndarray]:
    """The places of points that hang together, each no further than `far` from the next."""
    tree = cKDTree(at)
    left = set(range(len(at)))
    out = []
    while left:
        todo = [left.pop()]
        clump = []
        while todo:
            i = todo.pop()
            clump.append(i)
            for j in tree.query_ball_point(at[i], far):
                if j in left:
                    left.discard(j)
                    todo.append(j)
        out.append(np.array(clump))
    return out


def chimneys(home: dict, flights: list[np.ndarray]) -> list[list[float]] | None:
    """`flights` are each points as east, north, height and class. None when they do not tell: they are too few, or trees are in
    the way. That there is none is only told by a dense flight, since the others may have missed it."""
    places, ups, roofs, flight = [], [], [], []
    on_roof = high = inside = np.zeros(0)
    area = plan_area(home["roofs"])
    told = 0
    dense = sure = False
    for p in flights:
        x, z = to_own(p[:, 0], p[:, 1], home["northDeg"])
        roof = whole_roof(home["roofs"], x, z)
        at = np.c_[x, z]
        plant = trees(at, p[:, 3] == 5)
        # the ground below an opening is not the house
        on = ~np.isnan(roof) & (p[:, 3] != 2) & ~plant
        if on.sum() < 40:
            continue
        told += 1
        dense = on.sum() / area > DENSE
        sure = on.sum() / area > NONE_DENSE and covered(home["roofs"], at[on]) > COVERED_SHARE
        edges = [whole_roof(home["roofs"], x + dx, z + dz) for dx, dz in [(EDGE_M, 0), (-EDGE_M, 0), (0, EDGE_M), (0, -EDGE_M)]]
        inner = ~np.isnan(edges).any(0)
        if plant.any():
            clear = cKDTree(at[plant]).query(at)[0] > TWIG_M
            sure = sure and np.mean(~clear[on & inner]) <= HIDDEN_SHARE
            inner &= clear
        # the tile's heights are from the house's foot, the laser's from the sea
        off = p[:, 2] - roof - np.median(p[on, 2] - roof[on])
        at, off, roof, inner = at[on], off[on], roof[on], inner[on]
        up = over_roof(at, off + roof, off, inner) if dense else sparse(at, off, inner)
        row, large = not_one(at, off, TOGETHER_M if dense else APART_M)
        hit = (up > 0) & ~row & ~large
        if dense:
            # it needs no other beside it
            places, ups, roofs, flight = [], [], [], []
        places.append(at[hit])
        ups.append(up[hit])
        roofs.append(roof[hit])
        flight.append(np.full(hit.sum(), told))
        on_roof, high, inside = at, off > LEAST_UP_M, inner & ~row
        if dense:
            break
    if told < (1 if dense else 2):
        return None
    at, up, roof, by = np.vstack(places), np.concatenate(ups), np.concatenate(roofs), np.concatenate(flight)
    found = []
    for k in clumps(at, TOGETHER_M if dense else SAME_M) if len(at) else []:
        # enough points of one dense flight, or one of each of two
        if max(np.ptp(at[k], axis=0)) <= WIDEST_M and (len(k) >= 3 and solid(at[k], on_roof, high) if dense else len(set(by[k])) == 2):
            x, z = at[k].mean(0)
            found.append((len(k), [round(float(v), 2) for v in (x, np.median(roof[k]), z, np.quantile(up[k], 0.8))]))
    # what stood there and was not taken for one may still be one
    if not found and not (sure and not any(len(k) >= 3 for k in clumps(on_roof[high & inside], TOGETHER_M))):
        return None
    return [c for _, c in sorted(found, key=lambda f: -f[0] * f[1][3])[:MOST]]


def not_one(at: np.ndarray, off: np.ndarray, far: float) -> tuple[np.ndarray, np.ndarray]:
    """Which points stand in a row or a field of high ones that is wider than a chimney, as a parapet or a fire wall, and which
    in one that takes more of the roof than a chimney, as a dormer that the state's roof lacks."""
    row, large = np.zeros((2, len(at)), bool)
    high = np.flatnonzero(off > LEAST_UP_M)
    tree = cKDTree(at)
    for k in clumps(at[high], far):
        part = at[high[k]]
        # how many points a square metre of roof has just there: where two strips of a flight meet it is twice as many
        near = len(tree.query_ball_point(part.mean(0), RING_M[1])) / (np.pi * RING_M[1] ** 2)
        row[high[k]] = max(np.ptp(part, axis=0)) > WIDEST_M
        large[high[k]] = len(k) > MOST_M2 * near
    return row, large


def solid(clump: np.ndarray, at: np.ndarray, high: np.ndarray) -> bool:
    """Whether the high points round a clump are of a body, and not of a pole or a thin edge."""
    near = np.hypot(*(at - clump.mean(0)).T) < SAME_M
    body = near & high
    if body.sum() < LEAST_POINTS:
        return False
    core = near & (np.hypot(*(at - np.median(at[body], axis=0)).T) < 0.3)
    return bool(high[core].mean() > SOLID_SHARE) if core.any() else False


def trees(at: np.ndarray, plant: np.ndarray) -> np.ndarray:
    """Which of the points that the state calls a plant are of one that is as large as a tree."""
    out = plant.copy()
    if plant.any():
        every, green = (cKDTree(a).query_ball_point(at[plant], TREE_M, return_length=True) for a in (at, at[plant]))
        out[plant] = green > TREE_SHARE * every
    return out


def sparse(at: np.ndarray, over: np.ndarray, inner: np.ndarray) -> np.ndarray:
    """With two or three points a square metre: how high each is over the state's roof, less what its neighbours are."""
    tree = cKDTree(at)
    up = np.zeros(len(at))
    for i in np.flatnonzero(inner):
        up[i] = over[i] - np.median(over[tree.query_ball_point(at[i], 2.0)])
    return np.where((up > SPARSE_UP_M) & (up < MOST_UP_M), up, 0)


class Points(Mapping):
    """Each home's points by flight, put together where it lies in more than one square. Read when they are asked for, since those
    of a whole town do not fit in the memory."""

    def __init__(self, heights: Path) -> None:
        self.where: dict[str, list[tuple[Path, int]]] = defaultdict(list)
        for file in sorted(heights.glob("*.npz")):
            with np.load(file) as kept:
                for n, etak in enumerate(kept["etak"]):
                    if kept["start"][n + 1] > kept["start"][n]:
                        self.where[str(etak)].append((file, n))

    def __getitem__(self, etak: str) -> dict[str, np.ndarray]:
        if etak not in self.where:
            raise KeyError(etak)
        parts = defaultdict(list)
        for file, n in self.where[etak]:
            start, points = load(file)
            parts[file.stem.split("_", 1)[1]].append(points(start[n], start[n + 1]))
        return {flight: np.vstack(p) for flight, p in parts.items()}

    def __iter__(self) -> Iterator[str]:
        return iter(self.where)

    def __len__(self) -> int:
        return len(self.where)


@lru_cache(maxsize=12)
def load(file: Path):
    """A square's file, opened: where each home's points start, and a reader of a stretch of them in metres."""
    with np.load(file) as kept:
        start, xyz, kind, base = kept["start"], kept["xyz"], kept["kind"], float(kept["base"])

    def points(a: int, b: int) -> np.ndarray:
        return np.c_[xyz[a:b] / 100 + [0, 0, base], kind[a:b]]

    return start, points


def newest(home: dict, flights: dict[str, np.ndarray]) -> tuple[int, list[np.ndarray]] | None:
    """What a home is read from, and the year of it: the newest low flight that has the whole house, those that have a part of
    it each, or the last two high ones. None where no flight has it whole: one part does not tell of the other."""
    def whole(points: np.ndarray) -> bool:
        return covered(home["roofs"], np.c_[to_own(*points[:, :2].T, home["northDeg"])]) > COVERED_SHARE

    names = sorted(flights, reverse=True)
    low = [n for n in names if n.endswith("madal")]
    for name in low:
        if whole(flights[name]):
            return int(name[:4]), [flights[name]]
    if low and whole(together := np.vstack([flights[n] for n in low])):
        return int(low[-1][:4]), [together]
    high = [n for n in names if n not in low][:2]
    return (int(high[0][:4]), [flights[n] for n in high]) if high else None


def read(home: dict, flights: dict[str, np.ndarray]) -> dict | None:
    """All that the points tell of one home; None when that is nothing."""
    if not home["roofs"] or not (from_ := newest(home, flights)):
        return None
    year, used = from_
    there = chimneys(home, used)
    return None if there is None else {"year": year, "at": [home["x"], home["y"], home["northDeg"]], "chimneys": there}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("homes", type=Path)
    ap.add_argument("heights", type=Path)
    ap.add_argument("out", type=Path)
    args = ap.parse_args()
    points = Points(args.heights)
    squares: dict[str, dict[str, dict]] = defaultdict(dict)
    # those of one square after another, so that its file is opened once
    for home in sorted(json.loads(args.homes.read_text()), key=lambda h: (h["x"] // 1000, h["y"] // 1000)):
        if said := read(home, points.get(home["etak"], {})):
            squares[f"{int(home['x'] // SQUARE_M)}_{int(home['y'] // SQUARE_M)}"][home["etak"]] = said
    to = args.out / "found" / "v1"
    to.mkdir(parents=True, exist_ok=True)
    for name, homes in squares.items():
        (to / f"{name}.json.gz").write_bytes(gzip.compress(json.dumps({"homes": homes}, separators=(",", ":")).encode(), mtime=0))
    every = [said["chimneys"] for homes in squares.values() for said in homes.values()]
    print(f"{len(every)} homes in {len(squares)} squares, {sum(map(len, every))} chimneys, {sum(not c for c in every)} with none")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
