# Hong Kong parity: what Umbra needs to do in HK what it does in NYC

*Research, 2026-12-04, against `main` at `42a4e0d`. Every number below marked **measured**
was pulled from the live source during this session (download, FeatureServer statistics
query, or Overpass count); everything else is cited. Nothing here has been built.*

## TL;DR

**It is very possible, and in two places Hong Kong is a better city for Umbra than New York.**
The government publishes, free for commercial use with attribution, three things NYC never gave
us:

1. **A territory-wide 3D pedestrian network with a `WeatherProof` = Covered/NonCovered flag on
   every segment.** It also carries `Location` (Outdoor/Indoor/inside the MTR fare gates),
   footbridge, subway, escalator and lift types, `Gradient`, one-way `Direction`, and opening
   hours. **Measured:** 465,892 segments, 9,526 km. 971 km of that is covered (665 km
   outdoor covered walkway plus 306 km indoor). In Central/Admiralty 22% of walkable length is
   covered; in Sha Tin town centre 24%. This is the "NYC sidewalk sheds" layer, except it is
   permanent and surveyed, and it is about 100× more useful.
2. **Every building with absolute base and top heights in metres above Principal Datum (mPD).**
   **Measured:** 342,063 footprints, 213,373 of 213,382 towers with heights. Base and top are
   absolute elevations, so building height and terrain are already in the same datum. That
   solves the hillside problem NYC never had.
3. **A territory-wide helicopter LiDAR survey (Dec 2019–Feb 2020)** plus a 5 m DTM, both in
   HK1980 / mPD.

The hard part is the **MTR**. The government GTFS has 2,465 routes (bus, minibus, tram, Peak
Tram, ferry), but **no MTR heavy rail and no Light Rail**. Its timing is also thin: only the
first and last stop of each trip has a time (**measured**: 164,790 of 1,381,251
`stop_times`, exactly two per trip). There is no `shapes.txt` and no `transfers.txt`. Parity
therefore needs new transit-prep logic, not a re-run of the MTA pipeline.

**What happens if you land in HK today with no changes:** the app works on the generic path
(MapTiler tiles + Overpass), and the gaps are these:

| Area | Today in HK |
|---|---|
| MTR | Found: OSM tags all 10 lines as `route=subway`. Routed at a fixed 30 km/h with no headways. |
| Buses / minibuses | None. |
| Covered walkways | Not modelled. |
| Terrain shadows | Not modelled. |
| Building heights | Wrong for about half the city. Untagged OSM buildings default to **3.1 m** (`DEFAULT_BUILDING_HEIGHT_M`), so an untagged 40-storey tower casts a one-storey shadow. |

The NYC data-only features are off: the shade table, Sun Budget's precomputed graph, shade
spots, annual profiles and sheds.

---

## 1. What "the same as New York" means on current `main`

NYC is not one feature. It is four published datasets plus one live API, and every one of them
is pinned to NYC in code:

| NYC capability | Producer | Client consumer | Where it's pinned to NYC |
|---|---|---|---|
| Subway + bus timetable graph (headways, run times, entrances, structure, walked transfers) | `server/transit-prep` (7 MTA GTFS feeds) | `app/lib/transit/remoteTransit.ts` → `trainGraphAdapter.ts` | path `transit/nyc/current.json`; dataset `"nyc-transit"`; validation pins MTA facts (7 feeds, borough coords, `transfer_type` 2) |
| Static walking graph + building prisms + **precomputed shade table** (768 slots/side), signatures, profiles, shade spots | `server/navigation-prep` (Geofabrik NY PBF + NYC Building Footprints) | `app/lib/navigationData/*` | path `navigation/nyc/`; generation regex `nyc-…`; `SHADE_ZONE = "America/New_York"` in `shadeSlots.ts`; signature PCA model `models/signatures-v1.json` fitted on NYC slots |
| Shadow v2 browser tiles (terrain + buildings + canopy `.smb` bundles) | `server/shadow-prep` (FABDEM, Overture, CHMv2, EGM2008→EGM96, UTM 18N) | `app/lib/shadowField/remoteCatalog.ts`, `v2/` | dataset `"nyc-shadow"`; generation regex; `regions/new-york-city-v1.json` |
| Sidewalk sheds (DOB NOW permits, live Socrata) | none (browser fetch) | `app/services/sidewalkSheds.ts`, `createShedProvider` | `NYC_BOUNDS` gate, `America/New_York` "today" |
| Delivery | `cloudflare/shadow-data-worker` | — | worker name, bucket names, every key regex hard-codes `nyc` |

