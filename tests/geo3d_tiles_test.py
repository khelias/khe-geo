#!/usr/bin/env python3
"""Unit tests for scripts/geo3d_tiles.py."""
from __future__ import annotations

import gzip
import io
import json
import multiprocessing
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import geo3d_tiles as g  # noqa: E402


def fail_on_ten(n: int) -> int:
    if n == 10:
        raise ValueError("bad building")
    return n


class Geo3dTilesTest(unittest.TestCase):
    def test_clean_ring_drops_duplicates_and_closing_vertex(self) -> None:
        pts = [(0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (1.0, 1.0, 0.0), (0.0, 0.0, 0.0)]
        self.assertEqual(g.clean_ring(pts), [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (1.0, 1.0, 0.0)])

    def test_earclip_handles_non_convex_l_shape(self) -> None:
        # L-shaped polygon in XY plane (area = 4*4 - 2*2 = 12)
        pts = [(0.0, 0.0, 0.0), (4.0, 0.0, 0.0), (4.0, 2.0, 0.0), (2.0, 2.0, 0.0), (2.0, 4.0, 0.0), (0.0, 4.0, 0.0)]
        norm, area = g.poly_normal(pts)
        self.assertAlmostEqual(area, 12.0, places=5)
        tris = g.earclip_3d(pts, norm)
        self.assertEqual(len(tris), 4)
        tri_area = sum(
            abs(g.cross2((pts[a][0], pts[a][1]), (pts[b][0], pts[b][1]), (pts[c][0], pts[c][1]))) * 0.5
            for a, b, c in tris
        )
        self.assertAlmostEqual(tri_area, 12.0, places=5)

    def test_expand_roof_poly_keeps_shared_ridge_fixed_and_pushes_eaves_out(self) -> None:
        # Two sloped roof halves sharing ridge y=0, z=5
        half1 = [(-5.0, -4.0, 3.0), (5.0, -4.0, 3.0), (5.0, 0.0, 5.0), (-5.0, 0.0, 5.0)]
        half2 = [(5.0, 4.0, 3.0), (-5.0, 4.0, 3.0), (-5.0, 0.0, 5.0), (5.0, 0.0, 5.0)]
        norm, _ = g.poly_normal(half1)
        out = g.expand_roof_poly(half1, norm, g.outer_edges([half1, half2])[0], overhang=0.40)
        # Ridge vertices (indices 2 and 3) keep y=0, z=5 (shifted only along x by rake overhang)
        self.assertAlmostEqual(out[2][1], 0.0, places=3)
        self.assertAlmostEqual(out[2][2], 5.0, places=3)
        self.assertGreater(out[2][0], 5.2)
        self.assertLess(out[3][0], -5.2)
        # Eave vertices (indices 0 and 1) push past y=-4.0 outward
        self.assertLess(out[0][1], -4.2)
        self.assertLess(out[1][1], -4.2)

    def test_outer_edges_treats_a_hip_that_stops_short_as_inner(self) -> None:
        # Hip-end triangle whose sloped edges sit 0.5 m from the side face, as LiDAR faces often do
        side = [(-5.0, -4.0, 3.0), (5.0, -4.0, 3.0), (3.0, 0.0, 5.0), (-3.0, 0.0, 5.0)]
        hip_end = [(5.5, -4.0, 3.0), (5.5, 4.0, 3.0), (3.5, 0.0, 5.0)]
        side_outer, hip_outer = g.outer_edges([side, hip_end])
        self.assertEqual(side_outer, [True, False, True, True])
        self.assertEqual(hip_outer, [True, True, False])

    def test_synthetic_fixture_parsing_ids_tile_and_gzip_roundtrip(self) -> None:
        recs = list(g.iter_citygml_buildings(io.BytesIO(g.synthetic_fixture_gml())))
        self.assertEqual(len(recs), 2)
        main = recs[0]
        self.assertEqual(main["etak"], "999001")
        self.assertEqual(main["ehr"], "199900001")
        self.assertEqual(main["ads"], "EE99900001")
        self.assertEqual(main["tyyp"], 10)
        self.assertEqual(main["roofFaces"], 2)
        self.assertAlmostEqual(main["x"], 500250.0, places=1)
        self.assertAlmostEqual(main["y"], 6500250.0, places=1)
        self.assertEqual(g.tile_coords(main["x"], main["y"]), (1000, 13000))
        self.assertGreater(len(main["walls"]), 0)
        self.assertEqual(len(main["wallAo"]), len(main["walls"]) // 3)
        self.assertGreater(len(main["roofs"]), 0)
        self.assertGreater(len(main["fascia"]), 0)
        self.assertGreater(len(main["sokkel"]), 0)
        self.assertGreater(len(main["footprint"]), 0)

        with tempfile.TemporaryDirectory() as tmp:
            gml_path = Path(tmp) / "fixture.gml"
            out_dir = Path(tmp) / "out"
            gml_path.write_bytes(g.synthetic_fixture_gml())
            manifest = g.build_tiles(gml_path, out_dir)
            self.assertEqual(manifest["tileCount"], 1)
            self.assertEqual(manifest["buildingCount"], 2)
            self.assertEqual(manifest["tileSizeM"], 500)
            tile_file = out_dir / "v1" / "1000_13000.json.gz"
            self.assertTrue(tile_file.exists())
            parsed = json.loads(gzip.decompress(tile_file.read_bytes()))
            self.assertEqual(parsed["tx"], 1000)
            self.assertEqual(parsed["ty"], 13000)
            self.assertEqual(len(parsed["buildings"]), 2)

    def test_pack_writes_each_corner_once_in_centimetres(self) -> None:
        rec = {"x": 1.5, "walls": [0.0, 0.0, 0.0, 1.27, 0.0, 0.0, 1.27, 3.1, -0.0], "sokkel": [], "wallAo": [1.0], "footprint": [],
               "roofs": [1.27, 0.0, 0.0, 0.0, 0.0, 0.0, -0.5, 3.1, 2.0], "fascia": []}
        self.assertEqual(g.pack(rec), {"x": 1.5, "n": [3, 0, 3, 0], "p": [0, 0, 0, 127, 0, 0, 0, 310, 0, -177, 0, 200], "i": [0, 0, 0, 2, 3, 0]})

    def test_the_small_tiles_hold_every_building_in_its_own_square(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            g.write_fixture_set(Path(tmp))
            self.assertEqual([p.name for p in sorted((Path(tmp) / "v2").glob("*.gz"))], ["2000_26000.json.gz", "2000_26001.json.gz", "2001_26000.json.gz", "2001_26001.json.gz"])
            empty = json.loads(gzip.decompress((Path(tmp) / "v2" / "2000_26000.json.gz").read_bytes()))
            self.assertEqual(empty, {"v": 2, "tx": 2000, "ty": 26000, "buildings": [], "beside": [[500250.0, 6500250.0, 12.0, 8.0, 0]]})
            manifest = json.loads((Path(tmp) / "v2" / "manifest.json").read_text())
            self.assertEqual((manifest["v"], manifest["tileSizeM"], manifest["buildingCount"]), (2, 250, 2))

    def test_a_building_reaches_into_the_squares_beside_its_own(self) -> None:
        # 30 m long, its middle 10 m west of the square 2001_26001, or 25 m
        self.assertTrue(g.reaches([500240.0, 6500300.0, 30.0, 8.0, 0], 2001, 26001))
        self.assertFalse(g.reaches([500225.0, 6500300.0, 30.0, 8.0, 0], 2001, 26001))
        self.assertFalse(g.reaches([500240.0, 6500300.0, 30.0, 8.0, 0], 2001, 26000))

    def test_build_tiles_in_a_pool_matches_a_serial_build(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            gml_path = Path(tmp) / "fixture.gml"
            gml_path.write_bytes(g.synthetic_fixture_gml())
            serial = g.build_tiles(gml_path, Path(tmp) / "w1", workers=1)
            pooled = g.build_tiles(gml_path, Path(tmp) / "w2", workers=2)
            del serial["generatedAt"], pooled["generatedAt"]
            self.assertEqual(serial, pooled)
            tiles1 = sorted((Path(tmp) / "w1").glob("v?/*.json.gz"))
            tiles2 = sorted((Path(tmp) / "w2").glob("v?/*.json.gz"))
            self.assertEqual([t.parent.name + t.name for t in tiles1], ["v11000_13000.json.gz", *(f"v2{x}_{y}.json.gz" for x in (2000, 2001) for y in (26000, 26001))])
            self.assertEqual([t.name for t in tiles1], [t.name for t in tiles2])
            for a, b in zip(tiles1, tiles2):
                self.assertEqual(a.read_bytes(), b.read_bytes())

    def test_a_worker_error_ends_the_pool_instead_of_hanging(self) -> None:
        started = time.monotonic()
        with self.assertRaises(ValueError):
            with multiprocessing.Pool(2) as pool:
                list(g.imap_batched(pool, fail_on_ten, range(100_000), g.CHUNK_SIZE * 2))
        self.assertLess(time.monotonic() - started, 20)


if __name__ == "__main__":
    unittest.main(verbosity=0)
