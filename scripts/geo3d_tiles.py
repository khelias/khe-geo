#!/usr/bin/env python3
"""Build gzipped JSON tiles of Estonian LoD2 buildings for the web, in two forms.

  python3 -I scripts/geo3d_tiles.py [--workers N] <input.gml|input.zip> <out_dir>
  python3 -I scripts/geo3d_tiles.py --fixture <out_tile.json.gz>
  python3 -I scripts/geo3d_tiles.py --fixture-set <out_dir>

Reads Maa- ja Ruumiamet Geo3D LoD2 CityGML (streaming via iterparse), pre-computes each building's
white architectural massing mesh (overhangs, fascia, sokkel, wall crevice AO, ground footprint),
and buckets into v1/<tx>_<ty>.json.gz (EPSG:3301, 500 m grid) plus v1/manifest.json, and the same
buildings packed (`pack`) into v2/<tx>_<ty>.json.gz (250 m grid) plus v2/manifest.json.
"""
from __future__ import annotations

import argparse
import collections
import contextlib
import datetime as dt
import gzip
import io
import itertools
import json
import math
import multiprocessing
import os
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

TILE_SIZE_M = 500
# half of it, so that a small square lies in one large one
SMALL_TILE_SIZE_M = 250
# how far out of a small square its glass and the pixels of its trees may still look
BESIDE_M = 5
# the triangles of a building, in the order `pack` counts them
PARTS = ("walls", "sokkel", "roofs", "fascia")
CHUNK_SIZE = 64
PROGRESS_EVERY = 50_000
NS = {
    "core": "http://www.opengis.net/citygml/2.0",
    "bldg": "http://www.opengis.net/citygml/building/2.0",
    "gen": "http://www.opengis.net/citygml/generics/2.0",
    "gml": "http://www.opengis.net/gml",
}
BTAG = f"{{{NS['bldg']}}}Building"
ID_ATTR = f"{{{NS['gml']}}}id"


def vsub(a: tuple[float, float, float], b: tuple[float, float, float]) -> tuple[float, float, float]:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def vadd(a: tuple[float, float, float], b: tuple[float, float, float]) -> tuple[float, float, float]:
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def vmul(a: tuple[float, float, float], s: float) -> tuple[float, float, float]:
    return (a[0] * s, a[1] * s, a[2] * s)


def vdot(a: tuple[float, float, float], b: tuple[float, float, float]) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def vcross(a: tuple[float, float, float], b: tuple[float, float, float]) -> tuple[float, float, float]:
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def vnorm(a: tuple[float, float, float]) -> tuple[float, float, float]:
    length = math.hypot(*a)
    return (a[0] / length, a[1] / length, a[2] / length) if length > 1e-9 else (0.0, 0.0, 0.0)


def seg_dist(p: tuple[float, float, float], a: tuple[float, float, float], b: tuple[float, float, float]) -> float:
    ab = vsub(b, a)
    ll = vdot(ab, ab)
    t = 0.0 if ll < 1e-12 else max(0.0, min(1.0, vdot(vsub(p, a), ab) / ll))
    return math.dist(p, vadd(a, vmul(ab, t)))


# LiDAR roof faces often stop short of each other at hips and valleys, by up to ~0.8 m
EDGE_JOIN_M = 1.0


def outer_edges(rings: list[list[tuple[float, float, float]]]) -> list[list[bool]]:
    """Per roof ring, whether each edge i -> i+1 is an outer edge (eave or verge) rather than one that meets another face."""
    segs = [[(r[i], r[(i + 1) % len(r)]) for i in range(len(r))] for r in rings]
    return [
        [
            not any(
                max(seg_dist(a, c, d), seg_dist(b, c, d)) < EDGE_JOIN_M
                for j, other in enumerate(segs)
                if j != fi
                for c, d in other
            )
            for a, b in face
        ]
        for fi, face in enumerate(segs)
    ]


def clean_ring(coords: list[tuple[float, float, float]]) -> list[tuple[float, float, float]]:
    pts: list[tuple[float, float, float]] = []
    for p in coords:
        if not pts or (abs(p[0] - pts[-1][0]) > 1e-4 or abs(p[1] - pts[-1][1]) > 1e-4 or abs(p[2] - pts[-1][2]) > 1e-4):
            pts.append(p)
    while len(pts) > 1 and (
        abs(pts[0][0] - pts[-1][0]) < 1e-4
        and abs(pts[0][1] - pts[-1][1]) < 1e-4
        and abs(pts[0][2] - pts[-1][2]) < 1e-4
    ):
        pts.pop()
    return pts


