"""
Builds app/lib/reelPlaces/data/hk-territories.json (Track M, M6): Hong Kong's four
territories as land polygons, from the Home Affairs Department's 18 District Council
boundaries clipped to the OpenStreetMap coastline. Run once; the output is committed.

    python3 scripts/reelPlaces/build_territories.py DISTRICTS.json COAST.json OUT.json

DISTRICTS.json: HAD's "District boundary" GeoJSON, from DATA.GOV.HK
  https://www.had.gov.hk/psi/hong-kong-administrative-boundaries/hksar_18_district_boundary.json
COAST.json: an Overpass API answer for the coastline ways around Hong Kong:
  [out:json][timeout:120];way["natural"="coastline"](22.10,113.78,22.62,114.55);out geom;

Needs shapely 2. Provenance and licences: app/lib/reelPlaces/data/README.md.
"""

import json
import math
import sys

from shapely.geometry import LineString, MultiPolygon, Point, Polygon, mapping, shape
from shapely.ops import polygonize, unary_union

# The four territories the reel data already uses (hk-places.json `region`).
REGION = {
    "Central and Western": "Hong Kong Island",
    "Wan Chai": "Hong Kong Island",
    "Eastern": "Hong Kong Island",
    "Southern": "Hong Kong Island",
    "Yau Tsim Mong": "Kowloon",
    "Sham Shui Po": "Kowloon",
    "Kowloon City": "Kowloon",
    "Wong Tai Sin": "Kowloon",
    "Kwun Tong": "Kowloon",
    "Islands": "Lantau & Islands",
}
NEW_TERRITORIES = {"Kwai Tsing", "Tsuen Wan", "Tuen Mun", "Yuen Long", "North", "Tai Po", "Sha Tin", "Sai Kung"}
ORDER = ["Hong Kong Island", "Kowloon", "New Territories", "Lantau & Islands"]
# ~40 m at Hong Kong's latitude, about 4 px at zoom 13, where the hatching starts to fade:
# it keeps the file (and the outlines projected every camera frame) to a few thousand points.
SIMPLIFY_DEG = 0.0004
# Islets smaller than 0.03 km² carry no hatching worth drawing.
MIN_AREA_KM2 = 0.03
# Four decimals of a degree is ~11 m: finer than the simplification.
DECIMALS = 4
KM_PER_DEG = 111.32
COS_LAT = math.cos(math.radians(22.35))


def km2(geom):
    return geom.area * KM_PER_DEG * KM_PER_DEG * COS_LAT


def land_side(face, coast):
    """OpenStreetMap draws coastline with the land on its left: test the face against the nearest coast segment."""
    p = face.representative_point()
    best = None
    for line in coast:
        d = line.distance(p)
        if best is None or d < best[0]:
            best = (d, line)
    line = best[1]
    s = line.project(p)
    a = line.interpolate(max(0.0, s - 1e-6))
    b = line.interpolate(min(line.length, s + 1e-6))
    if a.equals(b):
        a, b = line.interpolate(max(0.0, s - 1e-4)), line.interpolate(min(line.length, s + 1e-4))
    q = line.interpolate(s)
    cross = (b.x - a.x) * (p.y - q.y) - (b.y - a.y) * (p.x - q.x)
    return cross > 0


def main(districts_path, coast_path, out_path):
    districts = []
    for f in json.load(open(districts_path, encoding="utf-8"))["features"]:
        name = f["properties"]["District"].removesuffix(" District")
        districts.append((name, shape(f["geometry"]).buffer(0)))
    assert len(districts) == 18, len(districts)
    # Every name must be one we know, so a renamed district can't fall silently into the New Territories.
    unknown = {n for n, _ in districts} - set(REGION) - NEW_TERRITORIES
    assert not unknown, unknown

    area = unary_union([g for _, g in districts])
    coast = []
    for el in json.load(open(coast_path, encoding="utf-8"))["elements"]:
        if el.get("type") == "way" and el.get("geometry") and len(el["geometry"]) >= 2:
            coast.append(LineString([(n["lon"], n["lat"]) for n in el["geometry"]]))
    coast_in = [c for c in coast if c.intersects(area)]

    # Every face the district outline and the coastline cut the area into; keep the land ones.
    faces = list(polygonize(unary_union([area.boundary, *coast_in])))
    land = unary_union([f for f in faces if area.contains(f.representative_point()) and land_side(f, coast_in)])

    by_region = {r: [] for r in ORDER}
    names = {r: [] for r in ORDER}
    for name, g in districts:
        region = REGION.get(name, "New Territories")
        by_region[region].append(g.intersection(land))
        names[region].append(name)

    features = []
    total = 0.0
    for region in ORDER:
        merged = unary_union(by_region[region]).simplify(SIMPLIFY_DEG, preserve_topology=True)
        polys = [p for p in getattr(merged, "geoms", [merged]) if isinstance(p, Polygon) and km2(p) >= MIN_AREA_KM2]
        geom = MultiPolygon(polys)
        total += km2(geom)
        coords = json.loads(json.dumps(mapping(geom)), parse_float=lambda v: round(float(v), DECIMALS))
        features.append({"type": "Feature", "properties": {"region": region, "districts": sorted(names[region])}, "geometry": coords})
        print(f"{region}: {len(polys)} polygons, {km2(geom):.0f} km²", file=sys.stderr)

    # Hong Kong's land is about 1,110 km²; the district outlines alone take in about 2,750 km² with the sea.
    print(f"land {total:.0f} km² (districts with sea {km2(area):.0f} km²)", file=sys.stderr)
    assert 1000 < total < 1200, total
    json.dump({"type": "FeatureCollection", "features": features}, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main(*sys.argv[1:4])
