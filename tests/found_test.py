#!/usr/bin/env python3
"""Unit tests for scripts/heights.py and scripts/found.py, on made-up roofs. Run with: uv run --script tests/found_test.py"""
# /// script
# requires-python = ">=3.12"
# dependencies = ["laspy[lazrs]==2.7.0", "lazrs==0.8.2", "numpy==2.6.0", "scipy==1.18.1"]
# ///
from __future__ import annotations

import gzip
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import laspy
import numpy as np

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))
import found as f  # noqa: E402
import heights as h  # noqa: E402
import homes as m  # noqa: E402

HOUSE, PLANT, GROUND = 6, 5, 2


def quad(x0: float, x1: float, z0: float, z1: float, y0: float, y1: float) -> list[float]:
    """A roof face between two x and two z, y0 high at z0 and y1 at z1."""
    return [x0, y0, z0, x1, y0, z0, x1, y1, z1, x0, y0, z0, x1, y1, z1, x0, y1, z1]


def home(roofs: list[float], width: float = 12, depth: float = 8, north: float = 0) -> dict:
    return {"etak": "1", "x": 500250.0, "y": 6500250.0, "size": [width, 7, depth], "northDeg": north, "roofs": roofs}


# 12 by 8 metres, the ridge along x
GABLE = home(quad(-6, 6, -4, 0, 4, 7) + quad(-6, 6, 0, 4, 7, 4))
FLAT = home(quad(-6, 6, -4, 4, 4, 4))


def gable(x: np.ndarray, z: np.ndarray) -> np.ndarray:
    return 7 - 0.75 * np.abs(z)


def flat(x: np.ndarray, z: np.ndarray) -> np.ndarray:
    return np.full(len(x), 4.0)


def box(x0: float, z0: float, wide: float, top: float):
    """A thing on the roof whose top is `top` high, as a change to the roof's heights."""
    return lambda x, z, y: np.where((np.abs(x - x0) < wide / 2) & (np.abs(z - z0) < wide / 2), top, y)


def flight(of: dict, shape, *things, per_m2: float = 18, seed: int = 1, kind: int = HOUSE) -> np.ndarray:
    """The points that a flight would have of it, 40 m over the sea."""
    rng = np.random.default_rng(seed)
    w, d = of["size"][0] + 4, of["size"][2] + 4
    x, z = (rng.random((2, int(w * d * per_m2))) - 0.5) * [[w], [d]]
    on = (np.abs(x) < of["size"][0] / 2) & (np.abs(z) < of["size"][2] / 2)
    y = shape(x, z)
    for thing in things:
        y = thing(x, z, y)
    east, north = f.to_east_north(x, z, of["northDeg"])
    return np.c_[east, north, 40 + np.where(on, y, 0) + rng.normal(0, 0.02, len(x)), np.where(on, kind, GROUND)]