def poly_normal(pts: list[tuple[float, float, float]]) -> tuple[tuple[float, float, float], float]:
    nx = ny = nz = 0.0
    n = len(pts)
    for i in range(n):
        p1, p2 = pts[i], pts[(i + 1) % n]
        nx += (p1[1] - p2[1]) * (p1[2] + p2[2])
        ny += (p1[2] - p2[2]) * (p1[0] + p2[0])
        nz += (p1[0] - p2[0]) * (p1[1] + p2[1])
    length = math.hypot(nx, ny, nz)
    if length < 1e-9:
        return (0.0, 0.0, 0.0), 0.0
    return (nx / length, ny / length, nz / length), 0.5 * length


def cross2(a: tuple[float, float], b: tuple[float, float], c: tuple[float, float]) -> float:
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def pt_in_tri(
    p: tuple[float, float],
    a: tuple[float, float],
    b: tuple[float, float],
    c: tuple[float, float],
) -> bool:
    c1, c2, c3 = cross2(a, b, p), cross2(b, c, p), cross2(c, a, p)
    return (c1 >= -1e-9 and c2 >= -1e-9 and c3 >= -1e-9) or (c1 <= 1e-9 and c2 <= 1e-9 and c3 <= 1e-9)


def earclip_3d(pts: list[tuple[float, float, float]], normal: tuple[float, float, float]) -> list[tuple[int, int, int]]:
    n = len(pts)
    if n < 3:
        return []
    if n == 3:
        return [(0, 1, 2)]
    nx, ny, nz = normal
    ref = (1.0, 0.0, 0.0) if abs(nx) < 0.8 else (0.0, 1.0, 0.0)
    ux, uy, uz = vnorm(vcross((nx, ny, nz), ref))
    vx, vy, vz = vcross((nx, ny, nz), (ux, uy, uz))
    p0 = pts[0]
    pts2 = [
        (
            (p[0] - p0[0]) * ux + (p[1] - p0[1]) * uy + (p[2] - p0[2]) * uz,
            (p[0] - p0[0]) * vx + (p[1] - p0[1]) * vy + (p[2] - p0[2]) * vz,
        )
        for p in pts
    ]
    area2 = sum(pts2[i][0] * pts2[(i + 1) % n][1] - pts2[(i + 1) % n][0] * pts2[i][1] for i in range(n))
    idxs = list(range(n))
    if area2 < 0:
        idxs.reverse()
    tris: list[tuple[int, int, int]] = []
    guard = 0
    while len(idxs) > 3 and guard < n * n:
        guard += 1
        clipped = False
        m = len(idxs)
        for i in range(m):
            ia, ib, ic = idxs[(i - 1) % m], idxs[i], idxs[(i + 1) % m]
            a, b, c = pts2[ia], pts2[ib], pts2[ic]
            if cross2(a, b, c) <= 1e-9:
                continue
            if any(pt_in_tri(pts2[k], a, b, c) for k in idxs if k not in (ia, ib, ic)):
                continue
            tris.append((ia, ib, ic))
            idxs.pop(i)
            clipped = True
            break
        if not clipped:
            break
    if len(idxs) == 3:
        tris.append((idxs[0], idxs[1], idxs[2]))
    if area2 < 0:
        tris = [(a, c, b) for (a, b, c) in tris]
    return tris