The design is already right for a second city. `trainGraphSource.ts` accepts a published graph
only once it is known to serve the bbox, and falls back to Overpass otherwise. Every provider
returns `null` ("can't speak for this area"), never an empty set. So HK slots in as *another
published region*, not a fork. The one real smell is that "the" dataset is an implicit
singleton: three loaders each hard-code `/nyc/` and one env var.

---

## 2. Transit: MTR, buses, minibus, tram, ferry

### 2.1 Sources (all keyless)

| Source | What it gives | Measured / notes |
|---|---|---|
| **TD GTFS** `static.data.gov.hk/td/pt-headway-en/gtfs.zip` (biweekly) | KMB 795, GMB 779, Citybus 480, KMB+CTB joint 126, Long Win 90, NLB 61, ferries 58, MTR feeder bus 32, cross-boundary coach 16, Discovery Bay 9, Ma Wan 9, tram 6, Peak Tram 1 | 13.8 MB zip. 9,465 stops, 82,395 trips. **76,404 trips (93%) use `frequencies.txt`**. `calendar_dates` already carries HK public holidays (incl. Lunar New Year 2026-02-17) through 2027-12-27. No `feed_info`, `shapes`, or `transfers`. `stop_name` packs operators: `"[CTB] … \|[KMB+CTB] …<BR>… \|[KMB] …"`. |
| **MTR open data** `opendata.mtr.com.hk/data/*.csv` | `mtr_lines_and_stations.csv` (line, direction, station code/ID, zh/en name, sequence), `light_rail_routes_and_stops.csv`, MTR bus routes/stops, fares | **No coordinates, no timetable, no headways.** 100 station IDs across 10 lines; Light Rail 68 stops, 11 routes. |
| **MTR Next Train API** `rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=&sta=` | Next 4 trains per platform per direction, with times | **Measured: live, `Access-Control-Allow-Origin: *`.** Light Rail has its own realtime feed. |
| **KMB / Citybus / GMB ETA APIs** (`data.etabus.gov.hk`, `rt.data.gov.hk/v2/transport/citybus`, `data.etagmb.gov.hk`) | Live ETAs per stop | KMB **measured** CORS `*`. |
| **TD route geometry** ("Routes and fares of public transport", GeoJSON/CSDI "Bus Route") | Bus route polylines + stop coordinates | This is what replaces the missing `shapes.txt`. The join key to GTFS `route_id` still needs verifying. |
| **OSM** | MTR + LRT + tram + Peak Tram + ferry route relations; station entrances | **Measured:** all 10 MTR lines are `route=subway` relations (incl. East Rail, Tuen Ma, Airport Express, Tung Chung). LRT `route=light_rail`; trams `route=tram`. **661 `railway=subway_entrance`, 632 with an exit `ref` (A1, B2, …), 651 inside a `public_transport=stop_area`**, so the stop-area entrance join `transit-prep/src/entrances.ts` uses for NYC works unchanged. |
| `hkbus/hk-bus-crawling`, `hk-bus-time-between-stops` | Community aggregations incl. MTR | **GPL-2.0 / GPL-3.0**, and the time-between-stops repo was last pushed 2024-12-18. Reference only; don't ingest. |

### 2.2 Why the NYC pipeline can't just be pointed at HK

`transit-prep` computes each edge's `medianSec` from consecutive `stop_times` and headways from
trip departures. HK breaks four of its assumptions:

1. **Run times.** HK publishes only end-to-end trip time (first and last timepoint; median trip
   25 min). Per-edge time has to be *allocated*, by along-route distance on the TD route
   polyline, optionally weighted by road class. That is an estimate, and the transit card
   must say so. The repo's honesty rules (`transitProvenance.ts`, the manifest `notes`) were
   built for exactly this.
2. **Headways.** These are easier than NYC: `frequencies.txt` *is* the headway table. The
   "modal representative date" logic still applies, because `calendar.txt` has 287+ service
   patterns split by weekday, and `calendar_dates` toggles them.
3. **MTR has no official GTFS.** *(Superseded in detail by
   `hong-kong-transit-timetables-2026-12-04.md`: MTR's Trip Planner gives per-station run
   times, its frequency table gives headways for all day types, and a community GTFS with MTR
   already exists.)* It has to be synthesised:
   - Topology from the MTR station CSV, joined to OSM stop areas for coordinates and doors.
   - Run times: (a) estimated from OSM track length at line-specific speeds, or better
     (b) from an **MTR observatory**. That is a Cloudflare Cron Worker polling Next Train for
     every station every minute for 1–2 weeks, writing snapshots to R2. Successive-station
     arrival differences give run times, and departure spacing gives real headways by hour
     and day type.
   - Headways otherwise come from MTR's published frequencies, curated by hand.

   Option (b) is the interesting one: it is a measured timetable the agency never published.
   Check MTR's open-data terms on polling rate before running it.