class ChimneysTest(unittest.TestCase):
    def test_finds_a_chimney_where_it_stands_however_the_house_is_turned(self) -> None:
        for north in (0, 37, 200):
            with self.subTest(north=north):
                of = {**GABLE, "northDeg": north}
                ((x, y, z, up),) = f.chimneys(of, [flight(of, gable, box(2, 1, 0.8, 7.6))])
                self.assertLess(np.hypot(x - 2, z - 1), 0.3)
                self.assertAlmostEqual(y, 6.25, delta=0.3)
                self.assertAlmostEqual(up, 1.35, delta=0.35)

    def test_finds_two_and_one_on_the_ridge(self) -> None:
        got = f.chimneys(GABLE, [flight(GABLE, gable, box(-3, 0, 0.8, 8), box(3, 0, 0.8, 8))])
        self.assertEqual(sorted(round(c[0]) for c in got), [-3, 3])

    def test_a_bare_roof_has_none(self) -> None:
        self.assertEqual(f.chimneys(GABLE, [flight(GABLE, gable)]), [])
        self.assertEqual(f.chimneys(FLAT, [flight(FLAT, flat)]), [])

    def test_a_parapet_and_the_lip_of_a_higher_roof_are_none(self) -> None:
        parapet = lambda x, z, y: np.where((np.abs(x) > 5.2) | (np.abs(z) > 3.2), 4.6, y)  # noqa: E731
        self.assertEqual(f.chimneys(FLAT, [flight(FLAT, flat, parapet)]), [])
        # the state has the higher part end half a metre from where it does
        two = home(quad(-6, 0, -4, 4, 5, 5) + quad(0, 6, -4, 4, 4, 4))
        step = lambda x, z: np.where(x < 0.5, 5.0, 4.0)  # noqa: E731
        lip = lambda x, z, y: np.where((x > 0.2) & (x < 0.5), 5.35, y)  # noqa: E731
        self.assertEqual(f.chimneys(two, [flight(two, step, lip)]), [])

    def test_an_aerial_and_a_part_that_the_state_lacks_are_none(self) -> None:
        self.assertEqual(f.chimneys(GABLE, [flight(GABLE, gable, box(2, 1, 0.3, 7.6))]), [])
        self.assertEqual(f.chimneys(FLAT, [flight(FLAT, flat, box(2, 0, 4, 5.5))]), [])

    def test_trees_over_the_roof_leave_it_untold(self) -> None:
        house = flight(GABLE, gable)
        tree = flight(GABLE, lambda x, z: 9 + np.sin(5 * x), seed=2, kind=PLANT)
        under = (tree[:, 0] > 0) & (tree[:, 3] == PLANT)
        self.assertIsNone(f.chimneys(GABLE, [np.vstack([house, tree[under]])]))

    def test_few_points_need_two_flights_and_never_say_none(self) -> None:
        stack = box(2, 1, 1, 7.8)
        one, two = (flight(GABLE, gable, stack, per_m2=3, seed=s) for s in (3, 4))
        ((x, _, z, _),) = f.chimneys(GABLE, [one, two])
        self.assertLess(np.hypot(x - 2, z - 1), 0.7)
        self.assertIsNone(f.chimneys(GABLE, [one]))
        self.assertIsNone(f.chimneys(GABLE, [flight(GABLE, gable, per_m2=3, seed=s) for s in (3, 4)]))

    def test_few_points_do_not_tell_of_more_than_two(self) -> None:
        long = home(quad(-15, 15, -4, 0, 4, 7) + quad(-15, 15, 0, 4, 7, 4), width=30)
        stacks = [box(x, 1, 1, 7.8) for x in (-10, 0, 10)]
        told = lambda *things, per_m2: f.chimneys(long, [flight(long, gable, *things, per_m2=per_m2, seed=s) for s in (3, 4)])  # noqa: E731
        self.assertEqual(len(told(*stacks[:2], per_m2=4)), 2)
        self.assertIsNone(told(*stacks, per_m2=4))
        self.assertEqual(len(told(*stacks, per_m2=18)), 3)

    def test_a_house_without_points_is_untold(self) -> None:
        self.assertIsNone(f.read(GABLE, {}))
        self.assertIsNone(f.read(GABLE, {"2023_madal": np.zeros((0, 4))}))

    def test_what_stood_there_and_was_not_taken_for_one_is_not_none(self) -> None:
        for thing in (box(2, 1, 0.8, 9), box(2, 1, 1.6, 7.6)):
            self.assertIsNone(f.chimneys(GABLE, [flight(GABLE, gable, thing)]))
        for seed in range(12):
            for per_m2 in (9, 11, 14, 18):
                self.assertNotEqual(f.chimneys(GABLE, [flight(GABLE, gable, box(2, 1, 0.8, 7.6), per_m2=per_m2, seed=seed)]), [])

    def test_a_dormer_that_the_state_lacks_is_none(self) -> None:
        dormer = lambda x, z, y: np.where((np.abs(x - 1) < 0.9) & (z > 0.9) & (z < 3.1), np.maximum(y, 6.3), y)  # noqa: E731
        self.assertFalse(f.chimneys(GABLE, [flight(GABLE, gable, dormer)]))

    def test_half_a_house_is_read_with_the_other_half_or_not_told(self) -> None:
        whole = flight(GABLE, gable, box(3, 1, 0.8, 7.6))
        west, east = whole[whole[:, 0] < 0], whole[whole[:, 0] >= 0]
        self.assertIsNone(f.read(GABLE, {"2023_madal": west}))
        told = f.read(GABLE, {"2023_madal": west, "2021_madal": east})
        self.assertEqual((told["year"], len(told["chimneys"])), (2021, 1))
        self.assertEqual(f.read(GABLE, {"2019_madal": whole, "2023_madal": west})["year"], 2019)

    def test_a_dense_flight_is_read_alone(self) -> None:
        few = flight(GABLE, gable, box(-3, 1, 1, 7.8), per_m2=3, seed=3)
        ((x, *_),) = f.chimneys(GABLE, [few, flight(GABLE, gable, box(3, 1, 0.8, 7.6))])
        self.assertAlmostEqual(x, 3, delta=0.3)

    def test_half_a_house_with_a_chimney_in_that_half_is_not_told(self) -> None:
        whole = flight(GABLE, gable, box(3, 1, 0.8, 7.6))
        self.assertIsNone(f.read(GABLE, {"2023_madal": whole[whole[:, 0] > -1]}))
        self.assertIsNone(f.read({**GABLE, "roofs": []}, {"2023_madal": whole}))

    def test_a_house_round_a_yard_has_as_many_points_as_another(self) -> None:
        wings = home(quad(-10, 10, -10, -6, 4, 4) + quad(-10, -6, -6, 10, 4, 4), width=20, depth=20)
        on = lambda x, z: np.where((z < -6) | (x < -6), 4.0, 0.0)  # noqa: E731
        ((x, _, z, _),) = f.chimneys(wings, [flight(wings, on, box(3, -8, 0.8, 5.3))])
        self.assertLess(np.hypot(x - 3, z + 8), 0.3)


