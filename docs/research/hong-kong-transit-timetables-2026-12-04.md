# Hong Kong transit timetables: what exists for the MTR, Light Rail and buses

*Research, 2026-12-04. Companion to `hong-kong-parity-2026-12-04.md` §2. Every value marked
**measured** was fetched live this session.*

## The short answer

**There is no official MTR timetable in GTFS or any other machine-readable timetable format.**
That is unchanged: the MTR open-data portal publishes station lists, fares and barrier-free
CSVs, and the government GTFS covers buses, minibuses, trams, ferries and the Peak Tram, but
not MTR rail.

That does **not** mean we have to invent one. Six sources, three official, together pin
down everything a frequency-based MTR graph needs:

| What the router needs | Best source | Quality |
|---|---|---|
| Station-to-station run time | MTR's own Trip Planner (per-station cumulative minutes), cross-checked against a 24/7 ETA observatory | official, 1-min resolution; observed means to sub-minute |
| Headway by line/branch × day type × time band | MTR "Average Train Frequency" table | official, 5 bands incl. Saturday and Sunday/holiday |
| Service span | per-station first/last train pages; the planner's `firstTrain`/`lastTrain` | official, per direction |
| Interchange cost | planner `walkingTime` per interchange | official, minutes |
| Platform→exit walks | CSDI 3D Pedestrian Route Search (already crawled, Unlicense) | government network, per exit |
| Live waits | Next Train API (open data) | official real-time, 1-min resolution |

A **ready-made community GTFS that already includes the MTR** also exists (Hong Kong
Community GTFS, MIT code, ODbL data). It is a useful reference and bootstrap, but it is
coarser than what the official pieces allow (§3.6).

---

## 1. Official MTR sources

### 1.1 Average Train Frequency table (official headways)

`https://www.mtr.com.hk/en/customer/services/train_service_index.html`. HTML, not open data.
**Measured** content, minutes between trains:

| Line / section | Wkday AM peak | Wkday PM peak | Wkday non-peak | Sat | Sun & PH |
|---|---|---|---|---|---|
| Island | 1.9 | 2.1 | 3.6–5 | 2.8–5 | 3.6–5 |
| Tsuen Wan | 2.1 | 2.1 | 3.5–5 | 2.2–4.2 | 3.1–5 |
| Kwun Tong (TKL–HOM) | 2.1 | 2.3 | 3.5–5 | 2.5–5 | 3.1–5 |
| Kwun Tong (HOM–WHA) | 4.3 | 4.6 | 3.5–5 | 4.2–6.2 | 5–6.2 |
| TKO NOP–TKO (07:00–10:15 only) | 2.2 | 2.2 | – | 2.2–2.5 | – |
| TKO NOP–Po Lam | 2.5/4 | 2.5/4 | 4.5–6 | 2.5–5 | 4.5–6 |
| TKO NOP–LOHAS Park (07:00–10:15 only) | 6.7 | 6.7 | – | 6.7 | – |
| TKO TIK–LOHAS Park shuttle | – | – | 9–14 | 8.2–10 | 9–14 |
| South Island | 3.3 | 3.3 | 5–7.5 | 3.2–7.5 | 4.5–7.5 |
| Tung Chung HOK–TSY | 3–4 | 3–5 | 7–10 | 6.5–10 | 6.5–10 |
| Tung Chung HOK–TUC | 6–8 | 4–9 | 7–10 | 6.5–10 | 6.5–10 |
| Disneyland Resort | 5 | 5 | 10 | 5–10 | 5–10 |
| Tuen Ma | 2.7–3 | 3.2–3.5 | 6–7 | 4.7–7.3 | 6–7.3 |
| East Rail ADM–SHS | 2.7–5.5 | 3.2 | 4–8 | 3.8–8 | 3.8–8 |
| East Rail ADM–Lo Wu | 3–7 | 3.2–6.3 | 4–10 | 4–10 | 4–10 |
| East Rail ADM–Lok Ma Chau | 9–14 | 6.3–10 | 8–14 | 8–14 | 8–14 |
| Airport Express | 10 | 10 | 10 | 10 | 10 |