def expand_roof_poly(
    ring: list[tuple[float, float, float]],
    norm: tuple[float, float, float],
    edge_is_outer: list[bool],
    overhang: float,
) -> list[tuple[float, float, float]]:
    """Expand outer roof edges outward in the roof plane; ridges, hips and valleys stay fixed."""
    n = len(ring)
    if n < 3:
        return ring
    cent = (
        sum(p[0] for p in ring) / n,
        sum(p[1] for p in ring) / n,
        sum(p[2] for p in ring) / n,
    )
    edge_dirs: list[tuple[float, float, float]] = []
    edge_outs: list[tuple[float, float, float]] = []
    for i in range(n):
        a, b = ring[i], ring[(i + 1) % n]
        d = vnorm(vsub(b, a))
        out = vnorm(vcross(d, norm))
        mid = vmul(vadd(a, b), 0.5)
        if vdot(out, vsub(mid, cent)) < 0:
            out = vmul(out, -1.0)
        edge_dirs.append(d)
        edge_outs.append(out)

    new_ring: list[tuple[float, float, float]] = []
    for i in range(n):
        p = ring[i]
        ip = (i - 1) % n
        b1, b2 = edge_is_outer[ip], edge_is_outer[i]
        o1, o2 = edge_outs[ip], edge_outs[i]
        d1, d2 = edge_dirs[ip], edge_dirs[i]
        if not b1 and not b2:
            new_ring.append(p)
        elif b1 and not b2:
            denom = vdot(d2, o1)
            if abs(denom) > 0.25:
                shift = vmul(d2, max(-0.8, min(0.8, overhang / denom)))
                if vdot(shift, o1) < 0:
                    shift = vmul(shift, -1.0)
                new_ring.append(vadd(p, shift))
            else:
                new_ring.append(vadd(p, vmul(o1, overhang)))
        elif b2 and not b1:
            denom = vdot(d1, o2)
            if abs(denom) > 0.25:
                shift = vmul(d1, max(-0.8, min(0.8, overhang / denom)))
                if vdot(shift, o2) < 0:
                    shift = vmul(shift, -1.0)
                new_ring.append(vadd(p, shift))
            else:
                new_ring.append(vadd(p, vmul(o2, overhang)))
        else:
            bis = vadd(o1, o2)
            bl = math.hypot(*bis)
            if bl > 0.3:
                bis_n = vmul(bis, 1.0 / bl)
                c = max(0.45, vdot(bis_n, o1))
                new_ring.append(vadd(p, vmul(bis_n, min(overhang * 1.6, overhang / c))))
            else:
                new_ring.append(vadd(p, vmul(o1, overhang)))
    return new_ring


