# Reel places — provenance

`hk-places.json` is the owner's own list: 107 short videos about Hong Kong they saved between
17 November and 7 December 2026, enriched on 2026-12-07 into 115 places (Track M,
`docs/tracks/TRACK_M.md`). It is committed at the owner's request; it holds place facts and
public video URLs, nothing else.

| Field | Where it came from |
|---|---|
| `name`, `cat`, `addr`, reel `title` / `about` / `tips` / `until` | The owner's sheet and each video's caption, rewritten and checked by hand. A few addresses were confirmed against public listings (OpenRice, the MICHELIN Guide, Time Out, the venue's own page). |
| `lat`, `lng` where `geo` is `"osm"` (48 places) | Matched to a building or named place through the OpenStreetMap Nominatim search, accepted only when the result was a building or point of interest within 1.5 km of the hand estimate. © OpenStreetMap contributors, ODbL 1.0; the layer shows the attribution while it is on. |
| `lat`, `lng` where `geo` is `"estimate"` | Placed by hand from the address. `prec` says how far to trust it: `street` (on the named street or estate) or `area` (the neighbourhood only). |
| `district`, `region` | Point-in-polygon against the Hong Kong Home Affairs Department's 18 District Council boundaries. |
| `mtr`, `mtrM`, `walkMin` | Straight-line distance to the nearest MTR station; walking minutes assume 80 m/min with a 1.35 detour factor. A guide, not a route. |
| `mins`, `best`, `note` | Hand-written defaults by category, with per-place overrides where the source said so (sells out by 1 pm, closed Thursdays, ferry on weekends). Opening hours are included only where a public source gave them; check before going. |
| `nearby` | Other places in this file within 700 m, nearest first. |

The enrichment pipeline (Python, run once) lives outside the repository. To refresh the data,
regenerate it there and replace this file; `__tests__/dataset.test.ts` checks the schema and
the reel ↔ place links.

# Territory outlines — provenance and licences

`hk-territories.json` (Track M, M6) holds Hong Kong's four territories (Hong Kong Island,
Kowloon, New Territories, Lantau & Islands) as land polygons, for the reel layer's hatching
zoomed out. It is loaded lazily, the first time the layer is drawn below street zoom.

| Input | Source | Licence and attribution |
|---|---|---|
| District boundaries | Home Affairs Department, HKSAR Government: "District boundary" (the 18 District Council districts), on DATA.GOV.HK, `https://www.had.gov.hk/psi/hong-kong-administrative-boundaries/hksar_18_district_boundary.json`, downloaded 2026-12-07 | DATA.GOV.HK Terms and Conditions of Use (`https://data.gov.hk/en/terms-and-conditions`): free for commercial and non-commercial use, download, distribution and reproduction, on condition that the source is identified, the Government's and the Home Affairs Department's ownership is acknowledged, and attribution is given to the Government, the Department and DATA.GOV.HK. The layer's credit line names them while the hatching shows. The terms do not mention adaptation; the owner reviewed them and chose to clip the boundaries to land (2026-12-07). |
| Coastline | OpenStreetMap `natural=coastline` ways around Hong Kong, an Overpass API answer with OSM base timestamp 2026-12-07T06:58:06Z | © OpenStreetMap contributors, ODbL 1.0. Clipping to it makes `hk-territories.json` a derivative database: it is offered under the ODbL 1.0, and the layer's credit line says "Places and coastline © OpenStreetMap contributors". |

**How it was made.** `scripts/reelPlaces/build_territories.py` (Python, shapely 2; run once,
output committed) cuts the district outlines' union by the coastline, keeps each face on the
coastline's land side (OpenStreetMap draws land on the left), intersects every district with
that land, merges the districts into their territory (the same mapping as `hk-places.json`'s
`region`), simplifies by 0.0004° (about 40 m), drops islets under 0.03 km² and rounds to four
decimals. The result covers 1,126 km² of land (Hong Kong's land is about 1,110 km²; the
district outlines with their sea take in 2,768 km²). `__tests__/territories.test.ts` checks the
four territories, the land area, and that saved places fall on their own territory.