class HeightsTest(unittest.TestCase):
    def test_reads_the_newest_low_flight_or_the_last_two_high_ones(self) -> None:
        self.assertEqual(h.choose({(2019, "madal"), (2023, "madal"), (2024, "tava")}), [(2023, "madal")])
        self.assertEqual(h.choose({(2011, "madal"), (2015, "tava"), (2019, "tava"), (2023, "tava")}), [(2019, "tava"), (2023, "tava")])

    def test_a_page_that_is_down_is_not_a_square_without_flights(self) -> None:
        say = lambda text: mock.patch.object(h, "ask", return_value=io.BytesIO(text.encode()))  # noqa: E731
        with say("<h3>Aerolaserskaneerimise kõrguspunktid, LAZ formaadis</h3>Faili ei leitud"):
            self.assertEqual(h.flights_of("500500"), [])
        with say('<h3>LAZ formaadis</h3><a href="index.php?dl=1&amp;f=500500_2023_madal.laz">'):
            self.assertEqual(h.flights_of("500500"), [(2023, "madal")])
        with say("Hooldustööd"), self.assertRaises(OSError):
            h.flights_of("500500")

    def test_a_home_near_an_edge_is_in_both_squares(self) -> None:
        near = {**GABLE, "x": 500995.0}
        self.assertEqual(sorted(h.squares_of([GABLE, near])), ["500500", "500501"])
        self.assertEqual(len(h.squares_of([GABLE, near])["500500"]), 2)

    def test_keeps_the_house_and_its_yard_to_the_grain(self) -> None:
        of = {**GABLE, "northDeg": 30}
        rng = np.random.default_rng(5)
        points = np.c_[rng.uniform(-20, 20, (4000, 2)), rng.uniform(30, 48, 4000), rng.choice([HOUSE, PLANT, GROUND], 4000)]
        near = h.round_home(of, points)
        x, z = f.to_own(near[:, 0], near[:, 1], 30)
        self.assertLess(np.abs(x).max(), 12)
        self.assertGreater(np.abs(x).max(), 11)
        self.assertLess(np.abs(z).max(), 10)
        with tempfile.TemporaryDirectory() as name:
            file = Path(name) / "500500_2023_madal.npz.xz"
            file.write_bytes(h.pack([of, {**of, "etak": "2"}], [near, near[:0]]))
            self.assertEqual(h.homes_in(file), {"1": len(near), "2": 0})
            back = h.unpack(file)["1"]
        self.assertEqual(len(back), len(near))
        self.assertLess(np.abs(np.sort(back[:, :3], axis=0) - np.sort(near[:, :3], axis=0)).max(), 0.02)
        self.assertEqual(sorted(back[:, 3]), sorted(near[:, 3]))

    def test_from_the_states_file_to_the_page(self) -> None:
        points = flight(GABLE, gable, box(2, 1, 0.8, 7.8))
        with tempfile.TemporaryDirectory() as name:
            at = Path(name)
            las = laspy.create(point_format=6, file_version="1.4")
            las.header.scales, las.header.offsets = [0.01] * 3, [500000, 6500000, 0]
            las.x, las.y, las.z = points[:, 0] + GABLE["x"], points[:, 1] + GABLE["y"], points[:, 2]
            las.classification = points[:, 3].astype(np.uint8)
            las.write(at / "one.laz")
            (at / "500500_2023_madal.npz.xz").write_bytes(h.keep(str(at / "one.laz"), [GABLE]))
            (at / "homes.json").write_text(json.dumps([GABLE, {**GABLE, "etak": "3", "x": 503250.0}]))
            # a square that is there is read again only for a home that it lacks
            asked = []
            with mock.patch.object(h, "flights_of", return_value=[(2023, "madal")]), mock.patch.object(h, "ask", side_effect=lambda url: asked.append(url) or open(at / "one.laz", "rb")):
                h.read("500500", [GABLE], at)
                self.assertEqual(asked, [])
                h.read("500500", [GABLE, {**GABLE, "etak": "2"}], at)
            self.assertEqual(len(asked), 1)
            self.assertEqual(sorted(f.Points(at)), ["1", "2"])
            subprocess.run([sys.executable, SCRIPTS / "found.py", at / "homes.json", at, at], check=True, capture_output=True)
            told = json.loads(gzip.decompress((at / "found/v1/1000_13000.json.gz").read_bytes()))["homes"]["1"]
            self.assertEqual(json.loads(gzip.decompress((at / "found/v1/1006_13000.json.gz").read_bytes())), {"homes": {}})
        self.assertEqual((told["year"], told["at"]), (2023, [500250.0, 6500250.0, 0]))
        self.assertEqual(len(told["chimneys"]), 1)

    def test_a_square_that_cannot_be_read_does_not_stop_the_rest(self) -> None:
        with tempfile.TemporaryDirectory() as name:
            (Path(name) / "homes.json").write_text(json.dumps([GABLE, {**GABLE, "x": 503500.0}]))
            read = []
            def one(square: str, *_: object) -> None:
                read.append(square)
                if square == "500500":
                    raise OSError("broken")
            for may, code in (("0", 1), ("1", 0)):
                with mock.patch.object(h, "read", one), mock.patch.object(sys, "argv", ["heights.py", f"{name}/homes.json", name, "--may-fail", may]), mock.patch.object(sys, "stderr"):
                    self.assertEqual(h.main(), code)
            self.assertEqual(sorted(read), ["500500", "500500", "500503", "500503"])