The table also covers all 11 Light Rail routes (e.g. 505: 6–10 / 7–12 / 10–18 / 6–18 /
6–18). Footnotes say:
- Early-morning and late-night frequencies run up to 12 min on most lines, up to 21 min on
  East Rail north of Sheung Shui, and up to 25 min on some Light Rail routes.
- Disneyland runs every 10–20 min when the park is closed.

It is official and complete across day types. It is coarse: ranges, not per-hour figures,
and "peak" isn't defined as clock times on the page.

### 1.2 MTR Trip Planner API (undocumented, official numbers)

`https://www.mtr.com.hk/share/customer/jp/api/HRRoutes/?o=<StationID>&d=<StationID>&lang=E`.
Station IDs are the `Station ID` column of the open-data `mtr_lines_and_stations.csv`.

**Measured** response, Central (1) → Chai Wan (37):

```
routes[0].time = 25, walkingTime = 0, interchangeStationsNo = 0
path: CEN 0 → ADM 3 → WAC 5 → CAB 7 → TIH 9 → FOH 11 → NOP 13 → QUB 15
      → TAK 17 → SWH 18 → SKW 20 → HFC 22 → CHW 25   (cumulative minutes, every station)
firstTrain 06:07, lastTrain 00:58  (scheduled platform departure)
```

Central (1) → Tiu Keng Leng (49) returns three alternatives (Po Lam is ID 52):

| Route | Time | Interchange walking | Path |
|---|---|---|---|
| 1 | 24 min | 2 min | ISL → interchange at North Point platform 3 → TKL |
| 2 | 41 min | 1 min | TWL → Mong Kok → KTL |
| 3 | 45 min | 7 min | TWL → Admiralty → EAL → Kowloon Tong → KTL |

Each route also carries platform numbers, "towards" terminals and fares by ticket type.

What this gives:
- **Every edge's run time**, from ~20 end-to-end queries (one per line and branch per
  direction). The cumulative values keep rounding error from compounding.
- **Interchange walking minutes** per station pair.
- **First and last train per OD.**

Caveats:
- Per its own T&C the estimate is "based on data from the weekday morning traffic hour" and
  "may take into account waiting time". Measured: CEN→ADM reads 3 min where adjacent stops
  elsewhere read 2, which looks like boarding or wait padding on the first hop.