4. **Modes.** `TrainMode` is `subway | light_rail | monorail | bus`. HK needs **`tram`**
   (Hong Kong Tramways are mostly not air-conditioned, with open upper-deck windows; exposure
   is clearly not the subway's 0.0), **`ferry`** (Star Ferry decks) and **`funicular`**
   (Peak Tram). The Overpass fallback regex `^(subway|light_rail|monorail|metro)$` drops tram
   (it does map `tram→light_rail` if one arrives), funicular and ferry.

Things that *do* carry over unchanged: `structure.ts` (underground/elevated shares from OSM
route relations; HK has real viaduct and at-grade sections: East Rail, Tuen Ma in the NT,
Kwun Tong line east of Kowloon Bay, Tsuen Wan line north of Kwai Fong, Tung Chung/Airport
Express), `entrances.ts`, `walkability.ts` (bus stop ↔ station door, now walked over the 3D
pedestrian network), shard budgets, pointer/manifest/immutable-generation publishing.

### 2.3 HK-specific transit wins

- **The exit letter is the product.** People in HK say "meet at Exit C2". Stations are huge
  (Central–Hong Kong, Admiralty, Tsim Sha Tsui–East TST), and exits can be 300 m apart
  underground. The pedestrian network models the inside of stations (`Location = Paid`,
  `M_Escalator`, `M_Staircase`, …), and LandsD extended its 3D indoor map to all MTR stations
  in Oct 2025. Umbra can therefore answer **"take Exit D1, not A: that one comes up on the
  shady side"**. NYC can't.
- **Live waits instead of scheduled ones.** Next Train and the bus ETA APIs are CORS-open, so
  a wait can be priced from the live ETA. NYC scoped GTFS-RT out. In HK it's one fetch.
- **Sheltered stops.** `transitWaitExposure.ts` assumes an unsheltered wait. Many HK stops
  have shelters (OSM `shelter=yes`), and many minibus stops are under podiums or covered
  walkways (the pedestrian network marks those as covered).
- **Bus-Bus Interchange discounts.** Transfers have a fare incentive, so riders do change
  buses. NYC buses ship with no transfers (`trainGraphSource.ts` comment); HK should
  generate bus↔bus walked transfers at shared or nearby stops.

---

## 3. Shadows: what HK needs to be shadow-ready

### 3.1 Buildings: LandsD `Building` (CSDI `landsd_rcd_1637211194312_35158`)

- **Measured:** 342,063 polygons, all `Status = Active`. `BuildingBlockType`: Tower 213,382,
  Temporary Structure 74,961, **Open-sided Structure 44,667**, Podium 9,053. `TopHeight` +
  `BaseHeight` present on 235,847, including 213,373 of 213,382 towers. Fields: `BuildingID`,
  `BuildingCSUID`, `BuildingNameEN/TC`, `Storeys`, `StoreysInBasement`. Updated monthly. ArcGIS
  FeatureServer, max 3,000 records per page. Paged acquisition works the same way as the NYC
  `BUILDING_view` OBJECTID pager in `navigation-prep/src/acquire.ts`.
- **Heights are absolute (mPD), not above ground.** Extruded height is `TopHeight −
  BaseHeight`. On a slope the base is the low side, so a tower uphill of a street has a roof
  far above *that street's* ground.
  - Today's prism model (`geometry.ts`) is flat-earth: caster height is above *the walker's*
    ground.
  - HK fix: effective caster height = `TopHeight(mPD) − ground(mPD at the sample)`, ground
    taken from the DTM. Both are in HKPD, so no geoid conversion is needed. That is the
    whole reason NYC needed the EGM2008→EGM96 machinery.
- **Podium + tower** come as separate polygons. That is fine for prisms, and better than OSM,
  which usually has one outline.
- **Open-sided Structures** (canopies, shelters, covered areas; mostly no heights) are raised
  roofs, not ground-to-roof casters. `PrismFootprint.baseM` already exists for sheds, so they
  are a second shed-like provider (≈3 m base, ≈4 m top) until measured.
- **OSM in HK is weak on height** (**measured**, bbox reaching into northern Shenzhen, so an
  upper bound): ~138k buildings, ~3k with `height`, ~65k with `building:levels`. Combined with
  the 3.1 m default, this is why the generic path is wrong in HK and the LandsD source is
  non-negotiable for parity.
- **Tall towers break `QUERY_PAD_M = 400`.** ICC is 484 m, and 2IFC is about 412 m. At 20°
  sun a 300 m tower throws an 824 m shadow. The pad should become per-region, derived from
  the producer's `maxCasterReachM`, which `navigation-prep` already computes.
- Richer alternative: **3D-BIT00** and the 3D Visualisation Map (LoD1 for everything, LoD2/3
  textured landmarks, complete territory since Mar 2025, Cesium 3D Tiles API). Not needed for
  routing, but nice for the 3D view.

### 3.2 Terrain: the first-order HK effect NYC lacked

The Peak (552 m) and Mount Cameron/Nicholson put Central, Wan Chai and the Mid-Levels into
terrain shadow in winter afternoons, well before sunset. Lion Rock and Kowloon Peak do the same
to parts of Kowloon, and every village valley is affected.

**Current state:** routing `ShadowField` and the precomputed shade table have **no terrain**
(the `QUERY_PAD_M` comment says so outright). Only the shadow-v2 debug bundles carry a terrain
plane.

- **Sources:**
  - LandsD 5 m DTM (open, ±5 m, includes some elevated roads).
  - CEDD 2019–20 helicopter LiDAR, all territory, EPSG:2326, via the CEDD GEO open-data
    portal (check its download terms).
  - FABDEM (CC BY-NC-SA) is not needed here and is worse on licence.
- **Cheap, high-value design:** bake a **per-segment terrain horizon** (e.g. 72 azimuths ×
  max elevation angle, computed offline from the DTM) into the shade table producer. A slot
  whose sun altitude is below that segment's horizon at that azimuth is shadowed. This lives
  entirely in `navigation-prep/src/shade.ts`, and **the client contract doesn't change**,
  because the table already carries 0–255 shade.
- The same DTM gives **grade**. The pedestrian network already ships `Gradient` per segment.
  That unblocks roadmap **E7 elevation** for HK (uphill walking time; heat load climbing to
  the Mid-Levels).

### 3.3 Sun geometry: HK is in the tropics

- **Computed** (NOAA declination series, 22.28° N): the noon sun is **north of the zenith from
  ~4 June to ~10 July**. For five weeks the *south* side of an east–west street gets noon
  sun. Nothing in the shadow code assumes a southern sun (checked: azimuths are used
  directly), but any copy, the assistant prompt, or guidance that says "the north side is
  shady" would be wrong in HK in June.
- Noon sun altitude is ~89° in June (vs 73° NYC) and 44° in December (vs 26°). Day length is
  10.6–13.4 h (vs 9.1–14.9 h). In summer **building shade nearly vanishes at midday**, and
  covered walkways, canopies and indoor links carry the whole shade budget for several hours.
  That is why §4 matters more than any building refinement.
- `canopy.ts` already skips the leaf-off season inside 23.5°, so HK (largely evergreen) is
  treated as always in leaf. That is correct.
- `shadeSlots.ts`: the 05:00–20:45 window covers HK (earliest sunrise ~05:39, latest sunset
  ~19:11), but `SHADE_ZONE` must come from the manifest (`Asia/Hong_Kong`, UTC+8, no DST).
  The HK daylight-slot union is smaller than NYC's 581. **The signature PCA model must be
  refitted** as a new model version: `signatures-v1` type ids are NYC-fitted, and the README
  forbids per-build refits.

### 3.4 Canopy

CHMv2 (Meta/WRI) is global, and the OSM-tree fallback exists, so the canopy pipeline carries
over. HK street trees are sparse in the dense core (Mong Kok, Sham Shui Po) and lush on the
slopes. One caveat: CHMv2 may read slope vegetation behind retaining walls as street canopy.
Worth a spot audit like `canopy-urban-confusion-2026-09-10.md`.

---

## 4. The HK equivalent of NYC sidewalk sheds (and better)

NYC sheds are a live, permit-derived guess at temporary roofs. HK has four layers of
*permanent* overhead cover, and the first is surveyed:

1. **Covered walkways, footbridges, indoor links: the LandsD 3D Pedestrian Network**
   (CSDI `landsd_rcd_1637222018065_52265`, quarterly; FeatureServer, GeoJSON/GML/FGDB file
   API).
   - **Measured** fields: `Location` {1 Outdoor, 2 Indoor, 3 Paid}; `FeatureType` {Footway,
     Footbridge, Subway, Service Lane, Traffic Island, Escalator, Travelator, Lift, Ramp,
     Staircase, Stairlift, MTR-internal `M_*` variants, Park walkway, Footpath, Village,
     Track, four crossing types}; **`WeatherProof` {1 Covered, 2 NonCovered, 3
     Unclassified}**; `WheelchairAccess`/`WheelchairBarrier`; `ObstaclesType`; `Gradient`;
     `Direction` (one-way forward/backward); `FloorID`, `BuildingID_1/2`, `TerminalID`;
     `AccessTimeID` → `AccessTime` + `AccessTimeDetails` (e.g. `DayCode=ED, 0700–2300`); 3D
     polylines (`hasZ`) in HK1980 Grid.
   - **Measured** cover share by area:

     | Area | Outdoor covered | Indoor | Total covered |
     |---|---|---|---|
     | Central/Admiralty | 13% | 9% | **22%** of 124.9 km |
     | Tsim Sha Tsui | 10% | 10% | **20%** |
     | Sha Tin centre | 9% | 15% | **24%** |
     | Mong Kok | 7% | 4% | **11%** (+10% unclassified) |
     | Causeway Bay | 4% | 3% | **7%** |

   - Unknown until the data is opened: whether "Covered" includes shopfront canopies and
     tong-lau verandahs or only structural covered walkways. An inspection against Street
     View in Sham Shui Po would settle it.
2. **Open-sided Structures** in the LandsD Building layer (44,667 polygons): bus shelters,
   pavilions, canopies.
3. **Arcades and verandahs.** Kee-lau shophouses with arcaded pavements (Mong Kok, Yau Ma
   Tei, Sham Shui Po, Wan Chai) and building overhangs. Partly in OSM (`covered=arcade`; HK
   has ~12k `highway` ways with a `covered` tag in a bbox that also reaches into Shenzhen,
   **measured** upper bound). The roadmap already names "awnings, arcades and scaffolding" as
   the residual case for imagery.
4. **Scaffolding.** HK's bamboo-and-netting scaffolds wrap whole façades, and the
   construction-site covered walkways they force are a real, shifting source of shade.
   **There is no open permit feed equivalent to DOB NOW**, so it can't be modelled honestly.
   The post–Wang Fuk Court (Tai Po, Nov 2025) inquiry recommends phasing bamboo out for
   metal; government says no blanket switch. Treat as out of scope and say so.

**How it lands in code:** covered and indoor are **edge attributes**, not prisms. A covered
edge is shade 255 and rain-sheltered at every slot (the table producer writes it). An indoor
edge is also "cool", which matters for the heat score. The existing `ShedProvider` /
`baseM` path stays for Open-sided Structures. The NYC shed provider stays gated to
`NYC_BOUNDS`, now behind a city profile.

---

## 5. HK-specific features worth building

Ordered by how much a walker in HK would feel them:

1. **Air-con route mode.** Prefer indoor and covered links (malls, the IFC–Exchange
   Square–Admiralty footbridges, the Mong Kok Route 8 footbridge, the TST/East TST subways).
   This is how Hongkongers actually walk. It needs `AccessTime` so a mall link closed at
   23:00 isn't routed at 23:30.
2. **Exit picker.** Choose the MTR exit by the shade of the final walk (§2.3).
3. **Vertical moves as edges.** Escalators, lifts and stairs from the pedestrian network,
   with hill-aware walking speed. Also the **Central–Mid-Levels Escalator**, which reverses:
   downhill ~06:00–10:00, uphill ~10:00(–10:20)–24:00, per TD/Discover HK. That is a
   time-dependent one-way edge, which the time-aware router (H1) can already express.
4. **Terrain-shadow hiking.** The pedestrian network includes country-park trails
   (`FeatureType` 23 and 24, ~690 km). Dragon's Back, the MacLehose and Wilson trails are
   *the* HK weekend activity, and "which side of the ridge is shaded at 3 pm" is a question
   only terrain shadows answer.
5. **HKO warnings in the UI.** `data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=warnsum`
   (**measured** CORS `*`): Very Hot Weather, typhoon signals (T1/T3/T8+), and
   Amber/Red/Black rainstorm. Black rain or T8 is when the answer is "stay indoors". HKO also
   publishes 15-min UV, the gridded 2-h rainfall nowcast (12-min updates), and the Hong Kong
   Heat Index. Open-Meteo (current rain/heat source) works globally and can stay as the
   fallback.
6. **Bilingual everything.** zh-Hant/en place names (all LandsD and MTR data is bilingual);
   Cantonese assistant replies (Gemini handles zh-HK). Street names exist in both scripts in
   the pedestrian network (`StreetNameEN/TC`).
7. **Address search via ALS** (OGCIO Address Lookup Service, `www.als.gov.hk/lookup`,
   **measured** CORS `*`, structured bilingual addresses). HK addresses are building and
   estate names first, which Nominatim handles poorly. Invariant #6 (no autocomplete; submit
   only) is a Nominatim/OSMF rule; keep the same discipline for ALS anyway.
