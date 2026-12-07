# Track T — Hong Kong Transit

> **Charter:** transit in Hong Kong as good as transit in New York. That means MTR (heavy rail
> + Light Rail) with real run times, headways, service hours and interchanges, live waits and
> line-closure warnings where it matters, then franchised buses and green minibuses, then
> tram, ferry and Peak Tram. Every number is either official or labelled as an estimate.

**Class:** Flagship data + routing. A second city on the same contracts, which proves the NYC
pipeline was a design and not a one-off.
**Runs alongside:** C, D, P, R, S freely. ⚠️ E, G and L on `app/hooks/useRouting.ts` (T1b, T2a,
T4). ⚠️ any track touching `app/lib/trainGraph.ts` (T1b, T4). Never touches `MapView.tsx`,
`page.tsx` or `useNavigation.ts` except T2b's banner, which goes through
`interface-reviewer`.
**Sources (read once, don't redo):**
- `docs/research/hong-kong-transit-timetables-2026-12-04.md`: every MTR data source, measured,
  plus live data and train-tracking tests.
- `docs/research/hong-kong-parity-2026-12-04.md` §2: TD GTFS profile, OSM tagging, HK modes.
- `server/transit-prep/README.md`: the NYC pipeline this track generalizes. Its invariants
  (receipts, cache-only build, content-addressed generations, pointer-last publish) apply
  unchanged.

---

## Current state

- **Active checkpoint:** T1b in review (#415, branch `feat/t1b-rail-family`). T1a merged as #413. Next: **T1c**.
- **Done:** research (the two docs above), 2026-12-04. **T0 merged as #407**, 2026-12-04:
  - `app/lib/city/registry.ts` (`CityId`, `CITIES {bounds, zone}`, `cityFor`, `cityAt`).
    The per-city transit prefix is derived (`transit/<city>`) rather than stored.
  - The pointer parser is bound to a city; the loader is city-relative, with a per-city cache;
    `fetchBestTrainGraph` skips published data outside every city.
  - Producer: generation ids carry their region; `publish` derives prefix and dataset from
    the id (`src/region.ts`), and refuses an `R2_TRANSIT_PREFIX` override that names another
    city.
- **T1a implemented, 2026-12-05** (`server/transit-prep/src/regions/hk/`, README § Hong Kong):
  `acquire|osm|build -- --region hk`. Dry-run generation `hk-2026-12-05-3b0c45945508`: 97
  stations + 68 LR stops, 577 edges, 428 KB; heavy-rail edges 201 `planner-mid` + 17
  `planner-reverse` + 2 `planner-after-change` (the Disneyland line, both ways, which may hold a
  wait) + 0 `fallback` (91.4% mid, under the 95% optimal); LR 337 schedule + 20
  `lr-distance`; structure on 576/577 edges; doors at 97/97 stations; 6 of 6 MTR↔LR stubs
  walked; 70 planner requests. The optimal evidence report against the observatory `all.json`
  was **not** done (ISL end to end is 30.5/31.0 min against its 28.4, +7-9%). **Not published:** the MTR website Terms of Use (July 2022) allow
  personal, non-commercial use only and forbid publishing derivative works without MTR's
  written permission, so promotion waits on that permission (or on replacing the planner,
  frequency and LR-schedule inputs with open data).
  - Producer tests run with `node --import tsx --test test/*.test.ts` where the `tsx` CLI's
    IPC socket is sandboxed. In a sandbox whose network is a proxy, Node's `fetch` needs
    `NODE_USE_ENV_PROXY=1` for `acquire`/`osm`.
- **Open PRs:** #415 (T1b). T1a merged as #413. Issues: #408 (promotion blocker), #409–#412.
- **T1b:** the "subway" search is the rail family (`RAIL_FAMILY`, `modeMatches` in `trainGraph.ts`), the unmeasured exposure fallback prices each hop by its own mode (`modeExposure`), and the card reads "Via MTR", "Via MTR + Light Rail", "Via Light Rail" in HK (`railCardLabel`, city from the registry), "Via Subway" in NYC. Correction to the brief: NYC's subway feed publishes the Staten Island Railway as route_type 2 (`light_rail` on the client), so SIR, never searched before, is now routable in NYC; its card still reads "Via Subway". A mixed ride's unmeasured exposure is one time-weighted figure for the transit leg, not one per ride (#414). Its optimal real-data fixture (Tuen Mun LR → Central) is deferred to #408: it would commit run times derived from the MTR website to the public repo, which is the question #408 leaves to the owner. Once #408 lands an open-data generation, build the fixture from that.
- **Corrections T1a made to this brief** (the code and the pages win):
  - The frequency table's `(For 07:00-10:15 only)` sits in the **Saturday** cells of NOP–TKO and
    NOP–LHP; their weekday peak cells carry no window.
  - The early/late footnote names the **Airport Express** among the "up to 12 minutes" lines,
    so AEL is 600 s from 07:00 to 22:59 and 720 s outside.
  - The planner rounds cumulative minutes per query: WAC→CAB reads 2 min from Central and 3
    from Kennedy Town. The build pools every cached reading of a hop (median).
  - `service_hours_search.php` is disallowed by MTR's robots.txt; the service span comes from
    the planner's per-variant `firstTrain`/`lastTrain` instead.
  - The planner reports passages between stations (Central ISL → Hong Kong TCL, 10 min) as an
    "interchange" at the far station; those are not `changeSec` (issue filed).
  - HK route relations list stop *nodes*, not platform ways, so the NYC door join finds little;
    HK stop areas carry the station `ref`/`name:en`, which the HK supplement joins.
  - HK hops curve 375 m–3 km off the chord, so structure is sampled along each edge's sliced
    track (`attachStructure(…, {alongGeom: true})`, opt-in; NYC unchanged).
  - Lai King TWL↔TCL is **not** ≤ 1 min: the planner prices it at 2 min (`changeSec` 120).
  - The hop straight after a change, walk removed, still reads 39 s long on average against the
    same hop ridden mid-journey (40 pairs), so it ranks below mid/reverse readings as
    `planner-after-change`.
  - MTR sources publish no validity window, so HK feeds carry an empty `endDate`; an eight-digit
    one would show riders an expiry the client calls "expired" the next day.
- **Decisions made (owner, 2026-12-04):**
  - Build order: MTR → live MTR → bus + minibus → tram/ferry/Peak Tram.
  - Averaged run times are acceptable. Live data matters for **waits, delays, short-turns
    and whole-line closures**, mostly downtown (Central/Admiralty/TST/North Point/Mong Kok).
  - No train-ID tracking and no section-level closure parsing (v1).
  - Bus run times come from **our own one-off snapshots of the official ETA APIs** (T3a),
    measured in hours, not weeks. Distance allocation is only the fallback for routes the
    snapshots miss. The GPL `hk-bus-time-between-stops` averages stay behind an
    off-by-default adapter (see "Licences").
  - The city registry (`app/lib/city/registry.ts`) is shared with **Track K** (Hong Kong
    Shade). Whichever track lands first creates it, with the exact API in T0 below; the
    other reuses it.
- **Blocked on:** nothing for building. Promoting an HK generation waits on MTR's written permission for website-derived data (owner), see T1a above.

---

## Ground truth (measured 2026-12-04; use these, don't re-research)

### MTR open data (keyless, `https://opendata.mtr.com.hk/data/`)

- `mtr_lines_and_stations.csv` (14 KB). Columns: `Line Code, Direction, Station Code,
  Station ID, Chinese Name, English Name, Sequence`. **Three trailing blank rows: skip
  them.** `Sequence` is a float string (`"1.00"`). It has **no coordinates**. 100 distinct
  Station IDs.
- Direction variants:

  | Line | Variants (stations, first → last) |
  |---|---|
  | AEL | DT 5 AWE→HOK; UT 5 HOK→AWE |
  | DRL | DT 2 SUN→DIS; UT 2 DIS→SUN |
  | EAL | DT 14 LOW→ADM; UT 14 ADM→LOW; LMC-DT 14 LMC→ADM; LMC-UT 14 ADM→LMC |
  | ISL | DT 17 CHW→KET; UT 17 KET→CHW |
  | KTL | DT 17 TIK→WHA; UT 17 WHA→TIK |
  | SIL | DT 5 SOH→ADM; UT 5 ADM→SOH |
  | TCL | DT 8 TUC→HOK; UT 8 HOK→TUC |
  | TKL | DT 7 POA→NOP; UT 7 NOP→POA; TKS-DT 3 LHP→TIK; TKS-UT 3 TIK→LHP |
  | TML | DT 27 TUM→WKS; UT 27 WKS→TUM |
  | TWL | DT 16 TSW→CEN; UT 16 CEN→TSW |

  **UT = the Next Train API's `UP`, DT = `DOWN`** (checked against the data dictionary's
  UP/DOWN destination lists). Racecourse race-day running and the TKO NOP↔LHP peak through
  trains are not CSV variants.
- `light_rail_routes_and_stops.csv`. Columns: `Line Code, Direction, Stop Code, Stop ID,
  Chinese Name, English Name, Sequence`. 11 routes (505, 507, 610, 614, 614P, 615, 615P, 705,
  706, 751, 761P), Direction `1`/`2`, 68 stops. No coordinates.
- Also there: `mtr_lines_fares.csv`, `light_rail_fares.csv`, `barrier_free_facilities.csv`,
  `mtr_bus_routes.csv`, `mtr_bus_stops.csv`.
- Station IDs used below: CEN 1, ADM 2, KOT 8, MOK 6, PRE 16, DIH 11, TSW 25, NOP 31,
  QUB 32, CHW 37, LAT 38, TUC 43, YAT 48, TIK 49, POA 52, HUH 64, MKK 65, LOW 76, EXC 94,
  WKS 103, TUM 120.

### MTR Trip Planner (undocumented website backend)

`GET https://www.mtr.com.hk/share/customer/jp/api/HRRoutes/?o=<StationID>&d=<StationID>&lang=E`

Response keys: `errorCode, errorMsg, stationOpeningHours ("05:56-01:14"), firstTrain
{time, interchange, links}, lastTrain {…}, firstLastTrainRemark, tnc, routes[]`. Each route
has `time` (min), `walkingTime` (min), `interchangeStationsNo`, `fares[]`, and `path[]` of
`{ID (station), lineID, linkType: RIDE|INTERCHANGE|END, time (cumulative min, string),
platform, towards, linkText}`.

Measured fixtures (record them as test fixtures in T1a):
- **CEN(1)→CHW(37):** one route, 25 min. Path times 0, 3, 5, 7, 9, 11, 13, 15, 17, 18, 20,
  22, 25 at stations 1, 2, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37. lineID 13.
  firstTrain 06:07, lastTrain 00:58.
- **CEN(1)→TIK(49):** three routes:

  | Route | Time | Walk | Path |
  |---|---|---|---|
  | 1 | 24 min | 2 | ISL→NOP interchange (platform 3)→TKL |
  | 2 | 41 min | 1 | TWL→MOK→KTL |
  | 3 | 45 min | 7 | TWL→ADM→EAL→KOT→KTL |

- **lineIDs seen:** 11 TWL, 12 KTL, 13 ISL, 15 TKL, 17 EAL. Others: derive from responses.
- **Padding:** per its T&C, "based on … weekday morning traffic hour … may take into account
  waiting time". The **first hop of a query reads ~1 min long** (CEN→ADM 3 min vs ~2 min
  observed live).

### Other MTR pages (HTML, `https://www.mtr.com.hk/en/customer/services/…`)

- `train_service_index.html`: the Average Train Frequency table. Columns: Wkday AM peak /
  Wkday PM peak / Wkday non-peak / Saturday / Sunday & PH. Values are minutes, as ranges or
  `a / b`; full table in the timetable research doc §1.1. Footnotes: early/late frequencies
  up to 12 min (most lines), up to 21 min on EAL north of SHS, up to 25 min on some LR;
  Disneyland 10–20 min when the park is closed; TKO NOP–TKO and NOP–LHP 07:00–10:15 only.
  The community parser targets `table.table-d.table-7col.table-topline.pulldownTable`.
- `service_hours_search.php?query_type=search&station=<ID>`: station opening hours plus first
  and last train per platform direction (`0611 0105`). Destination names are images, and the
  page contains commented-out legacy blocks ("West Rail Line") to skip.
- `schedule_index.html`: **Light Rail** first and last train at every stop in both directions
  (505: Sam Shing 05:30 … Kei Lun 05:55).
- `timetable_index.html`: Airport Express first/last and journey times (HOK–AIR 24, KOW–AIR
  22, TSY–AIR 14, HOK–AWE 28, AIR–AWE 2).

### Next Train API (official open data, CORS `*`)

`GET https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=<L>&sta=<S>&lang=EN`

- Top level: `status` ("1" normal, "0" error/alert), `message`, optional `url`, `curr_time`,
  `sys_time`, optional `isdelay` ("Y"/"N"), and `data["<L>-<S>"] = {curr_time, sys_time,
  UP: [...], DOWN: [...]}`.
- Each train: `seq` 1–4, `dest` (station code), `plat`, `time` ("yyyy-MM-dd HH:mm:ss").
  EAL only: `timetype` A/D and `route` ("" or "RAC"). `ttnt`, `valid` and `source` are
  **documented dummies**: don't read them.
- **Precision:** `time` = `curr_time` + whole minutes. Lookahead is 4 trains (~20 min at
  6-min headways, ~8 min at 1.9-min peak).
- Terminus stations return only one direction. Some parallel requests returned a body with
  no `data` (ADM and WAC once), so treat a missing `data` as "unavailable", never as "no
  trains".
- Light Rail has its own realtime feed (`mtr-lrnt_data-light-rail-nexttrain-data` on
  data.gov.hk). Check its schema in T2a if LR live waits are attempted.

### MTR status feeds (undocumented; **no CORS**, so proxy required)

- `https://tnews.mtr.com.hk/alert/ryg_line_status.xml`:

  ```xml
  <ryg_status><lastBuildDate/><refreshInterval>180000</refreshInterval>
  <line><line_code>TWL</line_code><url_tc/><url_en/><status>green</status></line>…
  ```

  Values: green/yellow/red/grey. Grey = non-service hours according to a third-party user;
  verify.
- `https://tnews.mtr.com.hk/alert/alert.json` → `{"data": []}`, and
  `latecert.json` → `{"latecerts": []}`. **Both were empty when checked, so their incident
  shape is unknown.** Write the parser defensively and log unknown shapes in dev.

### OSM (Overpass; HK bbox reaches into Shenzhen, so filter)

- All 10 MTR lines are `type=route, route=subway` relations with **`ref` = MTR line code**
  (AEL, DRL, EAL, ISL, KTL, SIL, …), `operator` "香港鐵路有限公司 MTR Corporation".
  `colour` is present (ISL #007dc5, KTL #00ab4e, EAL #53b7e8, AEL #00888a, DRL #f173ac,
  SIL #B6BD00).
- Light Rail relations: `route=light_rail`, `ref` = route number (505…761P), operator
  "… MTR Corporation Limited".
- **Shenzhen Metro relations are in the same bbox, and one Shenzhen line is MTR-operated.**
  Filter by `ref ∈ MTR CSV line codes ∪ LR route codes`, **and** clip to HK: drop anything
  north of the Shenzhen River (a stop or way with lat > 22.54 that isn't LOW/LMC is wrong).
  Operator regex alone is not enough.
- Entrances: in bbox (22.15, 113.83, 22.50, 114.44), 661 `railway=subway_entrance`, 632 with
  `ref` (A1, B2, …), 651 inside a `public_transport=stop_area`. The NYC join in
  `entrances.ts` works on this shape.
- Overpass `overpass-api.de` was often at capacity (502/504) during research. The OSM step is
  already cache-once (`npm run osm`); retry with backoff and never in `build`.

### TD GTFS (buses, GMB, tram, ferry, Peak Tram)

`https://static.data.gov.hk/td/pt-headway-en/gtfs.zip` (13.8 MB, biweekly; no
`feed_info.txt`, no `shapes.txt`, no `transfers.txt`).

| Item | Value |
|---|---|
| Agencies | KMB, CTB, KMB+CTB, LWB, LWB+CTB, NLB, GMB, LRTFeeder (MTR Bus), FERRY, PTRAM, TRAM, XB (cross-boundary), DB (Discovery Bay), PI (Ma Wan) |
| Routes | 2,465 by `route_type`: 3 = 2,400, 4 = 58, 0 = 6 (tram), 7 = 1 (Peak Tram) |
| Stops | 9,465, all `location_type` 0, `stop_timezone` Asia/Hong_Kong. `stop_name` packs operators: `"[CTB] A\|[KMB+CTB] B<BR>C\|[KMB] D"` |
| Trips | 82,395; ids like `1001-1-287-0535` (route-dir-service-HHMM) |
| `stop_times` | 1,381,251 rows, but **only first and last stop timed**: 82,393 trips carry exactly 2 timepoints (`timepoint=1`). Median trip 25 min |
| `frequencies.txt` | 76,404 rows, one per trip (93% of trips) |
| `calendar_dates.txt` | 8,704 rows, 4,352 add + 4,352 remove, HK public holidays 2026-01-01 … 2027-12-27 |
| `fare_attributes` / `fare_rules` | 27 MB each. Ignore |

TD route geometry: "Routes and fares of public transport (GeoJSON)" / CSDI "Bus Route". The
join key to GTFS `route_id` is **unverified**; T3a's first task.

### Bus ETAs (official, keyless): live waits **and** the run-time source

- KMB: `https://data.etabus.gov.hk/v1/transport/kmb/route-eta/<route>/<service_type>` and
  `/eta/<stop_id>/<route>/<service_type>` (CORS `*`). Fields: `co, route, dir, service_type,
  seq, dest_*, eta_seq, eta (ISO+08:00), rmk_en, data_timestamp`. `rmk_en = "Scheduled Bus"`
  means timetable, not tracked: 57 of 207 rows on route 1A.
- KMB route list: `https://data.etabus.gov.hk/v1/transport/kmb/route/` → **1,574 rows**
  (`route, bound O/I, service_type, orig_*, dest_*`), one `route-eta` call per row. Route
  stops: `/v1/transport/kmb/route-stop/<route>/<outbound|inbound>/<service_type>`; stop
  coordinates: `/v1/transport/kmb/stop`.
- Citybus v2 (verified):
  - routes `https://rt.data.gov.hk/v2/transport/citybus/route/ctb`
  - stops per route `…/route-stop/CTB/<route>/<outbound|inbound>` (`seq`, 6-digit `stop`)
  - ETA per stop × route `…/eta/CTB/<stop>/<route>` (`dir`, `seq`, `eta`, `eta_seq`,
    `rmk_en`)
  - There is **no route-level ETA call**.
- GMB: `https://data.etagmb.gov.hk/route/<HKI|KLN|NT>` lists routes (`data.routes`); route,
  stop and ETA calls hang off the same host (`/route/<region>/<code>`,
  `/route-stop/<route_id>/<route_seq>`, `/eta/route-stop/<route_id>/<route_seq>/<stop_seq>`).
  Confirm the last two on first use.
- NLB and MTR Bus have their own v2 endpoints on `rt.data.gov.hk`. Optional.
- **Operator stop IDs ≠ TD GTFS stop IDs** (KMB 16-hex, CTB 6-digit, TD numeric).
- **Single-snapshot run times (measured, Sat 06:48):** one KMB `route-eta/1A/1` response
  gave ETAs at all 35 stops, and matching each stop's ETAs to the next stop's (smallest gap
  0–360 s) recovered **34 of 34 hops**, totalling 49.4 min. TD's GTFS gives **59 min for every
  one of 211 1A trips**, a constant planning value, not a time-of-day figure.
- **No official history exists.** data.gov.hk's historical archive
  (`api.data.gov.hk/v1/historical-archive/list-file-versions?url=…`) returned
  `version-count: 0` for KMB `route-eta` and for MTR Next Train. The only historical
  aggregate is the GPL dataset under "Community references".

### Community references (read-only oracles; see Licences)

- Hong Kong Community GTFS, `https://feed.justusewheels.com/hk.gtfs.zip` (19 MB): MTR as 26
  frequency trips, LR, shapes, 1,341 platform→exit pathways. Weekday headways for every day.
- `https://timeinterval.hkbuseta.com/times/all.json` (1.2 MB): `{fromStop: {toStop: sec}}`.
  15,565 origins / 27,499 pairs. MTR keys are station codes (`CEN`→`ADM` 115.6 s). Hourly
  files exist at `times_hourly/<dow>/<HH>/all.json` but are **noisy** (Mon 18:00 CEN→ADM =
  20.6 s): never use them.

---

## Rules for every checkpoint

1. **Invariants first.** Nothing here needs the Nominatim or Overpass `User-Agent` exception,
   and no new key is involved. New browser-called hosts (`rt.data.gov.hk`,
   `data.etabus.gov.hk`, …) get a line in `.claude/rules/external-apis.md` in the PR that
   adds them.
2. **The producer stays cache-only.** Network happens in `acquire`/`osm`-style commands that
   write receipts. `build` reads only `TRANSIT_PREP_ROOT`. The planner crawl is an acquire
   step, never a build step and never runtime.
3. **Undocumented MTR endpoints** (planner, tnews) are used **only** as follows:
   - the planner: a one-off, polite crawl (≤ 1 req/s, < 300 requests total, cached with
     receipts);
   - tnews: through one cached proxy (≥ 60 s edge cache).

   **The browser never calls an undocumented endpoint.** Read the MTR website terms before
   the crawl and note the result in the PR.
4. **Honesty.** Every synthesised number gets a manifest `notes` line the transit card already
   surfaces: "MTR run times from MTR's Trip Planner (weekday-morning basis)", "headways from
   MTR's published average frequencies", "bus times estimated from end-to-end schedule ×
   distance". Live numbers say "live" in the UI and fall back silently to scheduled ones.
5. **Contract changes are additive and optional.** The client parsers are strict: any new
   field is optional, and NYC generations already deployed must still parse. Don't fork
   `shardContract.ts` per city.
6. **NYC must not move.** Every checkpoint that touches shared client code reruns the NYC
   transit tests and the `routeCompare` fixtures, and states "NYC unchanged" with evidence.
7. **One checkpoint = one PR**, four-sentence description, never merged by the session.

## Licences

- MTR open data, TD GTFS, Next Train, bus ETAs: data.gov.hk Terms and Conditions (free use,
  attribution). Put the attribution in the manifest `notes`.
- OSM: ODbL. The transit shards already carry OSM-derived entrances and structure.
- MTR website (planner, frequency table, first/last pages): no published reuse licence.
  Facts only, cached once, attributed.
- `hk-bus-time-between-stops`: GPL-3.0. **Not ingested into published generations** until
  the owner decides. An adapter may exist behind a flag that defaults to off. If enabled, the
  clean ways to ship are:
  - the maintainer grants a data licence;
  - the observed-time values are published as a **separate artifact** (e.g.
    `bus-observed.json`) marked GPL-3.0 with attribution and a source link, with app code
    and the other shards untouched. No code from that repo is copied into this one, ever:
    reimplement the method instead.
- `mtr-platform-exits-crawler`: Unlicense, OK to use. Hong Kong Community GTFS output: ODbL
  (OK as a test oracle; don't copy its run times, which come from the GPL source).

---

## Checkpoints

### T0 — City-aware transit loading (client)

**Goal:** the published-transit loader can serve more than one city, so an HK generation can
exist next to NYC without either seeing the other.

**Files:** `app/lib/transit/shardContract.ts`, `app/lib/transit/remoteTransit.ts`,
`app/lib/transit/trainGraphSource.ts`, new `app/lib/city/registry.ts` (+ tests),
`server/transit-prep/src/publish.ts` and `build.ts` (generation prefix and dataset name
parameterized by region, default `nyc`).

**Implement:**
- `registry.ts`: `type CityId = "nyc" | "hk"`, plus `CITIES: Record<CityId, {bounds: GeoBounds;
  zone: string; transitPrefix: string}>`.
  - NYC bounds: `{south: 40.47, west: -74.27, north: 40.93, east: -73.68}`, matching
    `NYC_BOUNDS` in `sidewalkSheds.ts`. Don't import from there; this becomes the source.
  - HK bounds: `{south: 22.13, west: 113.82, north: 22.57, east: 114.45}`.
  - Zones: `America/New_York`, `Asia/Hong_Kong`.
  - `cityFor(bbox): CityId | null` picks the city whose bounds contain the bbox centre.
- `parseTransitPointer(value, city)`:
  - dataset `"<city>-transit"`
  - generation `^<city>-\d{4}-\d{2}-\d{2}-[a-f0-9]{12}$`
  - `manifestPath === transit/<city>/<generation>/manifest.json`

  Error strings stop saying "NYC", or include the city. **The `nyc` behaviour must be
  byte-identical.**
- `loadTransitPointer/Dataset(city, …)`. The module cache is keyed by city, and generation
  caches never mix across cities.
- `fetchBestTrainGraph` asks `cityFor(bbox)`. With no city it goes straight to Overpass (no
  pointer fetch). Otherwise it loads that city's dataset.
- transit-prep: `generationId(region)`, `publish` prefix `transit/<region>`, dataset
  `"<region>-transit"`. A `--region nyc|hk` flag defaults to `nyc`, and NYC outputs are
  unchanged byte-for-byte (an existing test, or a new one asserting the NYC id format).

**Tests (vitest):**
- The pointer parser accepts the existing NYC fixture unchanged, accepts an `hk` pointer for
  city `hk`, and rejects an `hk` pointer for city `nyc` and vice versa.
- `cityFor`: Times Sq bbox → nyc; Central HK → hk; Tokyo → null.
- `fetchBestTrainGraph` makes **no** transit fetch for a Tokyo bbox (mock `fetch`, assert
  zero calls to the transit base) and fetches `transit/hk/current.json` for an HK bbox.

**Minimum:** gates green, NYC transit tests untouched and passing.
**Optimal:** `NYC_BOUNDS` in `sidewalkSheds.ts` re-exported from the registry (one source of
bounds). This is the only allowed adjacent change, and it's in scope because it removes a
duplicate the registry creates.

---

### T1a — HK MTR producer (`server/transit-prep`, region `hk`)

**Goal:** `npm run build -- --region hk` writes one `subway.json` shard holding MTR heavy
rail and Light Rail, plus a manifest, that pass `verify` and the client parser.

**Layout:**
- `server/transit-prep/src/regions/hk/`, containing:
  - `sources.ts`: pinned URLs above.
  - `acquire.ts`: CSVs, frequency page, LR schedule page, station first/last pages,
    planner crawl.
  - `planner.ts`: crawl + parse.
  - `frequency.ts`: HTML table → headway bands.
  - `normalize.ts`: stops, edges, routes, headways, changeSec.
  - `osm.ts`: HK queries + Shenzhen filter.
- The NYC code moves untouched to `regions/nyc/` **only if** that's a pure move. Otherwise
  leave it and add `regions/hk/` beside it, then file an issue for the move.
- Shared modules stay shared: `structure.ts`, `entrances.ts`, `walkability.ts`, `util.ts`,
  `verify.ts`, `publish.ts`.

**Model decisions (decided; don't revisit):**

*Ids, routes and modes*
- Stop ids `mtr:<StationCode>` (e.g. `mtr:CEN`) and `lr:<StopID>`.
- Route ids = MTR line code (`ISL`) / LR route (`505`), so the OSM `ref` joins work
  unchanged. Point `osmRefFor` at identity for HK.
- Route `type`: MTR 1, LR 0 → `subway` and `light_rail` via the existing `routeTypeToMode`.
- Colours: from OSM `colour`, falling back to the community `LINE_COLORS` table (EAL 5EB7E8,
  TCL F7943E, TML 923011, AEL 00888A, DRL F173AC, KTL 00AB4E, TWL ED1D24, ISL 007DC5,
  TKL 7D499D, SIL BAC429).
- Direction: UT → 0, DT → 1 (record the mapping in the manifest `constants` notes). Branch
  variants (EAL LMC-*, TKL TKS-*) share the route id with their own edges; edges that
  coincide with the trunk dedupe by `(from, to, route, direction)`.

*Run times*
- `medianSec` = planner cumulative-minute differences × 60. Crawl each CSV variant
  first→last. If a path's `lineID` changes mid-route, bisect the query until each hop is
  single-line.
- A terminus first hop is padded. Take it from the opposite variant, where it's the last hop.
- Record per-edge provenance counts in `stats` (`planner-mid`, `planner-reverse`,
  `fallback`).
- `distM` = OSM route-relation slice where possible, haversine otherwise. `geom` uses the
  same slicing as NYC `shapeSlice.ts`, fed by OSM way geometry.

*Headways*
- Built per `dayType × service hour` from the frequency table.
  - Weekday hours 7–9 → AM peak; 17–19 → PM peak; other service hours → non-peak.
  - Saturday → Sat column; Sunday → Sun & PH column.
  - A range `a–b` → midpoint; `a / b` → the first value (the trunk); `-` → no rows.
- Early/late hours (before 07:00, after 23:00) use the footnote maximum (12/21/25 min).
- **Only emit hours inside the service span** from the first/last train pages (first train
  hour … last train hour, using service-day hours 24–27 after midnight). An absent hour then
  reads as "no service" through the existing `headwayAt` logic.
- `headwayDates`: one representative date per day type (next Wed/Sat/Sun on or after the
  build reference date), `matchingDates = candidateDates = 1`. A note states the source is
  MTR's frequency table, not a dated timetable.
- LR: the same treatment from the LR rows of the table. LR run times come from the
  `schedule_index.html` first-train columns (consecutive-stop minute differences, averaged
  over both first and last train).

*Interchanges and access*
- `changeSec`: planner `INTERCHANGE` hops give the walk minutes between lines at a station
  (NOP 2 min in the CEN→TIK fixture). Cross-platform pairs (MOK/PRE TWL↔KTL, LAK TWL↔TCL,
  TIK KTL↔TKL, YAT KTL↔TKL) should come out ≤ 1 min. NOP and QUB are *not* cross-platform:
  the planner gives NOP 2 min.
  Use 180 s only where the planner never routes a change at that station, and mark it in
  stats.
- `entrances`: `attachEntrances` with the HK OSM cache, Shenzhen-filtered.
- `structure`: `attachStructure`. Expect real elevated/at-grade shares on EAL (north of
  KOT), TML (NT), KTL (KOB–KWT), TWL (KWF–TSW), TCL/AEL (Lantau).
- Transfers: MTR↔LR walked transfers at shared stations (Tuen Mun, Siu Hong, Tin Shui Wai,
  Yuen Long, Kam Sheung Road) via `walkability.ts`.

**Tests (node:test, hermetic, fixtures under `server/transit-prep/test/fixtures/hk/`):**
- CSV parser: skips the blank rows; 100 station ids; ISL UT has 17 stations, KET first.
- Planner parser on the recorded CEN→CHW fixture: 12 ISL edges summing to 25 min − first-hop
  padding.
  - Edge (WAC→CAB) = 120 s.
  - **Expected:** the sum of all ISL UT edges lies between 26 and 31 min (observatory
    28.4 min).
- Planner on the CEN→TIK fixture yields `changeSec(NOP) = 120`.
- Frequency parser on a saved copy of the HTML table: ISL weekday hour 8 → 114 s (1.9 min);
  ISL Saturday hour 14 → 234 s (midpoint 2.8–5 = 3.9 min); AEL every hour → 600 s; TKO
  NOP–LHP rows only in 07:00–10:15.
- Service span: no headway row for ISL before its first-train hour or after its last-train
  service hour.
- OSM filter: a fixture containing a Shenzhen Metro relation with an MTR operator string
  yields no HK edges or entrances.
- `verify` passes on the built fixture generation, and the client `parseTransitShard`
  accepts the produced shard (a cross-package test like the existing `shards.test.ts`).

**Minimum:**
- Every MTR heavy-rail edge has a `medianSec`, and no edge uses a fallback.
- Every station has ≥ 1 entrance or an explicit empty list.
- Headways exist for all 3 day types.
- Shard < 3 MB.

**Optimal:**
- ≥ 95% of edges `planner-mid`.
- Edge `structure` determined on ≥ 90% of edges.
- An evidence report comparing each line's end-to-end time against the observatory
  `all.json` (read-only, validation only) with |Δ| ≤ 10%.

**Out of scope:** publishing (T1a may run `publish` dry-run only; the owner promotes), live
data, buses.

---

### T1b — Rail-family routing (client)

**Problem:** `useRouting.ts` searches `TRANSIT_MODES = ["subway", "bus"]` separately, and
`findBestTrainRoute(…, mode)` filters edges with `graph.lineModes.get(edge.line) !== mode`
(`trainGraph.ts` ~L1095) and stations with `stationServesMode` (~L1241). Light Rail lines are
`light_rail`, so **they're never searched**, and an MTR+LR trip (Tin Shui Wai → Central)
can't be formed.

**Implement:**
- In `trainGraph.ts`:
  - Add `const RAIL_FAMILY: ReadonlySet<TrainMode> = new Set(["subway", "light_rail",
    "monorail"])`.
  - Add `modeMatches(lineMode, wanted)`. `wanted === "subway"` accepts the whole rail
    family; `"bus"` stays exact.
  - Use it in both filters.
- The card label is derived from the modes of the legs actually ridden: "Via MTR" for HK
  heavy rail (from the shard's agency or city), "Via MTR + Light Rail", "Via Light Rail".
  Keep "Via Subway" for NYC.
- Exposure stays per ridden line (`TRAIN_SUN_EXPOSURE[lineMode]` per leg). Check that
  `routeLegSummary.ts` prices each leg by its own mode.

**Tests:**
- An LR-only synthetic graph returns a route in the subway search.
- A synthetic MTR+LR graph returns a two-leg route with each leg's own exposure.
- **NYC parity:** run the existing trainGraph tests and the `routeCompare` fixture set.
  Identical outputs (NYC has no `light_rail` in published data; the Overpass fallback
  elsewhere gains light-rail candidates, which is intended. Say so in the PR).

**Minimum:** the tests above green. **Optimal:** a vitest fixture built from the T1a
generation: Tuen Mun LR stop → Central returns LR→TML→(TWL or TCL…) with plausible minutes.

---

### T1c — HK public holidays (optional, small)

`dayTypeOfWeekday` (`trainGraph.ts` ~L536) ignores holidays, and in HK holidays run Sunday
service.
- Add an optional manifest `holidays?: string[]` (YYYYMMDD), sourced from the TD GTFS
  `calendar_dates` holiday set or the 1823 public-holiday iCal.
- The client maps a holiday date to `sunday`.

Tests: 2026-12-25 (Friday) resolves to `sunday` for HK and stays `weekday` for NYC (no
field). Minimum = parser + day-type mapping.

---

### T2a — Live MTR waits

**Goal:** for departures within the API's lookahead, the wait at the boarding platform and at
each interchange platform comes from Next Train instead of the headway table.

**Implement:**
- `app/lib/transit/live/mtrNextTrain.ts`:
  - `fetchNextTrains(line, sta, signal)`, parsing the schema above.
  - A 30 s in-memory cache keyed `line-sta`.
  - Concurrency ≤ 4.
  - Returns `{trains: {dir: "UP"|"DOWN", dest, plat, at: epochMs}[], delayed: boolean,
    alert?: string} | null`. Missing `data` or `status "0"` → null + alert.
- Wire a wait provider into the transit search. Read `TrainDepartureOptions` /
  `trainWaitAt` in `trainGraph.ts` first and add an optional
  `liveWaitSec(stationId, line, direction, readyAtMs) → number | undefined`.
  - `undefined` → the existing headway logic. **No behaviour change when absent.**
  - Direction: graph direction 0 = UT = `UP`.
  - Station: strip `mtr:`.
  - The chosen train is the first with `at ≥ readyAtMs` **whose `dest` lies beyond the
    rider's alighting station on that line**. This handles short-turns: an EAL train to SHS
    doesn't serve LOW.
- Only for departures within 20 min of now, HK only, heavy rail only (LR live waits are
  optimal, not minimum).
- UI: the transit card shows "live" next to a wait that came from the API, otherwise
  "scheduled". `isdelay = Y` shows "delays reported". Goes through `interface-reviewer`.

**Tests:** parser on a recorded payload (ADM sample in the research doc); the null-`data`
payload → null; dest-beyond logic (EAL to SHS skipped for an alighting at LOW); provider
absent → identical route results (NYC parity).

**Minimum:** boarding wait live. **Optimal:** the interchange wait is live too (second call
at the interchange station), and comparing CEN→TIK at 08:30 ranks options by live arrival.
Ties within 2 min are labelled "similar".

---

### T2b — Line status and whole-line closure

**Implement:**
- Proxy, in the Cloudflare data worker (preferred):
  - Route `GET /live/mtr/line-status` fetches `ryg_line_status.xml` and `alert.json` and
    returns `{asOf, lines: {code: "green"|"yellow"|"red"|"grey"}, alerts: [...]}` as JSON.
  - `caches.default` TTL 60 s; `ALLOWED_ORIGIN` CORS as for the datasets; worker tests like
    `gating.test.ts`.
  - The alternative is a Vercel `api/mtr-status.js`. If chosen, mirror `api/overpass.js`'s
    origin and rate-limit guards.
- Client: `fetchLineStatus()`, cached 60 s, HK only.
  - `red` → that line's edges are removed from the transit search for this calculation, and
    a banner shows MTR's notice text and link.
  - `yellow` → keep the line, label "delays reported".
  - `grey` → ignored (non-service).
  - A failed status fetch changes nothing and claims nothing.

**Tests:** worker parses the XML fixture; unknown `alert.json` shapes pass through
untouched; client excludes a red line (synthetic graph: the ISL-red route switches to TWL or
fails honestly); a status-fetch failure leaves the routes identical.

**Minimum:** red → exclude + banner. **Optimal:** Next Train `status "0"`/`message` is also
surfaced, and the empty-platform heuristic (a station listing zero trains in service hours
on a non-terminus) reads as "possible suspension" and is shown, never used to exclude.

---

### T3a — HK buses and green minibuses (producer)

**Goal:** bus/GMB shards from the TD GTFS on the same contract.

**Implement (`regions/hk/td-gtfs.ts`):**

*Selection, stops and shards*
- Keep agencies KMB, CTB, KMB+CTB, LWB, LWB+CTB, NLB, GMB, LRTFeeder. Drop XB, DB, PI.
- `route_type` 3 only (0/4/7 are T4).
- Stop names: split on `|`, strip `[OP] ` prefixes and `<BR>`, keep the first distinct name.
  Keep operator tags in `feeds`.
- Shards by region: `bus-hki.json`, `bus-kln.json`, `bus-nt.json`, `bus-lantau.json` (by stop
  location polygon or simple lat/lon rules documented in the README). The edge-endpoint
  ownership rule is the same as NYC's.
- **Measure sizes first.** HK has ~2× NYC's route patterns. If the 3 MB/15 MB budgets break,
  split GMB into its own shards before raising any budget, and record before/after in the
  README.

*Headways and calendar*
- Headways from `frequencies.txt`. For each trip with frequency rows, emit per service hour
  the `headway_secs` of the window covering that hour.
- Trips without frequencies (7%): first-stop departures, as NYC does.
- Day types via the existing modal-representative-date logic (`serviceCalendar.ts`) over
  `calendar` + `calendar_dates`.

*Run times, in priority order (record which one each edge used in `stats`)*
1. **`eta-snapshot`**, the primary source. A new acquire command
   (`npm run acquire:eta -- --region hk`) takes one-off snapshots of the official ETA APIs
   into `raw/eta/<operator>/<snapshot-ts>/…`, with a receipt per snapshot.
   - **When:** ~6 snapshots per day type (≈06:30, 08:30, 12:30, 17:30, 20:30, 23:00) on one
     weekday and one Saturday or Sunday.
   - **KMB:** 1,574 `route-eta` calls per snapshot at ≤ 5 req/s ≈ 5 min.
   - **Citybus:** per stop × route, so one full pass of ~10–15k calls at ≤ 5 req/s
     (≈ 45 min), once per day type at midday only.
   - **GMB:** same pattern as Citybus. Optional in the first PR.
   - **Hop extraction** (`etaHops.ts`): within one response, group rows by
     `(route, dir, service_type)`, sort stops by `seq`, and drop rows whose `eta` is null.
     For each consecutive pair, match each ETA at stop k to the smallest ETA at stop k+1
     that is 0–360 s later; the hop time is that gap. Take the median over all matches and
     snapshots in the same day-type × time band.
   - Rows with `rmk_en = "Scheduled Bus"` are kept but counted separately. They are the
     operator's timetable spacing, which is still a valid run time.
   - Build reads only the cache. Edges get `medianSec` from the band nearest midday.
     Per-band values are optional optimal output (a future `hourly` field; don't add it to
     the contract in this PR).
   - The values are the operators' *predicted* ETAs, not GPS-observed travel. Official data
     (data.gov.hk terms), so there is no licence question.
2. **`distance-allocated`**, the fallback. Take the trip's TD first→last time and split it
   across hops in proportion to hop distance (TD route geometry, haversine if missing).
3. Never: `hk-bus-time-between-stops` values, unless the owner turns the
   `--observed-times` adapter on (see Licences).

The manifest notes say "bus run times are the operators' predicted ETAs sampled on <dates>",
plus "N% of edges estimated from schedule × distance".

**Stop mapping** (needed for 1 and for T3b): operator stop → TD stop by route, sequence and
≤ 30 m. Unmatched operator stops are counted, never guessed. **Expected:** ≥ 95% of KMB stops
on kept routes match.

*Adapter for the observatory averages*
- `observedTimes.ts` reads `all.json` and maps operator stop IDs to TD stops: nearest TD stop
  within 30 m on the same route sequence.
- Off by default (`--observed-times`). When on, it scales the observed hop shares to the TD
  end-to-end time.

*Geometry and transfers*
- `geom` from TD route geometry once the join key is verified. Otherwise omitted (chord).
- Transfers: bus↔MTR walked stubs at doors (existing `walkability.ts`), plus bus↔bus at the
  same or adjacent TD stop (≤ 100 m), `kind: "walked"`.

**Tests:**
- Name cleanup on the measured sample (`"[CTB] HIU TSUI STREET, SIU SAI WAN ROAD|…"` →
  `"Hiu Tsui Street, Siu Sai Wan Road"`).
- Frequency → hourly headway.
- Allocation: a 3-hop trip with hop distances 1:1:2 over 20 min → 300/300/600 s.
- `etaHops` on a recorded KMB 1A `route-eta` fixture (save the real response in T3a):
  every hop 0–360 s, ≥ 95% of hops matched, end-to-end sum within ±10% of a hand check.
- `etaHops` ignores null-`eta` rows and never matches across `dir` or `service_type`.
- Priority: an edge with snapshot data never takes the distance value.
- A dropped agency produces no routes.
- Shard budgets.
- The client parser accepts every shard.

**Minimum:**
- All route-type-3 routes of the kept agencies routable.
- **KMB** edges from `eta-snapshot`; the rest from `distance-allocated`, labelled.

**Optimal:**
- KMB + Citybus from snapshots, ≥ 85% of all bus edges `eta-snapshot`.
- TD geometry joined (≥ 90% of edges with `geom`).
- bus↔MTR walked transfers at every station with a stop within 200 m.

---

### T3b — Live bus waits (optional)

The boarding-stop wait comes from the operator ETA API. Hard part: operator stop IDs ≠ TD
stop IDs.
- Build the mapping offline in T3a's acquire: KMB `route-stop` + `stop` APIs, matched to TD
  stops by route, sequence and ≤ 30 m.
- Ship it as an optional per-stop field (`eta?: {co, id}[]`).

Client: same provider seam as T2a. `"Scheduled Bus"` rows count as scheduled, not live.
Minimum: KMB + CTB. Optimal: + GMB, NLB.

---

### T4 — Tram, ferry, Peak Tram

- **Modes:** add `TrainMode` values `"tram" | "ferry" | "funicular"`.
- **Route types:** in the shards, HK tram uses extended type **900**, ferry **4**, Peak Tram
  **7**; LR stays 0. In `routeTypeToMode`: 4 → ferry, 7 → funicular, 900 → tram.
  Basic type 0 stays `light_rail` so NYC and LR are unchanged.
- **Exposure** (`TRAIN_SUN_EXPOSURE`, each with a comment stating its basis as an assumption,
  per the existing style):
  - tram 0.6 (mostly non-air-conditioned, open windows, upper deck);
  - ferry 0.5 (open-sided decks, one shaded side);
  - funicular 0.25 (windowed car).
- **Modes in the search:** add `"tram"` and `"ferry"` to the searched modes only when the
  graph has such lines (cheap check), or fold tram into the rail family if the owner prefers
  fewer cards. **Default: separate cards, shown only when that mode wins on time or shade.**
- **Producer:** TD GTFS route types 0/4/7 into a `subway.json`-adjacent shard (`surface.json`)
  with the existing frequency logic.
  - Tram stops are mid-road islands; walk access uses the nearest crossing.
  - Ferry piers: the walk from the pier stop to the street network can be long, so use the
    `walkability.ts` snap.

**Tests:** route-type mapping; exposure table complete for every `TrainMode` (a type-level
test); a Star Ferry TST→Central route appears for a harbour crossing near both piers; NYC
parity.

---

## Verification standard (every checkpoint)

- `/gates` (lint, typecheck, test, build) green, with the output pasted in the session.
- Producer checkpoints: `npm --prefix server/transit-prep test` green. A dry-run `build` and
  `verify` on real cached data report the stats listed in the checkpoint.
- Client checkpoints that change route output: NYC `routeCompare` unchanged, plus a
  before/after table for at least two HK routes:
  - CEN→CHW;
  - CEN→TIK (expect ISL→NOP→TKL ≈ 24 min in-system).
- UI checkpoints: `npm run dev` checked by eye, and `interface-reviewer` run. If a browser
  check couldn't be done, the PR says so.
- `verifier` gets the checkpoint's Minimum/Optimal lists and the diff before the PR opens.