class HomesTest(unittest.TestCase):
    def test_each_home_is_in_one_part_with_the_rest_of_its_square(self) -> None:
        homes = [{**GABLE, "etak": str(n), "x": 500000.0 + 370 * n, "y": 6500000.0 + 910 * (n % 7)} for n in range(90)]
        parts = m.parts_of(homes, 4)
        self.assertEqual(sorted(h["etak"] for p in parts for h in p), sorted(h["etak"] for h in homes))
        squares = [{(h["x"] // 1000, h["y"] // 1000) for h in p} for p in parts]
        self.assertEqual(sum(map(len, squares)), len(set.union(*squares)))
        self.assertLessEqual(max(map(len, squares)) - min(map(len, squares)), 1)

    def test_takes_the_homes_out_of_the_tiles(self) -> None:
        house = {**GABLE, "tyyp": 10, "h": 7, "walls": []}
        others = [{**house, "tyyp": 20}, {**house, "h": 20}, {**house, "size": [5, 3, 5]}, {**house, "roofs": []}]
        with tempfile.TemporaryDirectory() as name:
            at = Path(name)
            (at / "manifest.json").write_text("{}")
            (at / "1000_13000.json.gz").write_bytes(gzip.compress(json.dumps({"v": 1, "buildings": [house, *others]}).encode()))
            run = lambda *more: subprocess.run([sys.executable, "-I", SCRIPTS / "homes.py", at, at / "out", *more], capture_output=True, text=True)  # noqa: E731
            done = run("--parts", "1")
            self.assertEqual(done.stdout.strip(), "[0]")
            self.assertEqual(json.loads((at / "out/0.json").read_text()), [GABLE])
            self.assertNotEqual(run("--parts", "1", "--only", "3").returncode, 0)


if __name__ == "__main__":
    unittest.main()