8. **Culture notes for copy and the assistant:**
   - Sun umbrellas are normal, and shade-seeking isn't niche here.
   - Sunday crowding under Central's footbridges and covered plazas (domestic workers' day
     off) affects "shady spot to sit" answers.
   - Trams ("ding-ding") are hot.
   - Star Ferry's upper deck is shaded on one side.
   - Wet markets and dai pai dong are mostly under cover.

---

## 6. Repo architecture

### 6.1 Make "city" a first-class, data-declared concept

Add `app/lib/city/registry.ts`, a small typed table:

```ts
type CityId = "nyc" | "hk";
interface CityProfile {
  id: CityId;
  bounds: BBox;            // coarse gate, like NYC_BOUNDS today
  zone: string;            // "America/New_York" | "Asia/Hong_Kong"
  datasets: { transit?: string; navigation?: string; shadow?: string }; // key prefixes
  overlays: ("nycSheds" | "hkCovered" | "hkOpenSided")[];
  geocoder: "nominatim" | "als+nominatim";
  warnings?: "hko";
}
export function cityFor(bbox: BBox): CityProfile | null;
```

Then thread it through the places that hard-code NYC today:

| File | Change |
|---|---|
| `remoteTransit.ts` | `transit/${city}/current.json` instead of `transit/nyc/…` |
| `remoteNavigation.ts` | same for `navigation/${city}/` |
| `remoteCatalog.ts` | `dataset: "<city>-shadow"`, generation regex `^(nyc\|hk)-…` |
| `shadeSlots.ts` | zone read **from the manifest**. The slot model stays pure: the zone is an input, not a constant |
| `sidewalkSheds.ts` / `providers.ts` | gate by `CityProfile.overlays` rather than importing `NYC_BOUNDS` |
| `trainGraphSource.ts` | already bbox-checked. Pass `cityFor(bbox)` so it never even fetches the NYC pointer from Hong Kong |

