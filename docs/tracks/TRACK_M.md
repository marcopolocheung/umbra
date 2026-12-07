# Track M — Reel map

> **Charter:** put the places a person has saved (to start, the owner's 115 Hong Kong places
> from 107 saved short videos) on Umbra's map as a layer they can switch on over whatever else
> is drawn, with a guidebook directory and entry beside it. One tap from any entry to
> "Directions here" turns a saved list into a shaded walk.

**Class:** Product, owner-requested. **Runs:** strictly **sequential**, one checkpoint, one PR,
each branched off `main` after the previous one merges. M2, M3 and M5 edit contested files
(`page.tsx`, `AppShell.tsx`), so no other track edits those while an M PR touching them is open.
Never touches `MapView.tsx`, `useNavigation.ts` or `useRouting.ts`.

**Design reference:** the owner settled the design over several rounds of an interactive mock
(source kept outside the repo, `~/hk-map/umbra-options/guidebook.html`). This brief is the
canonical record of what was decided; the mock is not shipped.

---

## Current state

- **Track M is complete.** M0–M6 are all built and merged with this PR (M6, #428, branch
  `feat/m6-territory-hatching`); no checkpoint remains. Merged: M0 #419, M1 #420, M2 #421, M3 #422,
  M4 #425, M5 #427. The owner asked not to wait on merges, so M6 was built off main while M5 was open.