def build_record(
    etak: str,
    ehr: str,
    ads: str,
    tyyp: int,
    als: str,
    height: float,
    polys: list[list[tuple[float, float, float]]],
) -> dict | None:
    """Convert raw EPSG:3301 (Easting, Northing, Z) polygons into a compact v3 tile record."""
    if height < 2.0 or len(polys) < 5:
        return None
    all_pts = [p for ring in polys for p in ring]
    if not all_pts:
        return None
    xs = [p[0] for p in all_pts]
    ys = [p[1] for p in all_pts]
    zs = [p[2] for p in all_pts]
    span_x, span_y = max(xs) - min(xs), max(ys) - min(ys)
    if min(span_x, span_y) < 2.5 or max(span_x, span_y) > 120.0:
        return None

    cx = 0.5 * (min(xs) + max(xs))
    cy = 0.5 * (min(ys) + max(ys))
    z0 = min(zs)

    wall_edges: list[tuple[float, float]] = []
    roof_area = 0.0
    for ring in polys:
        norm, area = poly_normal(ring)
        if area < 0.05:
            continue
        if abs(norm[2]) < 0.2:
            low = sorted(ring, key=lambda p: p[2])[:2]
            dx, dy = low[1][0] - low[0][0], low[1][1] - low[0][1]
            el = math.hypot(dx, dy)
            if el > 1.0:
                wall_edges.append((el, math.atan2(dy, dx)))
        elif norm[2] > 0.2:
            roof_area += area
    if roof_area < 6.0:
        return None

    bins: dict[int, float] = {}
    for el, ang in wall_edges:
        deg = round((ang % (math.pi / 2)) * 180.0 / math.pi) % 90
        bins[deg] = bins.get(deg, 0.0) + el
    north_deg = max(bins, key=lambda k: bins[k]) if bins else 0
    theta = -math.radians(north_deg)
    ct, st = math.cos(theta), math.sin(theta)

    def xform(p: tuple[float, float, float]) -> tuple[float, float, float]:
        x, y, z = p[0] - cx, p[1] - cy, p[2] - z0
        return (x * ct - y * st, x * st + y * ct, z)

    wall_polys: list[tuple[list[tuple[float, float, float]], tuple[float, float, float]]] = []
    roof_polys: list[tuple[list[tuple[float, float, float]], tuple[float, float, float]]] = []
    loc_pts: list[tuple[float, float, float]] = []
    for ring in polys:
        lr = [xform(p) for p in ring]
        norm, area = poly_normal(lr)
        if area < 0.02:
            continue
        loc_pts.extend(lr)
        if abs(norm[2]) < 0.2:
            wall_polys.append((lr, norm))
        elif norm[2] > 0.2:
            roof_polys.append((lr, norm))
    if not wall_polys or not roof_polys:
        return None

    lxs = [p[0] for p in loc_pts]
    lys = [p[1] for p in loc_pts]
    lzs = [p[2] for p in loc_pts]
    mx = 0.5 * (min(lxs) + max(lxs))
    my = 0.5 * (min(lys) + max(lys))
    # Rotate (mx, my) back to world EPSG:3301 so outbuilding relative placement stays exact
    world_cx = cx + mx * ct + my * st
    world_cy = cy - mx * st + my * ct

    def shift_xy(ring: list[tuple[float, float, float]]) -> list[tuple[float, float, float]]:
        return [(p[0] - mx, p[1] - my, p[2]) for p in ring]

    wall_polys = [(shift_xy(r), n) for r, n in wall_polys]
    roof_polys = [(shift_xy(r), n) for r, n in roof_polys]

    outer = outer_edges([lr for lr, _ in roof_polys])

    def to3(p: tuple[float, float, float]) -> tuple[float, float, float]:
        return (round(p[0], 2), round(p[2], 2), round(-p[1], 2))

    overhang_scale = 0.65 if tyyp != 10 else 1.0
    wall_tris: list[float] = []
    wall_ao: list[float] = []
    sokkel_tris: list[float] = []
    roof_tris: list[float] = []
    fascia_tris: list[float] = []
    footprint: list[list[float]] = []

    for lr, norm in wall_polys:
        top_z = max(p[2] for p in lr)
        for ia, ib, ic in earclip_3d(lr, norm):
            for pt in (lr[ia], lr[ib], lr[ic]):
                wall_tris.extend(to3(pt))
                base_ao = 0.84 + 0.16 * min(1.0, max(0.0, pt[2] / 0.75))
                eave_ao = 0.76 + 0.24 * min(1.0, max(0.0, (top_z - pt[2]) / 0.90))
                wall_ao.append(round(min(base_ao, eave_ao), 2))
        m = len(lr)
        for i in range(m):
            a, b2 = lr[i], lr[(i + 1) % m]
            if a[2] < 0.35 and b2[2] < 0.35:
                footprint.append([round(a[0], 2), round(-a[1], 2), round(b2[0], 2), round(-b2[1], 2)])
                off = vmul((norm[0], norm[1], 0.0), 0.03)
                p0 = vadd((a[0], a[1], 0.0), off)
                p1 = vadd((b2[0], b2[1], 0.0), off)
                p2 = vadd((b2[0], b2[1], 0.28), off)
                p3 = vadd((a[0], a[1], 0.28), off)
                for q in (p0, p1, p2, p0, p2, p3):
                    sokkel_tris.extend(to3(q))

    for (lr, norm), lr_outer in zip(roof_polys, outer):
        is_flat = norm[2] > 0.97
        overhang = (0.12 if is_flat else 0.40) * overhang_scale
        thick = (0.22 if is_flat else 0.18) * overhang_scale
        top_ring = expand_roof_poly(lr, norm, lr_outer, overhang=overhang)
        lift = (0.0, 0.0, 0.12) if is_flat else vmul(norm, 0.08)
        top_ring = [vadd(p, lift) for p in top_ring]
        bot_ring = [(p[0], p[1], p[2] - thick) for p in top_ring]
        for ia, ib, ic in earclip_3d(top_ring, norm):
            for q in (top_ring[ia], top_ring[ib], top_ring[ic]):
                roof_tris.extend(to3(q))
            for q in (bot_ring[ia], bot_ring[ic], bot_ring[ib]):
                fascia_tris.extend(to3(q))
        m = len(top_ring)
        for i in range(m):
            j = (i + 1) % m
            for q in (top_ring[i], bot_ring[i], bot_ring[j], top_ring[i], bot_ring[j], top_ring[j]):
                fascia_tris.extend(to3(q))

    return {
        "etak": etak,
        "ehr": ehr,
        "ads": ads,
        "tyyp": tyyp,
        "als": als,
        "x": round(world_cx, 2),
        "y": round(world_cy, 2),
        "h": round(height, 2),
        "northDeg": north_deg,
        "roofFaces": len(roof_polys),
        "size": [round(max(lxs) - min(lxs), 1), round(max(lzs), 1), round(max(lys) - min(lys), 1)],
        "walls": wall_tris,
        "wallAo": wall_ao,
        "sokkel": sokkel_tris,
        "roofs": roof_tris,
        "fascia": fascia_tris,
        "footprint": footprint,
    }