One env var per dataset stays, holding the origin only (`VITE_*_BASE`). Paths become
city-relative. This keeps invariant-free, small, reviewable PRs, one per loader.

### 6.2 Producers: region configs + source adapters, not forks

```
server/navigation-prep/src/sources/
  streets/osm-pbf.ts          # NYC today
  streets/hk-3dpn.ts          # NEW: 3DPN → same node/edge shard contract + new edge attrs
  buildings/nyc-doitt.ts      # today's buildings.ts
  buildings/hk-landsd.ts      # NEW: TopHeight/BaseHeight mPD, BlockType policy
  terrain/hk-dtm.ts           # NEW: horizon profiles per segment
server/navigation-prep/regions/{nyc,hk}.json
server/transit-prep/src/cities/
  nyc/  (current validate/normalize: MTA pins move here)
  hk/   td-gtfs.ts (frequencies + distance-allocated run times + TD route geometry),
        mtr.ts (CSV topology + OSM + observatory/curated timing),
        ferry/tram/funicular modes
server/shadow-prep/regions/hong-kong-v1.json   # LandsD DTM/LiDAR (mPD, EPSG:2326), LandsD buildings,
                                               # CHMv2; no EGM conversion needed
```

Shared pieces stay shared: shard budgets, canonical JSON, receipts, the evidence directory,
`verify`, and pointer-last publishing. The current READMEs' MTA/NYC facts become
`cities/nyc/README.md`.