- It is **not an open-data API**. It is the website's backend, undocumented, with no stated
  rate limit or reuse licence. A one-off crawl of a few hundred calls is light, but read the
  MTR website terms first (the site was in maintenance mode when this was checked, so the
  terms page couldn't be read).

### 1.3 First/last train pages and the Light Rail schedule

- Heavy rail, per station:
  `service_hours_search.php?query_type=search&station=<ID>`. **Measured:** station opening
  hours plus first and last train per platform direction (e.g. Admiralty `0611 / 0105`,
  `0608 / 0057`, …). Destination labels are images, so they need mapping by order. The page
  also carries dead commented-out blocks ("West Rail Line") that a parser must skip.
- **Light Rail full per-stop table:** `schedule_index.html`. **Measured:** first and last
  train at *every stop* in both directions for all 11 routes. For example, 505 leaves Sam
  Shing 05:30 and reaches Kei Lun 05:55, which gives scheduled stop-to-stop times at
  1-minute resolution.
- **Airport Express:** a full timetable page (weekday and weekend PDFs, "effective from
  13 Sep 2026") plus official journey times, e.g. Hong Kong–Airport 24 min, Kowloon 22,
  Tsing Yi 14, Airport–AsiaWorld-Expo 2.

### 1.4 Next Train API (official open data, real-time)

`https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=<L>&sta=<S>&lang=EN|TC`.
Data dictionary v1.7, 13 Mar 2025.

- Covers all ten heavy-rail lines: AEL, TCL, TML, TKL, EAL, SIL, TWL, ISL, KTL, DRL.
  Light Rail has a separate realtime feed.
- Returns the **4 upcoming trains** per `UP`/`DOWN` with `seq`, `dest`, `plat` and `time`,
  plus top-level `status`, `message`, `curr_time`, `sys_time` and `isdelay`. East Rail adds
  `timetype` (A = arrival, D = departure) and `route` (`"RAC"` = via Racecourse).
- `ttnt`, `valid` and `source` are documented as **dummy fields**.
- **Measured precision:** `time` is always `curr_time` + whole minutes (e.g. 06:29:43 →
  06:31:43, 06:40:43), so the resolution is one minute. Responses carry
  `Access-Control-Allow-Origin: *`.
- There are no train IDs, so run times can only be inferred statistically (same
  destination, arrival offsets at consecutive stations). That is what §2 does at scale.
- Before service starts it returns the planned first departures. **Measured** at 05:52:
  TKO's first trains at 06:17, 06:21, 06:25 and 06:31.

---

## 2. The ETA observatory that already exists

`HK-Bus-ETA/hk-bus-time-between-stops` (GPL-3.0, last pushed 2026-12-04) runs 24/7. It takes
ETA differences between consecutive stops on the official ETA APIs, MTR included, averages
them over time, and publishes hourly to `timeinterval.hkbuseta.com`:

- `times/all.json`: **measured** 1.2 MB, 15,565 origins, 27,499 stop pairs. That is 15,134
  bus-stop origins plus 431 MTR and Light Rail ones.
- **Measured** Island Line: adjacent hops 83–147 s. KET→CHW sums to **28.4 min** and
  CEN→CHW to **21.9 min**, against the planner's 25 min for CEN→CHW, which includes padding
  (§1.2).
- `times_hourly/<weekday>/<hour>/all.json` (hour zero-padded) exists but is **noisy**.
  **Measured** Monday 18:00 CEN→ADM = 20.6 s, which is physically impossible: an ETA-refresh
  artefact at peak. Use the all-time mean for rail; treat hourly bus values as a prior, not
  a fact.
- Licence: GPL-3.0 on the repo. Whether that binds averaged travel-time *facts* is unclear;
  Umbra is MIT. The clean path is to **use it to validate, and run our own observatory on
  the official Next Train API for anything we publish** (§4).

This is also the **bus** answer. The government GTFS times only the first and last stop of
each trip (parity doc §2.2), and this dataset measures the middle.

---

## 3. Hong Kong Community GTFS (already includes MTR)

`wheelstransit/hongkong-community-gtfs`: MIT code, output data under ODbL, hosted at
`feed.justusewheels.com/hk.gtfs.zip`. **Measured** build: `feed_version 20261204`, 19.2 MB.

| What it contains (measured) | Value |
|---|---|
| Agencies | KMB, CTB, GMB, NLB, MTR Bus, Ferry, **MTR Rail (`MTRR`)**, **Light Rail (`LR`)** |
| Routes | 1,605: KMB 771, GMB 396, CTB 309, ferry 58, NLB 36, MTR Bus 14, **LR 11**, **MTR 10** |
| MTR trip patterns | **26**, incl. branches: EAL main and EAL-LMC, TKL trunk, TKL-LHP peak-only, TKL-TKS shuttle |
| `shapes.txt` | 61.7 MB, map-matched with pfaedle |
| `pathways.txt` | 1,731, incl. **1,341 platform→exit walks** with length and time |
| MTR entrances | 586 |

### 3.1 Where its MTR numbers come from (read from source)

- Station coordinates from `wheelstransit/mtr-platform-exits-crawler` (Unlicense), which
  crawls "CSDI's 3D Pedestrian Route Search" for platform→exit and platform→platform walks.
  Gaps fall back to a 60 s dummy.
- **Run times** from §2 (`hk-bus-time-between-stops` `all.json`), with a median fallback.
  Measured result: ISL-UT 27:32 end to end.
- **Headways** scraped from §1.1, but only the weekday AM-peak and non-peak columns. These
  are mapped onto hand-coded slices: 05:30–07 at 360 s, 07–10 at peak, 10–17 at non-peak,
  17–20 at peak, 20–23 at non-peak, 23–25 at 600 s. TKO branches are hand-coded.
  **Measured** ISL: 198 s peak, 375 s off-peak.

### 3.2 Limits

- **Saturday and Sunday/holiday columns are ignored.** All MTR trips share one every-day
  calendar (its id, inherited from a calendar merge, reads `CTB-388-outbound-NEVER`, but the
  calendar is Mon–Sun 2023–2099). Weekend MTR looks like a weekday.
- One frequency trip per direction per branch. No per-trip timetable, but nobody has one.
- Its rail run times inherit the GPL question in §2.

Verdict: a good bootstrap and test oracle, and its platform→exit pathways are directly
valuable for the exit picker. But Umbra can do better on headways (all five official
columns) and on provenance (official run times).

---

## 4. Recommended MTR build for Umbra

All of it fits the existing transit shard contract (`TransitEdge.medianSec`, `TransitHeadway`
per `dayType` and hour, `StopNode.changeSec`, entrances). Nothing in the client has to know
the MTR is synthesised. The manifest `notes` say so, the same way the NYC notes say "bus
times are scheduled, not traffic".

1. **Topology.** Lines, branches and station order come from `mtr_lines_and_stations.csv`;
   coordinates, doors and structure from OSM stop areas. All 10 MTR lines are `route=subway`
   relations, and 651 of 661 entrances sit in stop areas (parity doc §2.1).
   `entrances.ts` and `structure.ts` run unchanged.
2. **Run times.** A one-off crawl of the planner's end-to-end paths, about 20 queries,
   gives per-hop minutes. Strip the first-hop padding by calibrating against the observatory
   mean (§2), or against our own observatory (step 6). Store the provenance per edge.
3. **Headways.** Parse §1.1 into `weekday`/`saturday`/`sunday` × hour. "Peak" means
   07:00–10:00 and 17:00–20:00, as documented in the manifest, with a range's midpoint as the
   headway. Use the footnote maxima (12/21/25 min) for early and late hours. Encode branch
   splits (EAL Lo Wu/LMC, TKO LOHAS 07:00–10:15, TCL HOK–TSY short-workings) as separate
   patterns.
4. **Service span.** First and last trains per station and direction from §1.3, or from the
   planner's `firstTrain`/`lastTrain`. That is the honest way to answer "is the MTR still
   running at 00:50?"
5. **Interchanges.** `changeSec` comes from the planner's interchange `walkingTime`
   (e.g. North Point 2 min, Admiralty ISL→EAL 7 min on route 3). Cross-platform pairs such as
   Mong Kok/Prince Edward TWL↔KTL, Lai King TWL↔TCL and Tiu Keng Leng KTL↔TKO read near
   zero, which matches NYC's 0-second cross-platform handling.
6. **Our own observatory (optional, clean licence).** A Cloudflare Cron Worker polls Next
   Train for ~95 line-station pairs once a minute (≈137k requests/day, inside the Workers
   free tier if batched) and appends compact NDJSON to a private R2 prefix. After 1–2 weeks
   it yields per-hour run times and *observed* headways for every day type, from official
   open data under data.gov.hk terms. Check the API's fair-use expectations first.
7. **Light Rail.** Use `light_rail_routes_and_stops.csv` with the per-stop first/last table
   (§1.3), which gives the run times directly, and headways from §1.1. LR is at grade, has
   canopied platforms, and its waits are exposed. `TRAIN_SUN_EXPOSURE.light_rail` already
   models the ride.
8. **Live layer.** Where the trip is "now", the client can price the first wait from Next
   Train directly. It is CORS-open, so no proxy is needed. The NYC pipeline scoped GTFS-RT
   out; in HK the live wait costs one fetch.

### 4.1 Buses and minibuses

The government TD GTFS gives frequencies (93% of trips) and end-to-end trip times. For the
per-edge split, use the observatory mean from §2 as the shape of the trip, scaled to the
TD end-to-end time, with TD route geometry for distance. The community feed's pfaedle shapes
are the drawing fallback. Both sources should be cited in the manifest notes.

---

## 4.2 Live data: what exists, compared with the MTA

| Signal | Source | Official? | Browser-callable? | Measured |
|---|---|---|---|---|
| Next 4 trains per platform direction, `isdelay`, `status`/`message` | Next Train API | yes (data.gov.hk) | yes, CORS `*` | 1-min precision, no train IDs |
| Line status green/yellow/red/grey | `tnews.mtr.com.hk/alert/ryg_line_status.xml` | undocumented | **no**: no CORS header, so it needs our proxy | `refreshInterval` 180000 ms; all lines green when checked |
| Disruption notices | `tnews.mtr.com.hk/alert/alert.json` | undocumented | no | `{"data": []}` when checked, so the shape during an incident is **unverified** |
| Delay certificates issued | `tnews.mtr.com.hk/alert/latecert.json` | undocumented | no | `{"latecerts": []}` |
| Road incidents + transport arrangements | TD Special Traffic News XML (`resource.data.one.gov.hk/td/en/specialtrafficnews.xml`) | yes | yes, CORS `*` | bilingual free text, not keyed to lines or routes |
| Bus ETAs | KMB / CTB / GMB / NLB / MTR Bus ETA APIs | yes | yes (KMB CORS `*`) | KMB 1A: 57 of 207 ETAs marked `"Scheduled Bus"` (timetable, not tracked) |

What the MTA has that MTR doesn't: GTFS-RT TripUpdates with trip IDs (follow one train down
the line), and structured service alerts keyed to route and stop. MTR's live layer can say
"your next train at this platform is in N minutes" and "this line is yellow". It cannot say
"the train you're on will reach X at 14:07".

### 4.3 Following a train without IDs (measured)

Snapshot of all 17 Island Line stations, fired in parallel, Sat 2026-12-05 06:46 HKT,
headway ~5–6 min. Each station lists 4 trains per direction, which covers ~20 min ahead at
this headway and ~8 min at a 1.9-min peak headway. Linking each train to the next station's
earliest train 0–4 min later reconstructs trains cleanly:

```
KET06:51 → HKU06:53 → SYP06:54 → SHW06:57 → CEN06:58 → ADM07:00 → WAC07:02 → CAB07:04
         → TIH07:06 → FOH07:08 → NOP07:10 → QUB07:12 → (beyond QUB's 4-train window)
```

A second snapshot 60 s later moved North Point's predictions one minute earlier
(06:52 → 06:51), so the times are live estimates, not a fixed timetable.

Limits: at peak headways (1.9 min) the matching window and the gap between trains are about
the same size, so links get ambiguous. The 4-train window also stops a chain after
~8–20 minutes. For a route estimate, rather than tracking trains, read each boarding and
interchange station's own list. Only the riding legs then use averaged run times, and those
are the stable part underground.

## 5. Answer in one line

There is no published MTR timetable file, but MTR publishes every number one is built from:
headways by day type, per-station run times through its planner, first and last trains, and
interchange walks, plus a real-time API. A community GTFS has already stitched a version
together. Umbra's MTR can be built from official figures, with better weekend fidelity than
the community feed, in one transit-prep checkpoint.

## Sources

- MTR Average Train Frequency: <https://www.mtr.com.hk/en/customer/services/train_service_index.html>
- MTR Airport Express timetable: <https://www.mtr.com.hk/en/customer/services/timetable_index.html>
- MTR Light Rail schedule: <https://www.mtr.com.hk/en/customer/services/schedule_index.html>
- MTR station service hours search: <https://www.mtr.com.hk/en/customer/services/service_hours_search.php>
- MTR Trip Planner (web): <https://www.mtr.com.hk/mtrmobile/en/transport/trip-planner>
- Next Train data dictionary v1.7: <https://opendata.mtr.com.hk/doc/Next_Train_DataDictionary_v1.7.pdf>;
  dataset: <https://data.gov.hk/en-data/dataset/mtr-data2-nexttrain-data>
- MTR open data (stations, LR, fares): <https://data.gov.hk/en-data/dataset/mtr-data-routes-fares-barrier-free-facilities>
- Hong Kong Community GTFS: <https://github.com/wheelstransit/hongkong-community-gtfs>, feed <https://feed.justusewheels.com/>
- MTR platform/exit crawler: <https://github.com/wheelstransit/mtr-platform-exits-crawler>
- hk-bus-time-between-stops: <https://github.com/HK-Bus-ETA/hk-bus-time-between-stops>, data <https://timeinterval.hkbuseta.com/times/all.json>
- "MTR does not publish GTFS" (independent write-up): <https://dev.to/mfarizala/how-i-built-an-end-to-end-data-engineering-pipeline-for-hong-kongs-public-transport-network-1bkl>