def iter_citygml_raw(stream: io.BufferedIOBase):
    """Stream `<bldg:Building>` elements from a CityGML XML stream as `record_from_raw` tuples.

    The posList texts stay strings: parsing them into rings is left to `record_from_raw`, which
    the workers run, so the serial XML stream does as little as it can.
    """
    member_tag = f"{{{NS['core']}}}cityObjectMember"
    root = None
    for event, elem in ET.iterparse(stream, events=("start", "end")):
        if event == "start":
            if root is None:
                root = elem
            continue
        if elem.tag == member_tag:
            elem.clear()
            if root is not None:
                root.clear()
            continue
        if elem.tag != BTAG:
            continue
        etak = ehr = ads = ""
        for ref in elem.findall("core:externalReference", NS):
            sys_url = (ref.findtext("core:informationSystem", default="", namespaces=NS) or "").lower()
            name = (ref.findtext("core:externalObject/core:name", default="", namespaces=NS) or "").strip()
            if "ehr.ee" in sys_url:
                ehr = name
            elif "adsavalik" in sys_url:
                ads = name
            elif "topograafiline" in sys_url or "etak" in sys_url:
                etak = name
        if not etak:
            gid = elem.attrib.get(ID_ATTR, "")
            if gid.startswith("etak_"):
                etak = gid.split("_")[1]
        tyyp = 0
        for attr in elem.findall("gen:intAttribute", NS):
            if attr.attrib.get("name") == "tyyp":
                try:
                    tyyp = int(attr.findtext("gen:value", default="0", namespaces=NS) or "0")
                except ValueError:
                    tyyp = 0
        if tyyp not in (10, 20):
            elem.clear()
            continue
        als = ""
        for attr in elem.findall("gen:stringAttribute", NS):
            if attr.attrib.get("name") == "als_aasta":
                als = (attr.findtext("gen:value", default="", namespaces=NS) or "").strip()
        try:
            height = float(elem.findtext("bldg:measuredHeight", default="0", namespaces=NS) or "0")
        except ValueError:
            height = 0.0
        pos_texts = [pos.text for pos in elem.findall(".//gml:posList", NS) if pos.text]
        elem.clear()
        yield (etak, ehr, ads, tyyp, als, height, pos_texts)


def record_from_raw(raw: tuple) -> dict | None:
    """`build_record` on one `iter_citygml_raw` tuple, its posList texts parsed into rings."""
    etak, ehr, ads, tyyp, als, height, pos_texts = raw
    polys: list[list[tuple[float, float, float]]] = []
    for text in pos_texts:
        nums = [float(v) for v in text.split()]
        if len(nums) < 9 or len(nums) % 3 != 0:
            continue
        # CityGML EPSG:3301 stores Northing, Easting, Z -> swap to (Easting, Northing, Z)
        ring = clean_ring([(nums[i + 1], nums[i], nums[i + 2]) for i in range(0, len(nums), 3)])
        if len(ring) >= 3:
            polys.append(ring)
    return build_record(etak, ehr, ads, tyyp, als, height, polys)


def iter_citygml_buildings(stream: io.BufferedIOBase):
    """Stream `<bldg:Building>` elements from a CityGML XML stream into `build_record` dicts."""
    for raw in iter_citygml_raw(stream):
        rec = record_from_raw(raw)
        if rec is not None:
            yield rec