**Street graph choice for HK:** use the **3D Pedestrian Network as the base graph**, not
Geofabrik OSM. It is authoritative, has real footbridge and subway levels and the cover and
indoor attributes, and LandsD licenses it for commercial use. Keep OSM as a gap-filler
where it has ways the pedestrian network lacks (new estates; measure the delta). This needs a
**versioned shard-contract extension** (`navigationData/shardContract.ts`): optional edge
fields `covered`, `indoor`, `paid`, `featureType`, `zM`, `oneway`, `accessTimeId` plus an
`accessTimes` table. Older clients must ignore them, per the contract's existing
optional-field pattern.

### 6.3 Cloudflare

| Piece | Recommendation |
|---|---|
| Buckets | Keep the existing staging buckets and add **city prefixes**: `navigation/hk/…`, `transit/hk/…`. For shadow tiles add `_shadow/hk/…`. The current `_shadow/` root is NYC-unprefixed legacy; leave it and keep `LEGACY_GENERATIONS` for it. Splitting buckets per city buys nothing; R2 has no egress fees and IAM is per token. |
| Worker | Generalise the three key regexes from `nyc` to a `CITIES` var (`"nyc,hk"`). Rename the worker from `shademap-nyc-shadow-staging` to `umbra-data` *only* when convenient: the `workers.dev` hostname is baked into `R2_PUBLIC_BASE` and env vars. The allow-list stays strict (no listing, no normalized/raw paths). |
| Upload tokens | One R2 token per bucket, as today. HK publish uses the same `publish --execute` pointer-last flow. |
| New (optional) | **`mtr-observatory` Cron Worker**, every minute, polling about 100 stations × lines via Next Train and appending compact NDJSON to a private `observatory/` prefix. A transit-prep step turns it into run times and headways with a receipt. Free-tier friendly if batched. |
| Sizes | NYC navigation generation was 818 MB, transit ~10.2 MB. HK pedestrian network: 466k segments. Expect the same order of magnitude; the shade table dominates and scales with sidewalk segments × slots. The HK slot union is smaller. |

