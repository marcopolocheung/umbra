# Track K — Hong Kong Shade

> **Charter:** shadows and shaded routes in Hong Kong as trustworthy as in New York, then
> better, because Hong Kong publishes what New York never did:
> - every building's absolute height;
> - every covered walkway;
> - territory-wide terrain.
>
> Fix the towers first, then the covered walkways, then the hills, then full precomputed
> parity.

**Class:** Flagship data + shadow engine. A second city on the same contracts, and the first
place Umbra models terrain and permanent overhead cover.
**Runs alongside:** C, D, P, S freely.
- ⚠️ **A** on `app/lib/shadowField/**` and `app/lib/shadow/LocalShadowAdapter.ts`
  (K1, K2, K3, K4).
- ⚠️ **L** on `server/navigation-prep/**` (K1 normalizer, K5).
- ⚠️ **T** on `app/lib/city/registry.ts` (shared; see K0).
- ⚠️ **E/G/L** on `app/hooks/useRouting.ts` (K2, K3, K4).
- **`MapView.tsx` is contested** (K1, K4b). Edit it in the main session only, no subagent,
  and run `interface-reviewer` on the result.

**Sources (read once; don't redo the research):**
- `docs/research/hong-kong-parity-2026-12-04.md`: §3 (buildings, terrain, sun), §4 (cover),
  §5 (HK features), §6 (architecture).
- `server/navigation-prep/README.md`: the NYC pipeline that K1 and K5 extend (receipts,
  cache-only build, pointer-last publish, `audit:shade` gate).
- `docs/tracks/TRACK_T.md`: the transit sibling track, which shares the city registry.

---

## Current state

- **Active checkpoint:** K1 (LandsD buildings), PR open on `feat/k1-landsd-buildings`.
- **Done:** research, 2026-12-04. **K0**, delivered by Track T's T0 (#407, merged):
  `app/lib/city/registry.ts`, the API in K0 below.
- **Open PRs:** K1.
- **K1 as built (2026-12-04), where it differs from the plan below:**
  - Generation `hk-bld-2026-11-19-89b60a951527` was built locally and dry-run published
    only; the owner promotes. 342,063 features → 297,393 buildings (source 230,219 ·
    fallback 67,174 · unknown 0) + 44,667 open-sided + 3 rejected rings. Max height
    460.6 m. 4,137 tiles (z13 107 · z14 334 · z15 983 · z16 2,713), 55.1 MB, largest
    439 KB.
  - **Ring rejection:** NYC's `segmentsIntersect` (1e-12 deg² collinearity) misreads
    centimetre LandsD edges as crossings and would drop 11,738 valid footprints. HK
    rejects only proper crossings (3 rings). NYC is untouched; whether it over-rejects
    too is filed as an issue.
  - **z13** uses simplification tolerance 6 (the default 3 put four tiles at up to 780 KB).
  - **Manifest split:** `manifest.json` is small and pins `tiles.json` (the per-tile
    SHA-256 index) by digest, so the browser verifies a few KB, not 600 KB.
  - **No `fill-extrusion` work:** MapView has none. `LocalShadowAdapter` draws the 3D
    buildings from the same prisms it shadows, so the 3D view and the shadows agree
    already.
  - The descriptor is derived from the map (`activeBuildingSource(map)`: the
    `hk_buildings` source exists and the centre is in HK), so `useRouting` and
    `useSketch` needed no change.
  - Not done (the Optimal list): `shadow_truth.py` on a Central frame, region-aware
    `QUERY_PAD_M` (the manifest carries `maxHeightM` for it).
- **Decisions made (owner, 2026-12-04):**
  - Order: K0 registry → **K1 LandsD buildings (the tower fix)** → K2 covered walkways →
    K3 other raised casters → K4 terrain horizon → K5 the HK navigation-prep region (shade
    table, Sun Budget parity) → K6 pedestrian-network graph (footbridges, malls, air-con
    routing, escalators) → K7 small HK items.
  - **Pre-trip minimum: K0 + K1.** K2 is the next most valuable.
  - The live renderer stays **flat-earth** until K4b. Hillside error is stated, not hidden;
    the offline shade table (K5) is where terrain-relative heights land first.
  - Scaffolding is out of scope: HK has no open permit feed like NYC DOB NOW.
- **Blocked on:** nothing. K4 needs the terrain GeoTIFF downloaded once **by hand in a
  browser** (see Ground truth §C).
- **Next action:** K2 (covered walkways), branched from `main`.
- **Last verified:** 2026-12-04 on `feat/k1-landsd-buildings`: 3,096 tests / 193 files,
  navigation-prep 56 tests, e2e 17 passed + 1 pre-existing flake (`directionsDecor` rail;
  fails on main too).

---

## Ground truth (measured 2026-12-04; use these, don't re-research)

### A. LandsD `Building` (the NYC Building Footprints equivalent)

- FeatureServer: `https://portal.csdi.gov.hk/server/rest/services/common/landsd_rcd_1637211194312_35158/FeatureServer/0`
  - Max 3,000 records per page; CORS to our origin works.
  - Polygons, no Z. Spatial reference wkid 102140 = EPSG:2326 (HK1980); request
    `outSR=4326`.
- **Bulk GeoJSON (preferred for the producer):**
  `https://portal.csdi.gov.hk/csdi-webpage/file-api?dataset_id=landsd_rcd_1637211194312_35158&format=geojson&layer_name=Building`
  - Served as `Building_Outline_Public_v20261119_Building_converted.geojson`, **398,606,347
    bytes**, WGS84 lon/lat 2-D. Range requests work (206).
  - Updated monthly. Stream-parse it; don't `JSON.parse` 400 MB in one go.
- Fields: `OBJECTID, Shape_Length, Shape_Area, GeoRefNo, DateCreate ("30/04/2005"),
  BuildingBlockType, BuildingCSUID, BuildingID (int), Status, BuildingNameEN, BuildingNameTC,
  BaseHeight, TopHeight, Storeys, StoreysInBasement, DateStamp`.
- Counts:

  | Measure | Value |
  |---|---|
  | Features | **342,063**, all `Status = "Active"` |
  | `BuildingBlockType` | Tower 213,382 · Temporary Structure 74,961 · **Open-sided Structure 44,667** · Podium 9,053 |
  | `TopHeight` present | 235,847 (both base and top present, and top > base, on exactly these) |
  | Towers with heights | 213,373 / 213,382 |
  | Podiums with heights | 9,053 / 9,053 |
  | Open-sided with heights | 5,832 / 44,667 |
  | Temporary with heights | 9,136 / 74,961 |
  | `Storeys` present | 60,340 |
  | Max `TopHeight` | 957.4 (Tai Mo Shan summit structures) |

- **Heights are metres above Hong Kong Principal Datum (mPD), not above ground.** Samples to
  use as test fixtures (`TopHeight − BaseHeight` in brackets):

  | Building | Base | Top | Height | Storeys |
  |---|---|---|---|---|
  | General Post Office (Central waterfront) | 3.9 | 30.1 | [26.2] | 7 |
  | Kam Yuen Mansion Block B (Mid-Levels) | 131.4 | 151.2 | [19.8] | 7 |
  | Tregunter Tower 3 (Mid-Levels) | 189.9 | 371.7 | [181.8] | 60 |
  | Clovelly Court Block 1-2 | 163.9 | 296.8 | [132.9] | 40 |
  | Two IFC **podium** | 5.8 | 46.4 | [40.6] | 6 (`Podium`) |

  Towers on podiums are separate polygons. Treat each as standing on its own `BaseHeight`.
- OSM in HK is weak on height. In a bbox reaching into northern Shenzhen (so an upper
  bound): ~138k buildings, ~3k with `height`, ~65k with `building:levels`. Untagged buildings
  fall to `DEFAULT_BUILDING_HEIGHT_M = 3.1` (`geometry.ts` L73). **That is the tower
  problem.**
- Licence: CSDI / data.gov.hk terms (commercial and non-commercial use with attribution).
  Attribution text: "Building data © Lands Department, HKSAR Government (CSDI)".

### B. LandsD 3D Pedestrian Network (3DPN)

- FeatureServer: `https://portal.csdi.gov.hk/server/rest/services/common/landsd_rcd_1637222018065_52265/FeatureServer`
  - Layers: 0 `PedestrianRoute` (polyline, `hasZ`), 1000 `PedRouteRelTerminalPoly`,
    1001 `PedRouteRelSitePoly`, 1002 `PedRouteRelFloorPoly`, 1003 `PedRouteRelBldgPoly`,
    1004 `PedRouteRelDistancePost`, 1005 `AccessTime`, 1006 `AccessTimeDetails`.
  - Supports `outStatistics` / `groupByFieldsForStatistics`, used for the numbers below.
- **Bulk GeoJSON:** `…/csdi-webpage/file-api?dataset_id=landsd_rcd_1637222018065_52265&format=geojson&layer_name=PedestrianRoute`
  - Served as `3DPN_P2_20260617_PedestrianRoute_converted.geojson`, **608,062,332 bytes**.
  - LineStrings with `[lon, lat, z]`. z is metres; Kennedy Town praya reads 3.6, consistent
    with mPD.
  - Other layers: same URL with `layer_name=AccessTime` / `AccessTimeDetails`. Updated
    quarterly.
- **In the GeoJSON, coded fields are strings** (the FeatureServer returns integer codes):
  - `Location`: "Outdoor" | "Indoor" | "Paid" (inside MTR fare gates)
  - `FeatureType`: "Footway", "Footbridge", "Subway", "Service Lane", "Traffic Island",
    "RunIn", "Escalator", "Travelator", "Lift", "Ramp", "Staircase", "Stairlift", "Other",
    the MTR-internal `M_*` variants, "Generalized Walkway inside Park", "Footpath",
    "Village", "Track", and "Crossing - Signalized|Zebra|Cautionary|Others"
  - **`WeatherProof`: "Covered" | "NonCovered" | "Unclassified"**
  - `Direction`: "Both Ways" | "One Way Forward" | "One Way Backward"
  - `Gradient`: dimensionless rise over run, mostly 0–1
  - Other fields: `WheelchairAccess`, `WheelchairBarrier` ("True"/"False"),
    `CrossingFeature`, `ObstaclesType`, `StreetNameEN/TC`, `AliasNameEN/TC`, `FloorID`,
    `BuildingID_1/2`, `SiteID`, `TerminalID`, `AccessTimeID`, `PedestrianRouteID`,
    `Shape_Length` (m), `CreationDate`, `LastAmendmentDate` ("YYYYMMDD")
- `AccessTime`: `AccessTimeID, AccessTimeType ("OPEN"…), DescriptionEN/TC` (e.g. "Hotel
  Miramar"). `AccessTimeDetails`: `AccessTimeID, DayCode ("ED" = every day; others to
  enumerate), FromTime, ToTime` (HHMM ints, e.g. 700–2300).
- Totals: **465,892 segments, 9,526 km**.

  | `WeatherProof` / `Location` | Length | Segments |
  |---|---|---|
  | NonCovered | 8,500 km | 381,005 |
  | Covered | **971 km** | 80,043 |
  | Unclassified | 55 km | 4,844 |
  | Outdoor + Covered | **665 km** | 54,341 |
  | Indoor + Covered | 306 km | 25,702 |

  `FeatureType`: Footway 7,894 km; Footpath 430; park walkways 260; Staircase 225;
  Footbridge 134; Service Lane 121; Ramp 87; crossings ~213; Escalator 23; Subway 20;
  Lift 1,911 segments.
- Covered share by district (bbox `minLon,minLat,maxLon,maxLat` → share of length):

  | District | Bbox | Total km | Outdoor covered | Indoor covered | Other |
  |---|---|---|---|---|---|
  | Central/Admiralty | 114.150,22.276,114.170,22.287 | 124.9 | 13% | 9% | |
  | Mong Kok | 114.164,22.312,114.176,22.325 | 90.1 | 7% | 4% | 10% unclassified |
  | TST | 114.165,22.293,114.178,22.302 | 52.6 | 10% | 10% | |
  | Causeway Bay | 114.178,22.276,114.190,22.284 | 51.1 | 4% | 3% | |
  | Sha Tin centre | 114.183,22.378,114.193,22.386 | 47.3 | 9% | 15% | |

  Use these as acceptance sanity checks.
- **Unknown:** whether "Covered" includes shopfront canopies and tong-lau verandahs or only
  structural covered walkways. K2 records a 20-segment spot check (see K2), which is the
  only research this track still asks for.

### C. Terrain

- **LandsD 5 m DTM** (CSDI `landsd_rcd_1638158088368_93806`; data.gov.hk
  `hk-landsd-openmap-5m-grid-dtm`): GeoTIFF, 5 m grid, **±5 m**. It **includes some
  non-ground features such as elevated roads and bridges**.
  - **Scripted downloads are refused**: every `csdi-webpage/download/common/<hash>` link
    returned 403, and `file-api …format=geotiff` redirects to `downloadFail`.
  - **The owner downloads it once in a browser** from the CSDI portal page and drops it in
    `$NAVIGATION_PREP_ROOT/raw/hk/terrain/`. The producer records its SHA-256 in receipts
    like any other raw file.
  - A WMS (`…/MapServer/WMSServer`, layer `Digital_Terrain_Model2183`) exists for eyeballing
    only.
- **CEDD airborne LiDAR** (CSDI `cedd_rcd_1629267205233_87895`): helicopter survey
  2019-12-20 → 2020-02-02, all territory, EPSG:2326. Access is via the CEDD GEO open-data
  portal (`https://www.ginfo.cedd.gov.hk/GEOOpenData/eng/LIDAR.aspx`), and its download
  terms are unverified. **Optimal only.** Don't block on it.
- FABDEM (CC BY-NC-SA, used for NYC) is a last resort. The licence is worse and it isn't
  needed.
- **Datum:** LandsD heights, the 3DPN z and the DTM are all mPD. Building tops minus DTM
  ground need **no geoid conversion**, unlike NYC's EGM2008→EGM96.
- **Reference geometry (computed):** Statue Square (22.2809, 114.1597) → Victoria Peak
  summit (22.2759, 114.1455, 552 m): 1,564 m at bearing 249.3°, elevation angle **19.3°**.
  Sun at Central on 2026-12-21:

  | Time (HKT) | Altitude | Azimuth |
  |---|---|---|
  | 14:00 | 38.4° | 209.2° |
  | 15:00 | 30.2° | 222.7° |
  | 15:30 | 25.2° | 228.1° |
  | 16:00 | 19.9° | 232.7° |
  | 16:30 | 14.2° | 236.8° |
  | 17:00 | 8.3° | 240.4° |

  So in winter the Peak ridge shadows Central from **about 15:30–16:30**.
  - On 2026-06-21 the 16:00 sun is at 40.8°, az 282°, so no Peak shadow.
  - On 2026-03-20 the 17:00 sun is at 20.9°, az 261°, which is borderline.

### D. Sun geometry (HK vs NYC)

- 22.28° N. **The noon sun is north of the zenith from ~4 June to ~10 July**: south sides of
  east–west streets get noon sun.
- Noon altitude: June 88.8° (NYC 72.7°), December 44.3° (NYC 25.9°). Day length 10.6–13.4 h.
- In summer, building shade nearly vanishes at midday, and covered walkways and indoor links
  carry the whole shade budget then.
- Already handled, no change needed: `canopy.ts` skips the leaf-off season inside
  `TROPICS_LAT = 23.5`. Timezone resolution (tz-lookup → `Asia/Hong_Kong`, UTC+8, no DST)
  already works map-locally.

### E. Code facts (where each change lands)

- **Building source, hard-coded to MapTiler:**
  - `app/lib/shadow/LocalShadowAdapter.ts`: `isSourceLoaded('maptiler_planet')` (L347,
    L2087), a `sourcedata` check on `sourceId === 'maptiler_planet'` (L362), and
    `querySourceFeatures('maptiler_planet', {sourceLayer: 'building'})` (L2109), fed to
    `prismsFromTileFeatures`.
  - `app/lib/shadowField/providers.ts`: `TILE_SOURCE = "maptiler_planet"` (L156), and
    `TILE_LAYER` used by `createTilePrismProvider` (L171, L211).
  - `app/lib/building-snap.ts` L83, same source.
- **Heights:** `geometry.ts` `buildingHeightM(props)` (L106) reads `render_height` → `height`
  → `building:levels × 3.1` → 3.1. `PrismFootprint.baseM` exists (L48) for raised prisms,
  but the shadow index's mesh path supports **only ground-standing prisms** (comment ~L368).
- **ShadowField:**
  - `QUERY_PAD_M = 400` (L382)
  - `LOW_SUN_ALTITUDE_RAD` = 10° (L385)
  - `SIDEWALK_OFFSET_M = 4.0` (L333; sample points sit 4 m either side of the edge
    centreline)
  - `interface ShedProvider { source: "shed"; prismsFor(bbox); load?(bbox, signal) }` (L318)
- **Sheds:** `app/lib/shadowField/sheds.ts` `shedPrismsFromPermits(points, edges)`.
  Constants: `SHED_LENGTH_M` 15, `SHED_INNER_M` 2, `SHED_OUTER_M` 6, `SHED_BASE_M` 0.05,
  `SHED_HEIGHT_M` 0.1. That is a thin slab on the 2–6 m sidewalk band, which always
  shadows the 4 m sample point.
  - `providers.ts` `createShedProvider()` (L717) returns `NycShedProvider` (`bindEdges`,
    `drawnRings`, L676) and is gated by `NYC_BOUNDS` (L772).
  - Drawing: `app/lib/sheds/shedLayer.ts`, attached in `MapView.tsx` L16 / ~L804.
- **Provider wiring:** `app/hooks/useRouting.ts` L387–405 builds the provider lists:
  - buildings, first wins: `[createNycStaticPrismProvider(), createTilePrismProvider(…),
    createOverpassPrismProvider()]`
  - canopy: `[createOverpassCanopyProvider()]`
  - canopy raster: `[createRasterCanopyProvider()]`
  - sheds, additive: `[shedsRef.current]`

  `bindEdges` is at L807, and `setShedRings(sheds.drawnRings())` at L996–1007.
- **NYC-only navigation data:**
  - `shadeSlots.ts` `SHADE_ZONE = "America/New_York"` (L47), imported by `useRouting.ts`
    (L71, L729, L1141), `agent/shadeWindows.ts`, `reachGraph.ts` and `shadeTable.ts`.
  - `remoteNavigation.ts` reads `navigation/nyc/current.json`.
  - The navigation shard contract's generation regex is `nyc-…`.
  - The worker allow-list (`cloudflare/shadow-data-worker/src/index.ts`) has `navigation/nyc/`
    and `nyc-` generations.
  - `NavigationBuilding = {id, rings, heightM | null, heightSource:
    source|fallback|unknown, featureCode, status: active|under-construction|other}`.
- **Tests that must stay green:** the e2e `smoke` project serves a synthetic style whose
  `maptiler_planet` **geojson** source carries buildings (`e2e/fixtures/basemapStyle.ts`).
  Any source switch must leave non-HK behaviour exactly as it is.
- **Invariants that bite here:**
  - #3: `preserveDrawingBuffer` stays.
  - #4: `MapView` stays lazily imported.
  - **#5: any new painted shadow** (terrain, K4b) must satisfy `isBlueDominantShadowPixel`
    after compositing.

### F. Tooling on this machine

- Not on PATH in the research shell: `docker`, `gdalinfo`, `tippecanoe`. Available: `geotiff`
  (already an app dependency), and `~/miniconda3/bin/python` with NumPy/SciPy (navigation-prep
  `tools/` already uses it).
- Vector tiles are built in Node with **`@maplibre/geojson-vt` + `@maplibre/vt-pbf`**
  (dependencies of navigation-prep since K1; they were only transitive via `maplibre-gl`
  before). They are deterministic and need no native tools. `conda install -c
  conda-forge tippecanoe gdal` is acceptable if the session prefers it; say so in the PR.
- Geofabrik **does** have HK: `https://download.geofabrik.de/asia/china/hong-kong-latest.osm.pbf`
  (38.0 MB, updated 2026-12-04). Pin a dated copy for K5 as NYC does.

---

## Rules for every checkpoint

1. **Non-HK behaviour must not move.** NYC and every other city render and route exactly as
   before. Every client checkpoint states "NYC/elsewhere unchanged" with evidence: tests,
   `routeCompare`, and e2e smoke.
2. **Providers keep the contract:** `null` = can't speak for this area, never an empty set.
   An HK provider declines outside `CITIES.hk.bounds` and before its data loads.
3. **Producers are cache-only and receipted** (the navigation-prep conventions). Every
   download is pinned by SHA-256. `build` never touches the network.
4. **Honesty:**
   - Every derived number has a stated method, shown in notices and, where shown to users, in
     the UI.
   - Flat-earth limits on slopes are stated.
   - "Covered" is labelled "covered walkway (LandsD)", not "shade guaranteed".
   - Default heights are counted and surfaced (`heightSource: "fallback"`).
5. **Shadow colours are not touched** in K1–K3, so invariant #5 is not engaged. K4b engages it
   explicitly.
6. **One checkpoint = one PR**, four-sentence description, never merged by the session.
   Contested-file edits (`MapView.tsx`) stay in the main session.

---

## Checkpoints

### K0 — City registry (shared with Track T, T0)

If `app/lib/city/registry.ts` already exists, skip this. Otherwise create exactly:

```ts
export type CityId = "nyc" | "hk";
export const CITIES: Record<CityId, { bounds: GeoBounds; zone: string }> = {
  nyc: { bounds: { south: 40.47, west: -74.27, north: 40.93, east: -73.68 }, zone: "America/New_York" },
  hk:  { bounds: { south: 22.13, west: 113.82, north: 22.57, east: 114.45 }, zone: "Asia/Hong_Kong" },
};
export function cityFor(bbox: GeoBounds): CityId | null; // city containing the bbox centre
export function cityAt(lng: number, lat: number): CityId | null;
```

Re-export NYC bounds as `NYC_BOUNDS` from `sidewalkSheds.ts` so there is one source.

Tests: Times Sq → nyc; Statue Square → hk; Shenzhen Futian (22.54, 114.05) → **hk** (the
bbox is coarse; HK providers still decline where their data has no coverage); Tokyo → null.

---

### K1 — LandsD buildings: the tower fix (pre-trip priority)

**Goal:** in HK, both the visible shadows and live routing use LandsD footprints with real
heights instead of OSM-derived MapTiler heights.

**Producer (`server/navigation-prep`, region `hk`):**
- `src/sources/buildings/hk-landsd.ts` (new) holds the HK building policy, written once and
  reused by K5. Add it beside the NYC normalizer and don't refactor NYC's.
- `npm run acquire -- --region hk --only buildings`: download the bulk GeoJSON (§A) to
  `raw/hk/buildings/`, with a receipt containing URL, served filename (carries the release
  date), bytes and SHA-256.
- **Normalize** (streaming parse) to `work/hk/buildings.ndjson`. Policy:

  | Case | Rule |
  |---|---|
  | `Tower`, `Podium` with base and top | `heightM = round1(TopHeight − BaseHeight)`, `heightSource: "source"`. Reject ≤ 0 or > 520 (tallest is ICC ≈ 484 m) → treat as missing |
  | Missing heights | `Storeys × 3.1` if present (`fallback`), else the per-type median (`fallback`), else `unknown` |
  | `Temporary Structure` | as Tower when heights exist; else 3.0 m `fallback` |
  | `Open-sided Structure` | **not** written to the building layer; written to `work/hk/opensided.ndjson` for K3 |
  | All features | keep `BuildingID`, `BuildingCSUID`, `BuildingBlockType`, `BaseHeight` (mPD), names (EN/TC) in the intermediate |
  | Ring repair / rejection | as NYC (`src/buildings.ts` conventions), counted |

- **Tiles:** `npm run tiles -- --region hk`, with `geojson-vt` + `vt-pbf`.
  - One MVT layer named **`building`**, so `prismsFromTileFeatures` and `buildingHeightM` work
    unchanged.
  - Properties `render_height` (= heightM), `render_min_height: 0`, `hk_id`, `block`.
  - Zooms 13–16 (MapLibre overzooms 16 → 18), extent 4096, buffer 64, no simplification at
    z16.
  - Output `normalized/hk-buildings/<gen>/{z}/{x}/{y}.pbf` plus `manifest.json` (tile list
    with bytes and SHA-256, bounds, zooms, attribution, counts by `heightSource`).
  - The generation id is content-addressed, like NYC: `hk-bld-<date>-<hash12>`.
  - Budgets: per tile ≤ 500 KB uncompressed; report total.
- **Publish:** pointer-last into the navigation bucket at
  `tiles/hk-buildings/<gen>/…` and `tiles/hk-buildings/current.json`
  (`{version: 1, dataset: "hk-buildings", generation, manifestPath, manifestSha256, minzoom,
  maxzoom, bounds}`).

**Worker (`cloudflare/shadow-data-worker`):**
- Allow `tiles/hk-buildings/current.json`, `…/<gen>/manifest.json` and
  `…/<gen>/{z}/{x}/{y}.pbf` (strict regex: z 13–16, x and y integers).
- `Content-Type: application/x-protobuf`. Immutable cache for generation keys, short cache
  for the pointer, `ALLOWED_ORIGIN` CORS.
- Store `.pbf` uncompressed, or set `Content-Encoding: gzip` correctly. Never serve gzip
  bytes without the header: MapLibre will fail to parse them.
- Worker tests mirror `gating.test.ts`.

**Client:**
- New `app/lib/city/buildingSource.ts`:
  - `buildingSourceFor(city) → { sourceId: "maptiler_planet" | "hk_buildings"; sourceLayer:
    "building" }`
  - `loadHkBuildingsPointer()` reads `${VITE_NAVIGATION_BASE}/tiles/hk-buildings/current.json`
    and verifies the manifest hash like the other loaders.
- `MapView.tsx` (contested; main session only):
  - When `cityAt(center) === "hk"` and the pointer loads, add a vector source `hk_buildings`
    (`tiles: [<base>/tiles/hk-buildings/<gen>/{z}/{x}/{y}.pbf]`, `minzoom 13`, `maxzoom 16`,
    attribution).
  - **Add at least one layer that uses it.** MapLibre fetches tiles only for sources a layer
    references. Use an invisible `fill` (`fill-opacity: 0`, minzoom 13) below the shadow layer.
  - In 3D mode, add a `fill-extrusion` from `hk_buildings` and filter MapTiler's building
    extrusion out inside HK bounds, so the 3D view and the shadows agree.
- `LocalShadowAdapter.ts`: replace the four `'maptiler_planet'` / `'building'` literals with
  a settable `buildingSource` (default MapTiler). `MapView` sets it from `buildingSourceFor`.
  - The `sourcedata` listener watches the active source id.
  - In HK, before `hk_buildings` has loaded tiles, fall back to MapTiler; never render
    nothing.
- `providers.ts` `createTilePrismProvider` and `building-snap.ts`: read the source id from
  the same descriptor (a getter passed in, defaulting to MapTiler).

**Tests:**
- Normalizer on the §A fixtures:
  - GPO → 26.2 `source`
  - Kam Yuen B → 19.8
  - Tregunter 3 → 181.8
  - 2IFC podium → 40.6
  - an Open-sided Structure is absent from the building output and present in `opensided`
  - a Tower with no heights and `Storeys` 10 → 31.0 `fallback`
  - a top ≤ base → fallback path, counted
- Tile round-trip: encode two fixture buildings, decode with `@mapbox/vector-tile` + `pbf`
  (devDependencies), and `buildingHeightM(props)` returns the policy heights.
- Worker: allowed and denied keys, content type, CORS.
- Adapter: with a mocked map, the HK descriptor makes `querySourceFeatures` receive
  `"hk_buildings"`; the default still receives `"maptiler_planet"`.
- `npm run e2e`: smoke unchanged (non-HK path).

**Minimum:**
- In `npm run dev` at Central / Mid-Levels, zoom 16, IFC and the Mid-Levels towers cast long
  shadows. Compare screenshots before and after in the PR.
- A route's dev log shows tile prisms coming from `hk_buildings`.
- Counts by `heightSource` are in the manifest and the PR.

**Optimal:**
- `scripts/verify/shadow_truth.py` on one Central frame reports mismatch no worse than the
  NYC baseline in `docs/notes/browser-verification.md`.
- `QUERY_PAD_M` becomes region-aware: HK `maxCasterReachM` from the manifest (towers up to
  ~480 m). Expose it as a per-city constant; don't change the NYC value.

**Stated limitation (PR + notices):** heights are the building's own `Top − Base`. On slopes,
shadows cast onto ground higher or lower than a building's base are not corrected until K5.
At Mid-Levels the error is tens of metres (Tregunter 3's base is ~60 m above streets at
~130 mPD).

---

### K2 — Covered walkways through the shed pipeline

**Goal:** routes in HK count LandsD-covered walkways as shaded (and rain-sheltered), the way
NYC counts sidewalk sheds.

**Data product (navigation-prep, region `hk`):**
- `acquire --only pedestrian`: the bulk 3DPN GeoJSON (§B), plus `AccessTime` and
  `AccessTimeDetails`.
- `covered` command: keep `WeatherProof == "Covered" && Location == "Outdoor"` (54,341
  segments, 665 km).
  - Drop z. Simplify to 0.5 m tolerance, coordinates at 6 dp.
  - Shard into z14 cells: `navigation/hk/covered/<gen>/<cell>.json`, each
    `{lines: [[lon, lat][]], ids: number[]}`.
  - Manifest with SHA-256 per cell, then `covered/current.json`, pointer-last.
  - Expected total a few MB. Measure and report.
- Indoor covered segments are **not** used here (the OSM street graph doesn't walk indoors).
  They are K6's.

**Client:**
- Refactor `sheds.ts` so the slab geometry is a reusable function. Proposed name
  `slabsAlongEdge(edge, side, t0, t1)`, or whatever reads best.
  `shedPrismsFromPermits` keeps **byte-identical output** (a test pins it).
- New `createHkCoveredProvider()` in `providers.ts` (or a new
  `app/lib/shadowField/covered.ts`), implementing `ShedProvider` plus `bindEdges` and
  `drawnRings`:
  - `load(bbox)` fetches the covered cells intersecting the bbox, HK only.
  - `prismsFor(bbox)`: for each bound edge, find covered lines that run **parallel** (angle
    ≤ 25°) within **2–10 m laterally** of one side, project their overlap onto the edge
    (`t0..t1`), and emit slabs on that side's 2–6 m band (same base and height as sheds).
    Crossings and perpendicular segments produce nothing.
  - Declines (null) outside HK or before load. A loaded cell with no covered lines → a valid
    empty set.
- `useRouting.ts`:
  - The shed list becomes `[shedsRef.current, hkCoveredRef.current]`.
  - `bindEdges` both.
  - `setShedRings` unions both providers' `drawnRings()`.
  - The drawn layer (`shedLayer.ts`) needs no change. If its legend says "sidewalk shed",
    make it "covered walkway" when the ring came from the HK provider. That is copy only,
    and goes through `interface-reviewer`.
- **Rain:** check that rain shelter consumes the shed list (`rain/opacity.ts` and
  `ShadowField`'s rain path reference sheds). If it does, covered walkways shelter rain for
  free. If not, file an issue; don't widen scope.

**Tests:**
- Synthetic edge with a covered line parallel at 4 m on its left: the left 4 m sample is
  shadowed at every sun altitude; the right sample is untouched.
- A perpendicular covered line → no slab.
- A covered line 15 m away → no slab.
- NYC shed output byte-identical (pinned fixture).
- The provider declines outside HK.
- `drawnRings` union has no duplicates.

**Minimum:** a June 12:00 route along Des Voeux Road Central / Queen's Road Central (sections
the 3DPN marks covered) shows a higher shaded share with the provider on than off. Report
both numbers.

**Optimal:**
- The **spot check**: open 20 random "Covered" outdoor segments in Sham Shui Po and Mong Kok
  in any street imagery and record which are structural covered walkways vs shop canopies or
  verandahs. One table in `docs/notes/hk-covered-walkways.md`. This settles the parity doc's
  open question.
- Report covered share by district against §B's table.

---

### K3 — Other raised casters: open-sided structures, footbridges, elevated roads

**Goal:** permanent overhead structures that aren't buildings shade the ground beneath them.
- **Open-sided Structures** (44,667 LandsD polygons, from K1's `opensided.ndjson`): bus
  shelters, pavilions, canopies.
  - Minimum treatment: shed-style thin slabs over their footprint (base 0.05, height 0.1, the
    same trick), so the ground under the roof is always shaded.
  - Delivered as z14 cells like K2, through a third `ShedProvider`.
- **Footbridges** (3DPN `FeatureType == "Footbridge"`, 134 km; deck z in mPD) and **elevated
  roads** (OSM ways with `bridge=yes` and `layer ≥ 1`, highway motorway/trunk/primary/
  secondary).
  - These are real raised casters whose shadow is offset by height. Use `PrismFootprint.baseM`
    (deck underside) and `heightM` (deck top): footbridge width 3–4 m, flyover width from
    `lanes × 3.5` (default 2 lanes).
  - Heights above ground: the deck z minus local ground, with ground from the K4 DTM if
    landed, else a 5.5 m clearance default (labelled).
  - **First verify** which ShadowField path supports `baseM > 0`. The shadow-index mesh path
    says ground-standing only (`geometry.ts` ~L368); sheds already use `baseM` 0.05. If raised
    prisms don't work end to end, ship footbridges and flyovers as slabs over their footprint
    in this PR (understates offset shadows, stated) and file an issue for true raised casters.

**Tests:** open-sided footprint → its centroid is shadowed at all altitudes; a footbridge
slab covers the sidewalk sample beneath; providers decline outside HK.

**Minimum:** open-sided structures. **Optimal:** footbridges and elevated roads with real
offset shadows.

---

### K4 — Terrain horizon (hills shading streets)

**K4a, data product (navigation-prep `tools/`, Python + NumPy):**
- Input: the browser-downloaded LandsD 5 m DTM GeoTIFF(s) (§C), receipted.
- Resample to **30 m** (block mean), HK land mask from the DTM's own nodata. The sea is 0 m;
  rays may cross it.
- For each 30 m cell and each of **72 azimuths** (5° steps), march outward to **6 km**
  (growing step: 30 m to 1 km, then ×1.5). Record
  `max(atan((z_j − z_i − 1.6) / d − d / (2 · 6.371e6 / 0.87)))`.
  - The 1.6 m is eye height. The last term is curvature with refraction.
  - **Ignore anything within 60 m of the cell**, so nearby buildings and flyovers baked into
    the DTM don't double-count; buildings handle that range.
- Quantize to uint8 at 0.25° (0–63.75°). Tile into z14 cells: `horizon/<cell>.bin` with a
  small header (origin, cell size, cols, rows, azimuths), plus a manifest with SHA-256.
- Deterministic: same input, same bytes, enforced by a test. Expected size ~100–200 KB per
  urban cell; report the total.
- Publish under `navigation/hk/horizon/<gen>/…`, pointer-last.

**K4a tests:**
- A synthetic Gaussian hill (peak 500 m) 1 km east of a cell → horizon at az 90° ≈ 26.6°
  (atan 0.5), ±0.5°.
- A flat DTM → 0 everywhere.
- Azimuth wrap (355° → 0°).
- The 60 m exclusion: a 30 m-tall spike 30 m away is ignored.
- **Real-data sanity (in the PR):** at Statue Square, the horizon toward 245–250° is **≥ 17°**
  (Peak summit 19.3° at 249.3°, §C). A Kowloon waterfront point toward the north is low.

**K4b, live provider:**
- Add `TerrainProvider { horizonDeg(lng, lat, azimuthDeg): number | null; load(bbox,
  signal) }`.
- Wire it into `createGeometryShadowField` as an optional list. When the sun's altitude ≤ the
  horizon at that sample and sun azimuth, the sample is fully shadowed (shadow 1), with
  confidence unchanged.
- `null` (outside data) changes nothing. NYC gets no provider and so no change. This edits
  `ShadowField.ts` (Track A's file): coordinate in an issue first.

**K4b tests:**
- With a stub horizon of 20° everywhere: a 15° sun → shadowed; a 25° sun → unchanged.
- No provider → byte-identical sweep output.

**K4b minimum:** routing in Central on 2026-12-21 between 15:30 and 16:30 reports
terrain-shadowed edges that are sunny without the provider.

**K4c, map paint (optional):** draw terrain shadow in the live renderer from the same horizon
tiles (texture lookup by azimuth bucket in the shadow shader).
- **This engages invariant #5.** The terrain-shadow colour must pass
  `isBlueDominantShadowPixel` after compositing on both day and night basemaps; rerun the
  canvas predicate tests.
- If it isn't done, the UI must not imply the map shows hill shadows: routing knows, the map
  doesn't. Say so in the shadow-provenance copy.

---

### K5 — HK navigation-prep region (full parity: shade table, Sun Budget, spots, profiles)

**Goal:** `navigation/hk/<gen>/` with streets, buildings, the shade table, signatures and
profiles, passing `verify` and `audit:shade`, and served like NYC.

**Inputs (receipted):**
- Geofabrik `hong-kong-<date>.osm.pbf` (pin a dated copy; 38 MB), filtered with the **same
  highway query** the NYC build uses.
- K1 buildings.
- CHMv2 canopy COGs for the HK footprint: extend the canopy acquisition index
  (`scripts/canopy-acq-index.mjs`, `server/shadow-prep` canopy receipts) with an HK selection.
- OSM tree snapshot.
- K4a horizon.

**Changes:**
- **Region parameter everywhere the NYC id is baked in:**
  - generation `hk-<date>-<hash12>`
  - prefix `navigation/hk/`
  - worker allow-list adds `navigation/hk/**` (the same key shapes as `navigation/nyc/**`)
  - `remoteNavigation.ts` path `navigation/<city>/` via the registry
- **Shade-slot zone:**
  - The manifest declares `zone` (optional field; absent = `America/New_York`, so the
    deployed NYC manifest still parses).
  - `SHADE_ZONE` callers (`useRouting.ts` L729/L1141, `shadeWindows.ts`, `reachGraph.ts`,
    `shadeTable.ts`) take the zone from the loaded manifest.
  - The slot model stays pure: the zone is an input.
  - The 05:00–20:45 window covers HK (earliest sunrise ~05:39, latest sunset ~19:11), so no
    slot-count change.
- **Terrain-relative building heights in the shade build only:** for each building, height
  for shading = `TopHeight − ground(mPD)` sampled from the DTM at the receiving sample point.
  This is the hillside fix. If changing the caster model is too invasive, the minimum is
  horizon + `Top − Base` (K1 policy); state which shipped.
- The **horizon** is applied in `src/shade.ts` per sample (a K4b-equivalent check).
- **Covered (K2) and open-sided (K3)** slabs are included in the table build, so the table
  agrees with the live field.
- **Signatures:**
  - Fit `models/signatures-hk-v1.json` with `tools/fit_signatures.py` on HK slots. It is a
    new frozen model; never refit NYC's.
  - The HK daylight-slot union is smaller than NYC's 581; the tool must take the union from
    the data.
  - `tools/check_signature_types.py` gets an HK reference area (Central) instead of Midtown.
- **Profiles:** `npm run profiles`, unchanged code, HK region.
- **Gate:** `npm run audit:shade` against the HK generation must pass before any
  `publish --execute`. Pick ~200 audit cells across Central, Mid-Levels (slope), TST, Mong Kok,
  Sha Tin and Tuen Mun.

**Tests:**
- Manifest `zone` parse (present/absent).
- Slot lookup in `Asia/Hong_Kong`: 2026-06-21 12:00 HKT → month 5 slot 28.
- Worker allow-list for `navigation/hk/**`.
- Every existing NYC navigation test unchanged.

**Minimum:**
- An HK generation built, `verify` green, `audit:shade` green.
- In dev with `VITE_NAVIGATION_BASE` pointing at it, a Central route reads the table (`used`
  in metrics).

**Optimal:**
- Sun Budget and shade spots work in Central.
- `routeReplay` on two HK routes "looks like a city" in the evidence.

---

### K6 — Pedestrian-network graph: footbridges, malls, air-con routing

**Goal:** in HK, walking routes run on the 3DPN, not only OSM: footbridges, subways,
escalators, lifts, indoor links with opening hours, and covered/indoor as edge attributes.

**Implement:**
- **Producer:** an HK streets source `src/sources/streets/hk-3dpn.ts` emitting the existing
  street shard contract.
  - **Additive optional** edge fields: `covered?: true`, `indoor?: true`, `paid?: true`,
    `kind?: "footbridge"|"subway"|"escalator"|"travelator"|"lift"|"stairs"|"ramp"|"crossing"`,
    `oneway?: 1 | -1` (from `Direction`), `accessTime?: number` (id), `gradient?: number`.
  - A new `accessTimes` table per manifest: `{id: {days: string, from: "HHMM", to:
    "HHMM"}[]}`.
  - Nodes are snapped by endpoint coincidence ≤ 0.5 m **and z ≤ 1.5 m**: a footbridge above
    a street does **not** connect to it.
  - Conflate OSM ways missing from the 3DPN only where none lies within 8 m (measure the
    delta and report it).
- **Client graph adapter:**
  - `oneway` respected.
  - Edges whose `accessTime` excludes the departure time are closed.
  - `covered`/`indoor` read as shade 255 directly (no slabs needed on this graph).
  - `paid` edges usable only as parts of a transit leg (never as a free walking shortcut
    through fare gates).
  - Escalators and travelators get speed ×1.5. Lifts get a fixed 45 s wait + 10 s per
    level, stated.
- **Central–Mid-Levels Escalator:** the 3DPN `Direction` gives one fixed direction. Encode the
  reversal (downhill ~06:00–10:00, uphill ~10:00–24:00; sources disagree on 10:00 vs 10:20,
  so use 10:20 and state it) as a hand-curated time-dependent override keyed by the escalator
  segments' `PedestrianRouteID`s. List them in the producer, with a test.
- **UI:** an "air-con route" preference (prefer indoor/covered edges), on top of the existing
  shade-preference model. Goes through `interface-reviewer`.

**Tests:**
- z-aware snapping (a footbridge over a road stays disconnected from it).
- `oneway` respected.
- An `accessTime` closure blocks a mall link at 23:30 but allows it at 12:00.
- A paid-area edge is never used in a walk-only route.
- Escalator direction flips at the stated times.
- NYC graph unchanged.

**Minimum:** footbridge networks are routable (Central elevated walkway: IFC ↔ Exchange
Square ↔ Admiralty), and indoor links respect opening hours. **Optimal:** air-con mode
measurably raises the indoor/covered share on Central and TST test routes; report before and
after.

---

### K7 — Small HK items (each its own small PR, any order)

1. **HKO warnings banner:**
   `GET https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=warnsum&lang=en`
   (CORS `*`).
   - **Measured: returns `{}` when nothing is in force.** When active, keys are warning
     types, each with a `code`: very hot weather `WHOT`; rainstorm `WRAIN` → `WRAINA`/`R`/`B`;
     tropical cyclone `WTCSGNL` → `TC1`/`TC3`/`TC8NE`/`SE`/`SW`/`NW`/`TC9`/`TC10`. Confirm the
     key list against the HKO Open Data API documentation (v1.12 English PDF) on first use;
     the parser must ignore unknown keys.
   - Banner: Black rain or T8+ → "Stay indoors: HKO <warning> in force". Others are
     informational.
   - Cache 5 min, HK only.
   - Tests: `{}` → no banner; a fixture with `WRAIN: {code: "WRAINB"}` → stay-indoors banner.
2. **Address search via ALS:**
   `GET https://www.als.gov.hk/lookup?q=<text>&n=5` with `Accept: application/json`
   (CORS `*`).
   - Shape: `SuggestedAddress[].Address.PremisesAddress.{EngPremisesAddress,
     ChiPremisesAddress, GeospatialInformation{Latitude, Longitude, Northing, Easting}}` plus
     `ValidationInformation.Score`. Example: "Times Square" → Tower One, 1 Matheson Street,
     Wan Chai, 22.27821, 114.18257.
   - HK only, **submit-only (no autocomplete)**, the same discipline as invariant #6.
   - Merge with Nominatim results and label the source.
   - Add the host to `.claude/rules/external-apis.md`.
3. **Sun-overhead wording:** audit the assistant prompts and guidance copy
   (`app/lib/agent/**`, `app/lib/guidance/**`) for "north side"/"south side is shady"
   phrasing. Make it sun-position-derived. Test: a June-noon HK guidance string never names a
   fixed shady side.
4. **Slope cost (roadmap E7, HK first):**
   - On K6 edges, use `gradient`. Without K6, sample the K4a DTM at edge endpoints.
   - Walking time via Tobler (`6·e^(−3.5·|g+0.05|)` km/h), stated.
   - Uphill heat load is a later item.
   - Tests on known gradients: flat 5.04 km/h; +10% → 3.55 km/h; −5% → 6.0 km/h (Tobler's peak).
5. **Bilingual names:** show `name:zh-Hant` alongside English for HK places and stations where
   present (OSM, LandsD names, MTR CSV `Chinese Name`). Copy goes through `interface-reviewer`.

---

## Verification standard (every checkpoint)

- `/gates` green, with output pasted. Producer checkpoints: `npm --prefix
  server/navigation-prep test` green, plus a dry-run build/verify on real cached data,
  reporting the stats each checkpoint lists.
- Renderer or map changes: `npm run dev` looked at in Central and Mid-Levels (zoom 15–17),
  with before/after screenshots in the PR, and `interface-reviewer` for anything visible.
  `npm test` never executes the renderer. If you couldn't look, say so.
- Every client checkpoint: e2e smoke green, and NYC/elsewhere unchanged, with evidence.
- `verifier` gets the checkpoint's Minimum/Optimal lists and the diff before the PR opens.
- New user-facing numbers (covered share, terrain shadow, slope time) go through
  `grounding-auditor`.