def pack(rec: dict) -> dict:
    """The record in v2's form, which src/state/packed.ts turns back into the very same numbers.

    The triangles share most of their corners, so each corner is written once: `n` how many points each of
    PARTS has, `p` the corners in whole centimetres as steps from the one before, `i` for each point 0 for
    the next new corner, else how many corners back it is. What the globe does not draw is left out.
    """
    seen: dict[tuple[int, int, int], int] = {}
    counts: list[int] = []
    steps: list[int] = []
    back: list[int] = []
    last = (0, 0, 0)
    for part in PARTS:
        flat = rec[part]
        counts.append(len(flat) // 3)
        for x, y, z in itertools.batched(flat, 3):
            corner = (round(x * 100), round(y * 100), round(z * 100))
            at = seen.get(corner)
            if at is None:
                seen[corner] = len(seen)
                steps += (corner[0] - last[0], corner[1] - last[1], corner[2] - last[2])
                last = corner
                back.append(0)
            else:
                back.append(len(seen) - at)
    plain = {k: v for k, v in rec.items() if k not in (*PARTS, "wallAo", "footprint")}
    return {**plain, "n": counts, "p": steps, "i": back}


def reaches(box: list[float], tx: int, ty: int) -> bool:
    """Whether a building may stand on or within BESIDE_M of the small square, by the circle round its box."""
    x, y, width, depth, _ = box
    west, south = tx * SMALL_TILE_SIZE_M, ty * SMALL_TILE_SIZE_M
    dx = max(west - x, 0.0, x - west - SMALL_TILE_SIZE_M)
    dy = max(south - y, 0.0, y - south - SMALL_TILE_SIZE_M)
    return math.hypot(dx, dy) <= math.hypot(width, depth) / 2 + BESIDE_M


def tile_coords(easting: float, northing: float, size: int = TILE_SIZE_M) -> tuple[int, int]:
    return (math.floor(easting / size), math.floor(northing / size))


def tile_line(raw: tuple) -> tuple[int, int, str] | None:
    """One building's tile and what the shard keeps of it: its small tile, its box on the ground and its JSON in both forms, with
    tabs between, which JSON never holds. None when `build_record` drops it (runs in the workers)."""
    rec = record_from_raw(raw)
    if rec is None:
        return None
    tx, ty = tile_coords(rec["x"], rec["y"])
    small = "_".join(map(str, tile_coords(rec["x"], rec["y"], SMALL_TILE_SIZE_M)))
    box = [rec["x"], rec["y"], rec["size"][0], rec["size"][2], rec["northDeg"]]
    return tx, ty, "\t".join((small, *(json.dumps(part, separators=(",", ":")) for part in (box, rec, pack(rec)))))


def imap_batched(pool, fn, items, batch_size: int):
    """`pool.imap` in input order, holding at most two batches of input in memory.

    Pool.imap alone reads its input as fast as it can, so the parsed buildings of a nationwide
    archive would pile up ahead of the workers. The next batch is read while the pool works on
    the one before it, so the parse and the workers still overlap.
    """
    pending: collections.deque = collections.deque()
    for batch in itertools.batched(items, batch_size):
        pending.append(pool.imap(fn, batch, chunksize=CHUNK_SIZE))
        if len(pending) > 1:
            yield from pending.popleft()
    while pending:
        yield from pending.popleft()


def build_tiles(
    input_path: Path,
    out_dir: Path,
    source_label: str = "Maa- ja Ruumiamet Geo3D LoD2",
    workers: int = 1,
) -> dict:
    """Stream buildings into <= 64 temporary shard files, then gzip one shard at a time (keeps peak RAM < 100 MB).

    With `workers` > 1 the meshes are built in a process pool; the XML stream and the shard writes
    stay here, and `imap` keeps the input order, so the tiles are byte-identical to a serial run.
    """
    count = 0
    started = time.monotonic()
    sizes: dict[int, list[int]] = {1: [], 2: []}
    for form in sizes:
        (out_dir / f"v{form}").mkdir(parents=True, exist_ok=True)

    def write_tile(form: int, tx: int, ty: int, buildings: list[str], beside: str = "") -> None:
        payload = f'{{"v":{form},"tx":{tx},"ty":{ty},"buildings":[{",".join(buildings)}]{beside}}}'.encode("utf-8")
        gz = gzip.compress(payload, compresslevel=9, mtime=0)
        (out_dir / f"v{form}" / f"{tx}_{ty}.json.gz").write_bytes(gz)
        sizes[form].append(len(gz))

    with tempfile.TemporaryDirectory(prefix="geo3d-shards-") as tmp:
        tmp_path = Path(tmp)
        shard_handles: dict[int, io.TextIOWrapper] = {}
        shard_paths: dict[int, Path] = {}

        def consume(stream: io.BufferedIOBase, pool) -> None:
            nonlocal count
            raw = iter_citygml_raw(stream)
            if pool is None:
                lines = map(tile_line, raw)
            else:
                lines = imap_batched(pool, tile_line, raw, workers * CHUNK_SIZE * 4)
            for item in lines:
                if item is None:
                    continue
                tx, ty, kept = item
                shard = (tx * 31 + ty) & 63
                fh = shard_handles.get(shard)
                if fh is None:
                    sp = tmp_path / f"shard_{shard}.jsonl"
                    shard_paths[shard] = sp
                    fh = sp.open("w", encoding="utf-8")
                    shard_handles[shard] = fh
                fh.write(f"{tx} {ty} {kept}\n")
                count += 1
                if count % PROGRESS_EVERY == 0:
                    print(f"geo3d_tiles: {count} buildings, {time.monotonic() - started:.0f} s", file=sys.stderr, flush=True)

        pool_ctx = multiprocessing.Pool(workers) if workers > 1 else contextlib.nullcontext()
        try:
            with pool_ctx as pool:
                if input_path.suffix.lower() == ".zip":
                    with zipfile.ZipFile(input_path) as zf:
                        for member in sorted(zf.namelist()):
                            if member.lower().endswith(".gml"):
                                with zf.open(member) as fh:
                                    consume(fh, pool)
                else:
                    with input_path.open("rb") as fh:
                        consume(fh, pool)
        finally:
            for fh in shard_handles.values():
                fh.close()

        for shard in sorted(shard_paths):
            tiles: dict[tuple[int, int], list[str]] = {}
            with shard_paths[shard].open("r", encoding="utf-8") as sf:
                for line in sf:
                    tx_s, ty_s, kept = line.rstrip("\n").split(" ", 2)
                    tiles.setdefault((int(tx_s), int(ty_s)), []).append(kept)
            for (tx, ty), kept_here in sorted(tiles.items()):
                large: list[str] = []
                boxes: list[tuple[tuple[int, int], str]] = []
                # all four, an empty one too: an upload deletes nothing, so a square whose last house is gone has to be written over
                small: dict[tuple[int, int], list[str]] = {(tx * 2 + i, ty * 2 + j): [] for i in (0, 1) for j in (0, 1)}
                for kept in kept_here:
                    key, box_json, rec_json, packed_json = kept.split("\t")
                    large.append(rec_json)
                    sx, sy = key.split("_")
                    small[int(sx), int(sy)].append(packed_json)
                    boxes.append(((int(sx), int(sy)), box_json))
                write_tile(1, tx, ty, large)
                for square, packed in sorted(small.items()):
                    # the large tile says of every house in it where it stands: who tells trees from roofs needs those that reach in here
                    beside = [box for own, box in boxes if own != square and reaches(json.loads(box), *square)]
                    write_tile(2, *square, packed, f',"beside":[{",".join(beside)}]')

    generated_at = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    manifests = {
        form: {
            "v": form,
            "generatedAt": generated_at,
            "source": source_label,
            "tileSizeM": size,
            "tileCount": len(sizes[form]),
            "buildingCount": count,
            "totalBytes": sum(sizes[form]),
            "maxTileBytes": max(sizes[form], default=0),
        }
        for form, size in ((1, TILE_SIZE_M), (2, SMALL_TILE_SIZE_M))
    }
    for form, manifest in manifests.items():
        (out_dir / f"v{form}" / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifests[1]


def synthetic_fixture_gml() -> bytes:
    """An invented gable house + outbuilding at artificial coords (500250, 6500250) for tests/e2e."""
    # Main house: 12 m x 8 m, eaves 3.2 m, ridge 6.2 m, centered at E=500250, N=6500250, z0=40.0
    # Outbuilding: 5 m x 4 m, eaves 2.4 m, ridge 3.6 m, centered at E=500264, N=6500252, z0=40.0
    def ring_str(pts: list[tuple[float, float, float]]) -> str:
        # CityGML EPSG:3301: Northing Easting Z
        closed = pts + [pts[0]]
        return " ".join(f"{n:.2f} {e:.2f} {z:.2f}" for (e, n, z) in closed)

    def gable_polys(cx: float, cy: float, w: float, d: float, z0: float, ze: float, zr: float) -> list[list[tuple[float, float, float]]]:
        x0, x1 = cx - w / 2, cx + w / 2
        y0, y1 = cy - d / 2, cy + d / 2
        ym = cy
        return [
            [(x0, y0, z0), (x1, y0, z0), (x1, y0, ze), (x0, y0, ze)],
            [(x1, y1, z0), (x0, y1, z0), (x0, y1, ze), (x1, y1, ze)],
            [(x0, y1, z0), (x0, y0, z0), (x0, y0, ze), (x0, ym, zr), (x0, y1, ze)],
            [(x1, y0, z0), (x1, y1, z0), (x1, y1, ze), (x1, ym, zr), (x1, y0, ze)],
            [(x0, y0, ze), (x1, y0, ze), (x1, ym, zr), (x0, ym, zr)],
            [(x1, y1, ze), (x0, y1, ze), (x0, ym, zr), (x1, ym, zr)],
            [(x0, y1, z0), (x1, y1, z0), (x1, y0, z0), (x0, y0, z0)],
        ]

    def bldg_xml(etak: str, ehr: str, ads: str, tyyp: int, h: float, polys: list[list[tuple[float, float, float]]]) -> str:
        members = "".join(
            f"<gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing>"
            f"<gml:posList>{ring_str(p)}</gml:posList>"
            f"</gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember>"
            for p in polys
        )
        return (
            f"<core:cityObjectMember><bldg:Building gml:id=\"etak_{etak}_hooned\">"
            f"<core:externalReference><core:informationSystem>https://www.ehr.ee/</core:informationSystem>"
            f"<core:externalObject><core:name>{ehr}</core:name></core:externalObject></core:externalReference>"
            f"<core:externalReference><core:informationSystem>https://xgis.maaamet.ee/adsavalik/</core:informationSystem>"
            f"<core:externalObject><core:name>{ads}</core:name></core:externalObject></core:externalReference>"
            f"<gen:intAttribute name=\"tyyp\"><gen:value>{tyyp}</gen:value></gen:intAttribute>"
            f"<gen:stringAttribute name=\"als_aasta\"><gen:value>2024</gen:value></gen:stringAttribute>"
            f"<bldg:measuredHeight uom=\"m\">{h:.2f}</bldg:measuredHeight>"
            f"<bldg:lod2MultiSurface><gml:MultiSurface>{members}</gml:MultiSurface></bldg:lod2MultiSurface>"
            f"</bldg:Building></core:cityObjectMember>"
        )

    body = (
        bldg_xml("999001", "199900001", "EE99900001", 10, 6.2, gable_polys(500250.0, 6500250.0, 12.0, 8.0, 40.0, 43.2, 46.2))
        + bldg_xml("999002", "199900002", "ME99900002", 20, 3.6, gable_polys(500264.0, 6500252.0, 5.0, 4.0, 40.0, 42.4, 43.6))
    )
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<core:CityModel xmlns:core="http://www.opengis.net/citygml/2.0"'
        ' xmlns:bldg="http://www.opengis.net/citygml/building/2.0"'
        ' xmlns:gen="http://www.opengis.net/citygml/generics/2.0"'
        ' xmlns:gml="http://www.opengis.net/gml">'
        f"{body}</core:CityModel>"
    )
    return xml.encode("utf-8")


def write_fixture_tile(out_path: Path) -> None:
    recs = list(iter_citygml_buildings(io.BytesIO(synthetic_fixture_gml())))
    tx, ty = tile_coords(recs[0]["x"], recs[0]["y"])
    payload = json.dumps({"v": 1, "tx": tx, "ty": ty, "buildings": recs}, separators=(",", ":")).encode("utf-8")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(gzip.compress(payload, compresslevel=9, mtime=0))


def write_fixture_set(out_dir: Path) -> None:
    """The same made-up buildings as every tile of both forms, as a real build lays them out."""
    with tempfile.TemporaryDirectory(prefix="geo3d-fixture-") as tmp:
        gml = Path(tmp) / "fixture.gml"
        gml.write_bytes(synthetic_fixture_gml())
        build_tiles(gml, out_dir)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Build Geo3D LoD2 tiles for the web.")
    parser.add_argument("--fixture", type=Path, help="Write a synthetic test tile (.json.gz) and exit")
    parser.add_argument("--fixture-set", type=Path, help="Write the synthetic tiles of both forms into a directory and exit")
    parser.add_argument("input", nargs="?", type=Path, help="CityGML .gml or .zip archive")
    parser.add_argument("out_dir", nargs="?", type=Path, help="Output directory for v1/ and v2/ tiles")
    parser.add_argument(
        "--workers",
        type=int,
        default=(getattr(os, "process_cpu_count", os.cpu_count)() or 1),
        help="Processes building meshes (default: the cores this process may use)",
    )
    args = parser.parse_args(argv)
    if args.workers < 1:
        parser.error("--workers must be at least 1")
    if args.fixture:
        write_fixture_tile(args.fixture)
        return 0
    if args.fixture_set:
        write_fixture_set(args.fixture_set)
        return 0
    if not args.input or not args.out_dir:
        parser.print_help(sys.stderr)
        return 2
    manifest = build_tiles(args.input, args.out_dir, workers=args.workers)
    print(json.dumps(manifest))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