What you'd download (once, outside git, under `*_PREP_ROOT`):
- TD GTFS: 14 MB
- MTR CSVs: <0.1 MB
- TD route-geometry GeoJSON
- LandsD Building: 342k features via FeatureServer paging
- 3D Pedestrian Network: 466k segments plus access-time tables
- LandsD 5 m DTM and/or CEDD LiDAR tiles for the urban core (the large one: plan tens of GB
  for LiDAR, far less for the DTM)
- CHMv2 COGs for the HK footprint
- OSM: Geofabrik **does** publish an HK extract,
  `https://download.geofabrik.de/asia/china/hong-kong-latest.osm.pbf` (38.0 MB, updated
  2026-12-04). It is the same kind of input as the NYC `new-york-*.osm.pbf`.

### 6.4 Rules, hooks, tests

- New external providers (CSDI FeatureServer, ALS, HKO, MTR Next Train, bus ETAs) go into
  `.claude/rules/external-apis.md`. All are keyless and CORS-open, so **no new proxy** is
  needed and no key reaches the bundle.
- Invariant #6 is untouched. `providerPolicy.test.ts` still forbids Nominatim's host in
  `app/`.
- Licensing: data.gov.hk / CSDI terms allow commercial and non-commercial use with
  attribution. That is *better* than the NYC FABDEM path (CC BY-NC-SA). Attribution belongs
  in each generation's `notices.json`, same as NYC.
- An HK e2e fixture: a synthetic `basemapStyle` tile with a hillside tower and a covered
  walkway, so CI exercises mPD-relative heights and covered edges without network access.

---

## 7. Phased plan (each row is roughly one reviewable PR or checkpoint)

| # | Step | Unlocks | Touches |
|---|---|---|---|
| 0 | City registry + manifest-declared zone; loaders city-relative | nothing visible; makes HK addable | `app/lib/city`, 3 loaders, `shadeSlots` |
| 1 | `hk-landsd` building source → navigation-prep buildings shard (heights = Top−Base, BlockType policy) | correct HK building shadows | navigation-prep |
| 2 | `hk-3dpn` street source + shard-contract v-next (covered/indoor/featureType/z/oneway/accessTime) | HK walking graph, covered and indoor shade, air-con routing | navigation-prep, `shardContract`, `routingGraphAdapter` |
| 3 | Shade table for HK: zone `Asia/Hong_Kong`, covered=255, **terrain horizon** from DTM | Sun Budget / shade spots / H-track features in HK | `navigation-prep/src/shade.ts` |
| 4 | Refit signatures (`signatures-hk-v1`) + profiles | similarity / A3 in HK | navigation-prep tools |
| 5 | Transit HK: TD GTFS (frequencies, distance-allocated run times, TD geometry), tram/ferry/funicular modes | buses, minibuses, trams, ferries, Peak Tram | transit-prep `cities/hk`, `TrainMode` |
| 6 | MTR synthesis: CSV topology + OSM doors/structure + curated headways; later the observatory | timetable-aware MTR, exits | transit-prep, optional Cron Worker |
| 7 | Worker generalisation + publish HK generations | everything above live | `cloudflare/` |
| 8 | HK extras: exit picker, Mid-Levels escalator schedule, HKO warnings, ALS search, zh-Hant | the HK-native experience | app |

If you only have days before the trip, do **0 → 1 → 7**, with buildings served through the
existing tile/prism path. That fixes the 3.1 m-tower problem, the single biggest HK error,
and gets real shadows. MTR already works through Overpass. Buses and the covered network are
the next most valuable.

## 8. Open questions (each is checkable)

1. Does `WeatherProof = Covered` include shopfront canopies and verandahs? Check in Sham Shui
   Po and Mong Kok.
2. TD route-geometry join key to GTFS `route_id`, and whether it carries per-direction
   journey time.