- **M3 review debt, paid in M4's first commit:** M3 shipped without `interface-reviewer` or the cold
  verifier; both ran on main before M4. Fixed: the OpenStreetMap credit line, area-pin hairline, 44px
  spacing on an opened count (rings sized by chord), toggle alignment, threads to drawn pins, a selected
  ring, "Click" wording, reduced-motion lift, stale hover, and `uiHidden` (a pin tapped while the
  interface is hidden selects without opening the panel). Left as issues: floating controls that follow
  the UI theme vanish on the night basemap (#423, pre-M3), and the desktop focus toggle sits under the
  open sidebar (#424, pre-M3).
- **M4 decisions:** the physics is `app/lib/reelPlaces/drag.ts` (pure, tested) driven by
  `usePinPhysics` inside `ReelLayer`. Pins collide at 28px (bullet, shadow, hair), not 44px, so
  street-zoom blocks stay near their true spots; a pin displaced ≥8px shows a leader to it.
  `COIN_FRICTION` bleeds the fling for every ms the pointer sat still before release (the coin's
  80ms cutoff, made continuous). Pins are placed with `translate`; the grip swell is `scale: 1.14`.
  One drag at a time: a second finger mid-drag is ignored. Touch is untested by automation (the
  phone e2e drives a mouse at 390×844); a real-phone check is outstanding.
- **M5 decisions:** `DockablePanel` (lazy) wraps the desktop reel panel; the geometry is
  `app/lib/reelPlaces/dock.ts` (pure, tested). Docked, its separator is fixed inside the sidebar
  (whose transform makes it the containing block) and sets `AppShell`'s `sidebarWidth`, only on the
  reels tab; every other tab keeps 408px. Tearing off closes the sidebar so the map gets its room, and
  docking reopens it; the panel still replaces the sidebar, so choosing another tab hides the window,
  and the sidebar's reels tab says where the panel went and offers to dock it. The header's button
  floats/docks from the keyboard and hands focus to its counterpart; the docked header is sticky; the
  floating window keeps below the desktop search bar (88px top inset); its move and corner resize are
  pointer-only (44px grips under `pointer: coarse`). The
  window is portalled to `body` (outside the map, so the wheel never zooms it), hidden on phones and
  with `uiHidden`. Map overlays sit under the open sidebar at any width (#426, pre-M5).
- **M6 decisions:** the owner reviewed the DATA.GOV.HK terms (free reuse and redistribution with
  attribution and an indemnity, silent on adaptation) and chose to clip HAD's boundaries to the
  OpenStreetMap coastline anyway (2026-12-07); the clipped `hk-territories.json` is therefore ODbL, and
  `data/README.md` records both sources. `scripts/reelPlaces/build_territories.py` rebuilds it
  (shapely; Overpass for the coastline). The territories read by **pattern**, not colour (HK Island
  diagonals, Kowloon dots, New Territories level lines, Lantau cross-hatch, in the map's route ink at
  50%), so no reserved colour is spent. The hatching is SVG in the layer's ink layer, under every pin,
  whole below zoom 13 and faded out by 15 (`territoryOpacity`); its outlines load the first time the
  layer is drawn below street zoom. While it shows, the credit names HAD and DATA.GOV.HK. The map key
  is a "Map key" button beside the credit (phones: above it), hidden with `uiHidden`; the directory's
  territory chapters carry the same hatch.
- **Verifying on this machine:** Chromium's libraries are in `~/.local/chromium-libs` (miniconda is
  gone): `LD_LIBRARY_PATH=$HOME/.local/chromium-libs/root/usr/lib/x86_64-linux-gnu`. Shots need the
  Material Symbols font from Google Fonts, so run the shot pass outside the sandbox or icons render as
  words. Pass `&date=…&time=12:00` (or `21:00`) so day shots sit on the paper basemap. There is no
  `.env`, so `npm run dev` runs only on the fixture basemap; the smoke spec's route step can't pass
  under dev (its stubs target the production `/api/overpass` path), before or after M4, M5 and M6.
- Data exists outside the repo (`~/hk-map/src/data.json`, built 2026-12-07): 107 reels →
  115 places with category, territory, district, neighbourhood, coordinates and their
  precision, nearest MTR station, time to allow, best time, nearby saved places, reel links,
  tips and event dates. 48 coordinates were matched to a building through OpenStreetMap; the
  rest are hand estimates labelled `street` or `area`. 20 reels name no locatable place.

---

## Owner decisions (2026-12-07)

| Question | Decision |
|---|---|
| Where the data comes from | **Commit the HK list** to the repo. It becomes public; it holds place data and public video URLs only. |
| The panel | **Replaces the sidebar** and switches between **Directory** and the selected place's **Entry**. Desktop: docked in the sidebar slot with a resizable width, and can be **torn off** into a floating, resizable window and re-docked. Phones use the bottom sheet. |
| Pin look | **Guidebook** pins: a filled disc in the post type's ink, its letter, a cream ring, a 1px ink hairline and the hard offset shadow; lifts on hover. |
| Post-type colour | **Seven inks** (below), letter always shown. |
| Crowding | Below street zoom, nearby pins merge into **counts**; a count opens with **Make room** (an aligned ring, neighbours step aside). At street zoom pins are **draggable and collide**. |
| Switching it on | A square **map-control button**, remembered between visits. Pins draw over routes, waypoints and shadows. |
| Hover vs click | Hover shows a read-only preview that **vanishes as soon as the pointer leaves the dot**, even onto the preview. A click opens the Entry. No close button anywhere; Esc or tapping empty map dismisses. |
| Scrolling | The panel uses the station rail (`DirectionsScrollDecor`), not a native scrollbar. The wheel over the panel scrolls the panel, never zooms the map. |

## Design rules

- **Colour meanings stay reserved.** Sun orange, shade blue, canopy green, rain purple and
  danger red keep their meanings, so post types use seven inks chosen off those ramps, each
  with its letter so colour is never the only cue:

  | Type | Letter | Fill | Letter ink |
  |---|---|---|---|
  | Eat | E | raspberry `#a8325f` | cream |
  | Cafe & dessert | C | coffee `#6e4423` | cream |
  | Shop | S | mustard `#e2b007` | dark |
  | Sights | A | ink role | on-ink |
  | Outdoors | H | khaki `#8a8a3c` | dark |
  | Workshop | W | orchid `#d48ac4` | dark |
  | Time-limited | T | slate teal `#24625f` | cream |

  Every letter reaches 4.5:1 on its fill. Orchid sits near rain purple and khaki near canopy
  green, which is why the letter is mandatory. The values are registered as roles in
  `app/globals.css`; components never use the hex.
- **Nothing veils the map where shadows paint.** Pins are a DOM overlay, so canvas pixels,
  shadow sampling and `isBlueDominantShadowPixel` (invariant #5) are untouched. Territory
  colour-coding (M6) is engraved hatching shown only zoomed out, gone by street zoom.
- **Position precision is always stated** in the Entry: building-level (OpenStreetMap),
  street-level estimate, or neighbourhood only (drawn as a dashed ring).
- **Motion:** ink reveal on the Entry, stamp on counts opening, Umbra's coin spring on release.
  Reduced motion removes the spring, wobble and stagger; pins snap.
- **Keyboard:** pins are not in the tab order (115 stops is unusable); the Directory is the
  keyboard path and every row opens the same Entry.
- **Third parties:** the video embed loads only when the user presses "Play reel".

## Contracts

- **Data:** `app/lib/reelPlaces/data/hk-places.json`, dynamic-imported on first use. Shape:
  `{ reels: Reel[], places: Record<string, Place> }`, where a `Place` has `key, name, cat,
  hood, district, region, addr, lat, lng, prec ("exact"|"street"|"area"), geo
  ("osm"|"estimate"), mtr, mtrM, walkMin, mins, best, note, reels: number[], nearby:
  [key, metres][]`, and a `Reel` has `n, title, kind, about, url, places: string[],
  unlocated: string[], tips, until, ended`. Provenance and licences in
  `app/lib/reelPlaces/data/README.md`.
- **Hook:** `useReelPlaces()` in `app/hooks/`, composed by `page.tsx`. Owns: `on` (persisted),
  `selectedKey`, `view` (`"directory" | "entry"`), `dock` (`{mode:"docked", width} |
  {mode:"floating", rect}`, persisted), `query`, `inViewOnly`. Hover, open count and drag
  offsets are local UI state in the layer.
- **Physics:** reuse `springStep`, `rubberBand` and `COIN_FRICTION` from
  `app/lib/lineBadges.ts`; do not copy them.

## Checkpoints

### M1 — Data, pure logic, hook, tokens

No UI. `app/lib/reelPlaces/{types,categories,layout}.ts`, the JSON and its README,
`loadReelPlaces()`, `useReelPlaces`, and the ink roles in `globals.css`.

- `cluster(points, radiusPx)`: no point joins a cluster whose centre is farther than the radius.
- `ringSlots(n, gap, startBearing)`: two rings past 12; members map to slots by bearing, so a
  convex group's leaders never cross.
- `makeRoom(center, clearRadius, others)`: no neighbour is left inside the clear radius.
- `collideStep(bodies, minDist, draggedKey)`: converges to no overlap; the dragged body never
  moves.
- The hook toggles, persists under `umbra:reelLayer` / `umbra:reelPanel` and restores. ("Saved places" and `umbra:savedPlaces` already belong to SearchBar's starred search results, so this track says "reels" in code.)
- A schema test: every place has a known category and region, coordinates inside
  `CITIES.hk.bounds`, and every reel's places exist.

### M2 — Places panel in the sidebar and phone sheet

A `reels` SideNav tab with the station rail; `ReelPanel` (lazy) with a Directory |
Entry tablist. Directory: territory chapters, neighbourhood headings, rows of bullet, name, dot
leader and reel number; search; "List only what's in view". Entry: the guidebook-entry
structure of `PlaceDetail`, precision caption, facts in the numeric face, reel tabs, the
click-to-load embed, nearby links, **Directions here** (sets the destination and starts
directions) and **Add as stop** during directions. Choosing the tab never changes the phase,
so a drawn route stays. Phones show the panel in the bottom sheet. Outside Hong Kong the
directory says where the places are and offers to go there.

### M3 — Toggle and pin layer

The map-control button (`aria-pressed`, 44px, phone and desktop). `ReelLayer` (lazy) in
`mapOverlays`, re-projected on map `move`: pins with a ≥44px hit area; counts with a colour
ring below zoom 15; Make room on tap; hover preview that leaves with the pointer; click opens
the Entry; dotted threads to the selected place's multi-venue siblings; an OpenStreetMap
attribution line while on. `uiHidden` hides the panel and preview, not the pins. Adds
`e2e/reelMap.spec.ts` on the synthetic basemap.

### M4 — Street-zoom physics

At zoom ≥15: drag on a tanh rubber band (~90 px), grip swell, release on the coin spring with
fling velocity, collisions that shove neighbours. Position pins with the CSS `translate`
property, not `transform`, because `scale` multiplies a `transform` offset. A drag never opens
the Entry; a plain click does.

### M5 — Resizable, tear-off panel

`DockablePanel`: a docked right-edge handle (`role="separator"`, arrow keys, 360–640 px) that
drives an `AppShell` `sidebarWidth` prop overriding `--spacing-sidebar`; dragging the header
past the edge floats it; the window moves and resizes, clamped to the viewport; dropping near
the left edge re-docks. Width and rectangle persist. Desktop only. Geometry helpers are pure
and tested.

### M6 — Territory colour-coding and legend

District boundaries clipped to land (Hong Kong Home Affairs Department open data and the
OpenStreetMap coastline), lazy, drawn as per-territory hatching under the pins below zoom 13
and faded out by street zoom. A compact legend: inks and letters, territories, the dashed ring.

## Definition of done (every checkpoint)

`/gates` with real output, `npm run design:check`, `npm run dev` at Hong Kong (shadows render,
the slider drags, a route calculates, plus the checkpoint's own behaviour), the e2e smoke,
390×844 day and night shots in `docs/design/shots/m<N>/`, `interface-reviewer` for UI and a
cold `verifier` review. A check that was not run is named in the PR.
