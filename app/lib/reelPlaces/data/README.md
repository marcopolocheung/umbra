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