3. MTR open-data terms on polling Next Train at 1/min/station.
4. CEDD LiDAR download licence (the open-data listing says CSDI; the portal page says
   "ordering").
5. How much of the OSM walkable network is missing from the pedestrian network (new
   developments, private estates)? Measure before choosing it as sole base graph.
6. Does the pedestrian network's `Direction` + `AccessTime` already encode the Mid-Levels
   escalator's reversal, or does that need a hand-curated rule?

## Sources

- TD GTFS: [data.gov.hk headway dataset](https://data.gov.hk/en-data/dataset/hk-td-tis_11-pt-headway-en),
  [Mobility Database mdb-1924](https://mobilitydatabase.org/feeds/gtfs/mdb-1924),
  [transit.land](https://www.transit.land/feeds/f-hong~kong~en)
- TD route geometry: [Routes and fares (GeoJSON) – Bus Route](https://data.gov.hk/en-data/dataset/hk-td-tis_23-routes-fares-geojson/resource/e9900c0d-bfb3-4a33-a2c7-8e3fdf301798)
- MTR: [MTR routes, fares and barrier-free facilities](https://data.gov.hk/en-data/dataset/mtr-data-routes-fares-barrier-free-facilities),
  [Next Train data dictionary](https://opendata.mtr.com.hk/doc/Next_Train_DataDictionary_v1.7.pdf),
  [Light Rail realtime](https://data.gov.hk/en-data/dataset/mtr-lrnt_data-light-rail-nexttrain-data),
  [3D map extended to all MTR stations (Oct 2025)](https://www.news.gov.hk/eng/2025/10/20251009/20251009_120741_760.html)
- 3D Pedestrian Network: [CSDI dataset](https://portal.csdi.gov.hk/csdi-webpage/dataset/landsd_rcd_1637222018065_52265),
  [data.gov.hk](https://data.gov.hk/en-data/dataset/hk-landsd-openmap-3d-pedestrian-network),
  [Urban Data Palette quick look](https://urbandatapalette.com/post/2020-12-3dpn-quick-look/),
  [2022 renewal](https://www.news.gov.hk/eng/2022/09/20220930/20220930_120452_318.html)
- Buildings: [CSDI Building](https://portal.csdi.gov.hk/csdi-webpage/dataset/landsd_rcd_1637211194312_35158),
  [data.gov.hk Building](https://data.gov.hk/en-data/dataset/hk-landsd-openmap-landsd-building),
  [3D-BIT00](https://data.gov.hk/en-data/dataset/hk-landsd-openmap-development-hkms-digital-3d-bit00/resource/678ff128-5a85-4268-9f4f-986c174894d1),
  [3D spatial data API](https://portal.csdi.gov.hk/csdi-webpage/apidoc/3d-spatial-data-api),
  [AlreadyOpen/hk-buildings](https://github.com/AlreadyOpen/hk-buildings)
- Terrain: [LandsD 5 m DTM](https://data.gov.hk/en-data/dataset/hk-landsd-openmap-5m-grid-dtm),
  [CEDD LiDAR (CSDI)](https://portal.csdi.gov.hk/csdi-webpage/dataset/cedd_rcd_1629267205233_87895),
  [CEDD GEO open data LiDAR](https://www.ginfo.cedd.gov.hk/GEOOpenData/eng/LIDAR.aspx)
- Weather: [HKO Open Data API documentation](https://www.hko.gov.hk/en/weatherAPI/doc/files/HKO_Open_Data_API_Documentation.pdf),
  [HKO open data intro](https://www.hko.gov.hk/en/abouthko/opendata_intro.htm)
- Mid-Levels escalator: [TD](https://www.td.gov.hk/en/transport_in_hong_kong/pedestrians/hillside_escalator),
  [Discover Hong Kong](https://www.discoverhongkong.com/anz/place-to-go/central-mid-levels-escalator.html)
- Scaffolding: [SCMP, no blanket switch](https://www.scmp.com/news/hong-kong/society/article/3336120/no-need-complete-switch-bamboo-metal-scaffolding-hong-kong-minister),
  [SCMP, inquiry recommends phase-out](https://www.scmp.com/news/hong-kong/society/article/3361000/tai-po-fire-inquiry-panel-calls-bamboo-scaffolding-be-phased-out),
  [The Standard](https://www.thestandard.com.hk/news/article/318038/Govt-pushes-metal-scaffolding-shift-after-Tai-Po-inferno-but-industry-warns-of-practical-hurdles)
- Community bus data (reference only, GPL): [hk-bus-crawling](https://github.com/hkbus/hk-bus-crawling),
  [hk-bus-time-between-stops](https://github.com/hkbus/hk-bus-time-between-stops)
