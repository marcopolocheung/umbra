import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import type * as maplibregl from "maplibre-gl";
import { boxAround, fetchStationEntranceBoxes } from "../lib/overpass";
import { stayExposure } from "../lib/sunReach";
import {
  dijkstra,
  graphToGeoJSON,
  haversineMeters,
  SpatialGrid,
  connectRouteEndpoints,
  clearVirtualNodes,
  snapRouteStopsToReachableEdges,
  parallelSidewalkEdges,
  bfsReachable,
  snapToReachable,
  DEFAULT_MAX_DETOUR_FACTOR,
  DETOUR_FLAT_M,
} from "../lib/routing";
import type {
  GraphEdge,
  LatLng,
  RouteLeg,
  RouteOption,
  RoutingGraph,
  SketchPoint,
} from "../lib/routing";
import {
  recordRoutingRun,
  computeDerivedKpis,
  navigationRecordFrom,
  recordNavigationDecline,
} from "../lib/metrics";
import type { NavigationRecord, RoutingPhaseMs } from "../lib/metrics";
import { createBuildingSnapper } from "../lib/building-snap";
import type { MapBuildingQuery } from "../lib/building-snap";
import {
  findBestTrainRoute,
  matchEntranceToTrainStation,
  TRAIN_SUN_EXPOSURE,
  buildTrainDrawData,
  summarizeTrainRides,
  ENTRANCE_MATCH_MAX_M,
  MIN_TRANSIT_DISTANCE_M,
  modeExposure,
  type TrainMode,
} from "../lib/trainGraph";
import { cityAt } from "../lib/city/registry";
import { railCardLabel } from "../lib/routeLegSummary";
import { fetchBestTrainGraph } from "../lib/transit/trainGraphSource";
import {
  fetchBestRoutingGraph,
  TRANSIT_ACCESS_RADIUS_M,
} from "../lib/navigationData/routingGraphSource";
import { createNycStaticPrismProvider } from "../lib/navigationData/buildingProvider";
import { createLapTimer } from "../lib/metrics";
import type { NycStaticBuildingProvider } from "../lib/navigationData/buildingProvider";
import {
  acquireNavigationSnapshot,
  loadNavigationShadeShard,
  loadNavigationSignatureIndex,
  loadNavigationSignatureShard,
  loadShadeSlotBlocks,
  selectNavigationShards,
  zoneAround,
  type NavigationSnapshot,
} from "../lib/navigationData/remoteNavigation";
import { newNavigationPhases } from "../lib/navigationData/navigationPhases";
import {
  createShadeTableView,
  departureFromShadeTable,
  QUARANTINED_SHADE_GENERATIONS,
  shadeSlotsForDeparture,
  type ShadeTableView,
} from "../lib/navigationData/shadeTable";
import { SHADE_ZONE } from "../lib/navigationData/shadeSlots";
import { createSignatureView, type SignatureView } from "../lib/navigationData/signatureView";
import { routeStreetTypes, type StreetTypeSegment } from "../lib/navigationData/signatureRoute";
import { utcOffsetMinAt } from "../lib/timezone";
import { ensureZoneLookup, zoneAt } from "../lib/tzLookup";
import {
  sampleBuildingMaskBothSidewalks,
  computeSolarIntensity,
  pickClosestEntrance,
} from "../lib/shadowSampling";
import type { IShadowLayer } from "../lib/shadow/IShadowLayer";
import {
  LOW_CONFIDENCE,
  QUERY_PAD_M,
  bboxAroundEdges,
  bboxAroundPoint,
  createGeometryShadowField,
  edgeSampleCount,
} from "../lib/shadowField/ShadowField";
import type { EdgeShadow, ShadowField, ShadowSource } from "../lib/shadowField/ShadowField";
import {
  type NycShedProvider,
  createOverpassCanopyProvider,
  createOverpassPrismProvider,
  createRasterCanopyProvider,
  createShedProvider,
  createTilePrismProvider,
} from "../lib/shadowField/providers";
import { summarizeShadowSource } from "../lib/shadowProvenance";
import { verticalRainDirection } from "../lib/rain/direction";
import { fetchWeatherForecast } from "../services/weather";
import { MAX_STOP_PRELOADS, shelterWaitExposureFrom, waitExposureFrom } from "../lib/transitWaitExposure";
import type { BoardingSample, TransitWaitExposure } from "../lib/transitWaitExposure";
import { type RouteCalculationProgress, shouldYield } from "../lib/routeProgress";
import { partialRouteNotice, type PartialRouteInfo } from "../lib/partialRoute";
import { travelTimeSeconds } from "../lib/travelMode";
import { transitOutdoorExposure, transitRainMetrics } from "../lib/routeTradeoff";
import { transitOptionDominated } from "../lib/transit/transitGate";
import type { TravelModeId } from "../lib/travelMode";
import type { StopEntry } from "../lib/trip/types";
import type { ExposureSettings, ResolvedExposureContext } from "../lib/exposure";
import { resolveExposureContext } from "../lib/exposure";
import { computeExposureMetrics } from "../lib/exposureMetrics";
import { markExposureUpdating, refreshRouteExposure } from "../lib/routeExposureRefresh";
import { routeBounds } from "../lib/routeBounds";
import { searchParetoRoutes } from "../lib/routingWorkerClient";
import {
  RoutePlanJobCoordinator,
  type RoutePlan,
  type RoutePlanOutcome,
  type RoutePlanRequest,
  type RoutePlanTerminalResult,
} from "../lib/routePlanJob";
import {
  CANVAS_CONFIDENCE,
  ROUTE_READINESS_BUDGET_MS,
  prefersReducedMotion,
  routePlanFingerprint,
  routingEdgeBatch,
  waitForMapIdle,
} from "../lib/navigationHelpers";

/**
 * H1 traversal-time exposure: price each edge at the bucket the walker arrives
 * in rather than one frozen `dateRef.current`. The static frozen-time path
 * stays fully intact — omit `timeAware` and the search is unchanged — so H2/H4
 * can run both and compare. Flip this off to serve the static baseline.
 */
const TIME_AWARE_ROUTING = true;
/** Time discretization, the documented H1 parameter: 15-minute buckets. */
const TIME_BUCKET_MS = 15 * 60 * 1000;
/**
 * Horizon cap. A6's sweep costs ≈ one `sampleEdges` per bucket (the batch plan
 * saves 0–11%), so the bucket count multiplies sampling cost almost linearly.
 * Eight buckets cover a 2-hour walk at 15 minutes. The horizon estimate below
 * uses the straight-line distance while the search's budget uses the shortest
 * path, so it can run short on detour-heavy O-D pairs — arrivals past it
 * clamp to the last bucket, which keeps that safe but coarser (see
 * `docs/notes/time-aware-routing-h1.md`).
 */
const MAX_TIME_BUCKETS = 8;

/**
 * Whether a route calculation reads the map canvas (the invariant-#5 pixel
 * path). Never when the published shade table holds every edge: that answer
 * is geometry and must not depend on the map's zoom, viewport or basemap (H4).
 * Never for rain: the canvas paints shadow, not shelter.
 */
export function routeNeedsCanvas(c: { departureFromTable: boolean; rain: boolean; coverageConfidence: number }): boolean {
  return !c.departureFromTable && !c.rain && c.coverageConfidence < LOW_CONFIDENCE;
}

/**
 * #391: seconds of stay at each stop, positional over [A, ...via, B], from the
 * trip's dwell signature. None for an agent plan (a plan carries no dwell, so
 * the trip's stays would sit on stops the plan does not have) or when the
 * signature doesn't line up with the stops.
 */
export function stopStaysSec(dwellSignature: string, viaCount: number, fromPlan: boolean): number[] {
  if (fromPlan || viaCount === 0) return [];
  try {
    const minutes = JSON.parse(dwellSignature) as unknown;
    return Array.isArray(minutes) && minutes.length === viaCount + 2
      ? minutes.map((m) => (typeof m === "number" && m > 0 ? m * 60 : 0))
      : [];
  } catch {
    return [];
  }
}

/** The conditions a route's exposure was priced at; the refresh runs when they change. */
function exposureRefreshKey(
  time: Date,
  s: { objective: string; windSource: string; manualWind: { directionDeg: number; speedMps: number } },
): string {
  return [time.getTime(), s.objective, s.windSource, s.manualWind.directionDeg, s.manualWind.speedMps].join("|");
}

/** An opaque map-owned route identity for a C4 terminal result. */
export interface RouteReceiptMapObject {
  id: string;
  kind: "route";
  requestId: string;
  actionId: string;
  planRevision: number;
}

/**
 * The event-time seam between the navigation sub-hooks, owned by the
 * `useNavigation` facade.
 *
 * `useTrip` is constructed before `useRouting` (routing reads trip state), but
 * trip handlers cancel in-flight calculations and clear calculated routes, and
 * `useRouting` clears sketch state when a normal route lands while `useSketch`
 * is constructed after it. Neither direction can take the other as a
 * construction arg, so both read the other side lazily through this object,
 * which the facade assigns every render before any event can fire. All reads
 * are event-time; anything needed at render time (effect dependencies) travels
 * as an explicit arg instead.
 */
export interface NavSeam {
  cancelInFlightCalculation: () => void;
  setNavRoutes: React.Dispatch<React.SetStateAction<RouteOption[]>>;
  setSelectedRouteIndex: React.Dispatch<React.SetStateAction<number>>;
  setNavError: React.Dispatch<React.SetStateAction<string | null>>;
  setSketchPoints: React.Dispatch<React.SetStateAction<SketchPoint[]>>;
  setNavWarning: React.Dispatch<React.SetStateAction<string | null>>;
  setSimplifiedWaypoints: React.Dispatch<React.SetStateAction<LatLng[] | null>>;
  /**
   * The routes the panel is actually showing, which is what every index coming
   * back from the UI refers to. Deliberately not `navRoutes`: in transit mode
   * the two arrays differ, and resolving a card's index against the unfiltered
   * list silently picks a different route (#395).
   */
  visibleRoutes: RouteOption[];
}

/**
 * Whether a route belongs to the walk list or the transit list. The panel shows
 * one list at a time, so this is also what makes a card's index meaningful.
 */
/**
 * The transit modes answered separately, in the order their cards appear.
 * Subway first: it is usually both faster and shadier in Manhattan.
 */
const TRANSIT_MODES = ["subway", "bus"] as const;

export function isTransitRoute(route: RouteOption): boolean {
  return !!route.legs?.find((l: RouteLeg) => l.type === "transit");
}

export function routesForMode(
  routes: RouteOption[],
  mode: "walk" | "transit",
): RouteOption[] {
  return routes.filter((r) => (mode === "transit") === isTransitRoute(r));
}

/**
 * Everything `useRouting` reads from outside its own state. Trip pieces arrive
 * explicitly (values for the plan-revision effect, refs and setters for the
 * pipeline); sketch-owned setters arrive via the seam because `useSketch` is
 * constructed after this hook.
 */
export interface UseRoutingArgs {
  mapRef: React.MutableRefObject<maplibregl.Map | null>;
  getRouteFitPadding?: () => number | { top: number; right: number; bottom: number; left: number };
  shadowLayerRef?: React.MutableRefObject<IShadowLayer | null>;
  dateRef: React.MutableRefObject<Date>;
  /** React date state only to schedule condition refreshes; calculations still read dateRef. */
  date?: Date;
  travelModeRef: React.MutableRefObject<TravelModeId>;
  routeMode: "walk" | "transit";
  /** Rain objective active: walk/bike legs price shelter, not shadow. */
  rainMode: boolean;
  /** Shared objective and wind selection used by every rain consumer. */
  exposureSettings: ExposureSettings;
  waypointA: [number, number] | null;
  waypointB: [number, number] | null;
  additionalWaypoints: [number, number][];
  waypointARef: React.MutableRefObject<[number, number] | null>;
  waypointBRef: React.MutableRefObject<[number, number] | null>;
  /** Dwell per stop, positional — dwell edits advance the plan revision (C5). */
  dwellSignature: string;
  /**
   * Single-op whole-trip replacement for agent plans (id-preserving). Returns
   * the dwell signature of the trip it commits, which is not always all zeros
   * — `replaceStops` keeps the dwell of a stop whose coordinates did not move.
   */
  replaceAllStops: (entries: StopEntry[]) => string;
  seam: React.MutableRefObject<NavSeam>;
}

/**
 * The route-calculation pipeline, extracted from `useNavigation` (G6a).
 *
 * Owns calculated routes, the in-flight calculation (generation counter, abort
 * controller, camera flatten/restore), the geometry shadow field, and the C4/C5
 * agent plumbing (plan revisions, route-plan jobs, receipt map objects).
 */
export function useRouting({
  mapRef,
  getRouteFitPadding,
  shadowLayerRef,
  dateRef,
  date,
  travelModeRef,
  routeMode,
  rainMode,
  exposureSettings,
  waypointA,
  waypointB,
  additionalWaypoints,
  waypointARef,
  waypointBRef,
  dwellSignature,
  replaceAllStops,
  seam,
}: UseRoutingArgs) {
  const [navRoutes, setNavRoutes] = useState<RouteOption[]>([]);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);
  const [isCalculating, setIsCalculating] = useState(false);
  const [routeProgress, setRouteProgress] = useState<RouteCalculationProgress | null>(null);
  const [routePreview, setRoutePreview] = useState<GeoJSON.Feature<GeoJSON.LineString> | null>(
    null,
  );
  const [navError, setNavError] = useState<string | null>(null);
  const [routeSolarIntensity, setRouteSolarIntensity] = useState<number | null>(null);
  /** Wind (from-bearing, m/s) the last rain calculation priced, for the card to state. */
  const [routeWind, setRouteWind] = useState<{ dirDeg: number | null; windMs: number | null } | null>(null);
  const [routeExposureContext, setRouteExposureContext] = useState<ResolvedExposureContext | null>(null);
  /** Map rings of the sidewalk sheds the last calculation's field sampled. */
  const [shedRings, setShedRings] = useState<[number, number][][]>([]);
  /**
   * Street shade types (#321) for the last walk calculation: the signature view
   * over its cells and the coordinates of the nodes its routes walked. The
   * selected route's segments are derived from these below, so switching route
   * recolours without recalculating.
   */
  const [streetTypeSource, setStreetTypeSource] = useState<{
    view: SignatureView;
    coordinates: Map<number, [number, number]>;
  } | null>(null);

  // Refs for stale-closure avoidance
  // `calculateRoute` keeps a stable identity by reading volatile values through
  // refs rather than deps; the mode is one of those, and it decides which list
  // the finished route is framed against.
  const routeModeRef = useRef(routeMode);
  routeModeRef.current = routeMode;
  // Volatile across renders: `calculateRoute` keeps its identity and reads this.
  const rainModeRef = useRef(rainMode);
  rainModeRef.current = rainMode;
  // The conditions the routes on screen were priced at (see the refresh effect).
  const lastRefreshKeyRef = useRef<string | null>(null);
  // #391: the trip's stay at each stop, positional over [A, ...via, B].
  const dwellSignatureRef = useRef(dwellSignature);
  dwellSignatureRef.current = dwellSignature;
  const exposureSettingsRef = useRef(exposureSettings);
  exposureSettingsRef.current = exposureSettings;
  const calcGenRef = useRef(0);
  const calcAbortRef = useRef<AbortController | null>(null);
  const agentRouteJobsRef = useRef(new RoutePlanJobCoordinator());
  const routePlanInputVersionRef = useRef(0);
  const routePlanRevisionRef = useRef(0);
  const routePlanActionSeqRef = useRef(0);
  const routeReceiptObjectRef = useRef<RouteReceiptMapObject | null>(null);
  const pendingAgentPlanFingerprintRef = useRef<string | null>(null);
  /** The pitch to hand back to the user once a flat shadow readback is done. */
  const pitchRestoreRef = useRef<number | null>(null);

  /**
   * Shadow from building geometry, static NYC snapshot first where it is bound
   * and the current providers behind it, with canopy blended on top — OSM's
   * tagged crowns (A7) and the Meta/WRI height raster (A8d), whichever is
   * darker at a point.
   *
   * Lazily built rather than `useRef(createGeometryShadowField(...))`, whose argument
   * would be re-evaluated on every render and thrown away. `maplibregl.Map` satisfies
   * `TileMapLike` structurally, so the provider reads the live map through a getter
   * without any of it being plumbed through props.
   *
   * The static provider is long-lived but its data is not: every calculation
   * binds the route-scoped snapshot it shares with the street graph (see the
   * `bindSnapshot` call beside `fetchBestRoutingGraph`), so a pointer promotion
   * mid-calculation cannot mix generations. Unbound — or outside verified NYC
   * support, or on a static failure — it declines and the current order
   * answers exactly as before.
   *
   * The canopy lists are separate, not more entries in the first: buildings resolve
   * first-one-wins and canopy is additive on top of whichever of them answered. The
   * raster gets a third list of its own because it answers a height field rather than
   * prisms — see `canopyRasterField.ts` for why a raster is marched, not tessellated.
   * Sidewalk sheds are a fourth, additive list; like the static provider, each
   * calculation binds them to the edges of the graph it fetched.
   */
  const shadowFieldRef = useRef<ShadowField | null>(null);
  const staticBuildingsRef = useRef<NycStaticBuildingProvider | null>(null);
  const shedsRef = useRef<NycShedProvider | null>(null);
  if (!shadowFieldRef.current) {
    staticBuildingsRef.current = createNycStaticPrismProvider();
    shedsRef.current = createShedProvider();
    shadowFieldRef.current = createGeometryShadowField(
      [
        staticBuildingsRef.current,
        createTilePrismProvider(() => mapRef.current),
        createOverpassPrismProvider(),
      ],
      [createOverpassCanopyProvider()],
      [createRasterCanopyProvider()],
      [shedsRef.current],
      // The readiness cache is scoped to the static dataset generation the
      // provider is currently bound to, so a promotion never reuses a stale
      // area's cached readiness.
      { generationOf: () => staticBuildingsRef.current?.generation ?? null },
    );
  }

  const routePlanTime = dateRef.current.getTime();
  const advanceRoutePlanRevision = useCallback(() => {
    // A different plan may draw different geometry. Its predecessor must no
    // longer be focusable or presentable as the current route.
    routeReceiptObjectRef.current = null;
    const revision = ++routePlanRevisionRef.current;
    agentRouteJobsRef.current.advancePlanRevision(revision);
    return revision;
  }, []);

  // Any real route-defining edit, including the selected shadow time and
  // per-stop dwell, invalidates a job based on the older plan.
  useEffect(() => {
    const fingerprint = routePlanFingerprint(waypointA, waypointB, additionalWaypoints, dwellSignature);
    if (pendingAgentPlanFingerprintRef.current === fingerprint) {
      pendingAgentPlanFingerprintRef.current = null;
      return;
    }
    advanceRoutePlanRevision();
  }, [waypointA, waypointB, additionalWaypoints, dwellSignature, routePlanTime, advanceRoutePlanRevision]);

  /**
   * Flatten the camera before a shadow readback. Returns whether it moved, because a
   * camera that moved has to settle before the canvas is read.
   *
   * `isBlueDominantShadowPixel` calls any blue-dominant pixel shadowed, and the shadow
   * layer now paints the buildings with that same field — a shadowed wall (`#6f7f99`)
   * and a shadowed roof (`#8797b2`) both satisfy the predicate. So a tilted readback
   * puts building surfaces under the sample points and scores an occluded sidewalk
   * as shadowed (#154). Pass E already skips drawing buildings at pitch 0 *because* it
   * assumes this readback is flat (`LocalShadowAdapter.ts`, "always at pitch 0");
   * this is what makes that true. Bearing needs no such handling — `map.project`
   * is correct under rotation, and only pitch produces occlusion.
   *
   * A second calculation starting while the first is still flat must not record 0
   * as the pitch to go back to, so an already-pending restore is left alone.
   */
  const flattenForShadowReadback = useCallback((map: maplibregl.Map): boolean => {
    if (map.getPitch() === 0) return false;
    if (pitchRestoreRef.current === null) pitchRestoreRef.current = map.getPitch();
    map.jumpTo({ pitch: 0 });
    return true;
  }, []);

  /** Hand the user's tilt back. Safe to call when nothing was flattened. */
  const restorePitchAfterShadowReadback = useCallback((map: maplibregl.Map | null) => {
    const pitch = pitchRestoreRef.current;
    if (pitch === null || !map) return;
    pitchRestoreRef.current = null;
    // Tilting is the one camera move that can provoke motion sickness.
    if (prefersReducedMotion()) map.jumpTo({ pitch });
    else map.easeTo({ pitch, duration: 400 });
  }, []);

  /**
   * The per-calculation lease for the shared static building provider.
   *
   * Both route pipelines call this with the snapshot their street graph
   * loads through, before field readiness starts — see `bindSnapshot`. A
   * stable identity so the sketch pipeline can share it without re-render
   * churn.
   */
  const bindStaticSnapshot = useCallback((snapshot: NavigationSnapshot | null) => {
    staticBuildingsRef.current?.bindSnapshot(snapshot);
  }, []);

  const cancelInFlightCalculation = useCallback(() => {
    calcGenRef.current++;
    calcAbortRef.current?.abort();
    // The abandoned calculation's `finally` sees a bumped generation and leaves the
    // camera alone, so cancelling is what gives the tilt back.
    restorePitchAfterShadowReadback(mapRef.current);
    setIsCalculating(false);
    setRouteProgress(null);
    setRoutePreview(null);
  }, [mapRef, restorePitchAfterShadowReadback]);

  const fitMapToRoute = useCallback(
    (route: RouteOption) => {
      const map = mapRef.current;
      const bounds = routeBounds(route);
      if (!map || !bounds) return;

      map.fitBounds(bounds, { padding: getRouteFitPadding?.() ?? 80, maxZoom: 16, duration: 800 });
    },
    [mapRef, getRouteFitPadding],
  );

  const calculateRoute = useCallback(
    async (plan?: RoutePlan, externalSignal?: AbortSignal): Promise<RoutePlanOutcome> => {
      const rawA = plan?.from ?? waypointARef.current;
      const rawB = plan?.to ?? waypointBRef.current;
      if (!rawA || !rawB) {
        return { status: "no_plan_found", message: "Choose a start and destination first." };
      }
      const map = mapRef.current;
      if (!map) {
        setNavError("Map not ready");
        return { status: "error", message: "Map not ready" };
      }

      // Agent jobs pass their complete input directly. State updates keep the UI in
      // sync, but calculation no longer waits for React to commit them.
      if (plan) {
        replaceAllStops([
          { coord: plan.from, label: plan.fromLabel },
          ...plan.via.map((coord) => ({ coord })),
          { coord: plan.to, label: plan.toLabel },
        ]);
      }

      const snapOutsideBuilding = createBuildingSnapper(map as unknown as MapBuildingQuery);
      const a = snapOutsideBuilding(rawA);
      const b = snapOutsideBuilding(rawB);
      if (process.env.NODE_ENV !== "production") {
        if (a[0] !== rawA[0] || a[1] !== rawA[1])
          console.log(`[routing] waypoint A snapped out of building: [${rawA}] → [${a}]`);
        if (b[0] !== rawB[0] || b[1] !== rawB[1])
          console.log(`[routing] waypoint B snapped out of building: [${rawB}] → [${b}]`);
      }

      const myGen = ++calcGenRef.current;
      calcAbortRef.current?.abort();
      const calculationController = new AbortController();
      calcAbortRef.current = calculationController;
      const calcSignal = calculationController.signal;
      const cancelFromOutside = () => calculationController.abort();
      externalSignal?.addEventListener("abort", cancelFromOutside, { once: true });
      const cancelled = (): RoutePlanOutcome => ({
        status: "cancelled",
        reason: externalSignal?.aborted ? "cancelled" : "superseded",
      });
      const updateProgress = (progress: RouteCalculationProgress) => {
        if (calcGenRef.current === myGen && !calcSignal.aborted) {
          setRouteProgress(progress);
        }
      };
      const updatePreview = (coords: [number, number][]) => {
        if (calcGenRef.current !== myGen || calcSignal.aborted || coords.length < 2) return;
        setRoutePreview({
          type: "Feature",
          properties: { preview: true },
          geometry: { type: "LineString", coordinates: [...coords] },
        });
      };
      const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

      setIsCalculating(true);
      updateProgress({ message: "Preparing route area" });
      setRoutePreview(null);
      setNavError(null);
      setShedRings([]);
      setStreetTypeSource(null);

      await yieldToBrowser();

      const t0 = performance.now();
      // L0: contiguous stage split — every ms of `total` lands in one stage.
      const laps = createLapTimer(t0);
      let graphFetchMs = 0;
      const canvasReadMs = 0;
      let dedicatedMaskReadMs = 0;
      let shadowSampleMs = 0;
      let dijkstraMs = 0;
      // Phase-0 transit audit split: walk search portion + the five transit
      // phases that previously fell into `total` unmeasured. All additive —
      // `dijkstraMs` keeps its historic meaning for back-compat readers.
      let walkParetoMs = 0;
      let searchWindow: RoutingPhaseMs["searchWindow"];
      let transitFetchMs = 0;
      let trainSearchMs = 0;
      let trainSearchSubwayMs = 0;
      let trainSearchBusMs = 0;
      let entrancesMs = 0;
      let walkLegsMs = 0;
      let busWaitMs = 0;
      let transitTried = false;
      let transitStationCount: number | null = null;
      let transitLineCount: number | null = null;
      let entranceBoxCount = 0;
      let entranceCount = 0;
      let boardingStopCount = 0;
      let busPreloadCount = 0;
      // Phase-0 graph-fetch attribution split: the three pieces of the
      // `tFetch` span that gate different fix decisions. `fieldReady`
      // overlaps `staticStreets` by construction (the broad preload starts
      // beside the street fetch), so the three never add to more than
      // `graphFetch`.
      let navSnapshotMs = 0;
      let staticStreetsMs = 0;
      let fieldReadyMs = 0;
      // L2a: whether the H1 block priced from the shade table, and if not, why.
      // Null when the H1 block did not run.
      let shadeTableOutcome: NavigationRecord["shadeTable"] = null;
      let readinessAbort: AbortController | null = null;
      // Checkpoint 6: the per-calculation collector that the navigation loaders,
      // the static building provider, and SampleEdges' index build all report
      // into. Counts, bytes, durations and source labels only — never
      // coordinates — so it is the one shape recorded into routing metrics.
      const navPhases = newNavigationPhases();

      try {
        const straightLineDistM = haversineMeters(a, b);
        const basePadding = Math.max(0.005, Math.min(0.008, (straightLineDistM / 111000) * 0.3));
        const padding = basePadding;
        let routeStops: [number, number][] = [
          a,
          ...(plan?.via ?? additionalWaypoints).map((wp) => snapOutsideBuilding(wp)),
          b,
        ];
        const allLats = routeStops.map((w) => w[1]);
        const allLngs = routeStops.map((w) => w[0]);
        const south = Math.min(...allLats) - padding;
        const north = Math.max(...allLats) + padding;
        const west = Math.min(...allLngs) - padding;
        const east = Math.max(...allLngs) + padding;

        // The train graph is a network fetch the walk route does not need, so
        // it starts with the calculation and rides alongside streets, shade and
        // the search instead of after them (it was 1.6 s of a 2.3 s transit
        // stage, then ~1.3 s while it started after graphBuild). Its result is
        // awaited where it always was; a route that turns out partial simply
        // leaves it unread.
        const transitPrefetch = straightLineDistM > MIN_TRANSIT_DISTANCE_M
          ? (() => {
              const trainPadding = Math.max(padding, 0.015);
              const tTransitFetch = performance.now();
              // Started inside `then` so even a synchronous throw becomes a
              // rejection the transit branch's catch handles, as before.
              const graphPromise = Promise.resolve().then(() => fetchBestTrainGraph(
                Math.min(a[1], b[1]) - trainPadding,
                Math.min(a[0], b[0]) - trainPadding,
                Math.max(a[1], b[1]) + trainPadding,
                Math.max(a[0], b[0]) + trainPadding,
                calcSignal,
              )).then((graph) => {
                transitFetchMs += performance.now() - tTransitFetch;
                return graph;
              });
              graphPromise.catch(() => {});
              void Promise.resolve().then(ensureZoneLookup).catch(() => {});
              return graphPromise;
            })()
          : null;

        const tFetch = performance.now();
        updateProgress({ message: "Fetching walk network" });

        // One route-scoped snapshot for streets and buildings alike, acquired
        // before graph fetch and field readiness start in parallel. Both paths
        // consume this immutable pin, so a pointer promotion mid-calculation
        // cannot mix generations inside one route. Unavailable or invalid
        // means static stays unbound and both paths take their current
        // fallbacks; a caller abort still cancels the calculation.
        let navSnapshot: NavigationSnapshot | null = null;
        const tNavSnapshot = performance.now();
        try {
          navSnapshot = await acquireNavigationSnapshot({ signal: calcSignal, report: navPhases });
        } catch {
          if (calcSignal.aborted || myGen !== calcGenRef.current) return cancelled();
          if (import.meta.env.DEV) {
            console.log("[navigation] snapshot unavailable; static buildings off");
          }
        }
        navSnapshotMs = performance.now() - tNavSnapshot;
        laps.lap("setup+snapshot");
        staticBuildingsRef.current?.bindSnapshot(navSnapshot);
        // The building provider binds the same route-scoped collector beside
        // the same snapshot lease: one calculation, one phase ledger.
        staticBuildingsRef.current?.bindReport(navPhases);

        // Transit may board up to one access radius from either endpoint — the
        // candidate search reaches 1500 m and a door can stand a further
        // match box from its station — while the route-stop bbox above pads by
        // under a kilometre. Those bounded endpoint zones join the static
        // selection before enrichment, so access/egress walks route over the
        // same verified, shadow-sampled graph instead of snapping to whatever
        // reachable node happens to be nearest. Walk-only calculations (at or
        // below the transit distance gate) select exactly as before, and so
        // does every calculation with no bound snapshot: the Overpass graph
        // can never reach the zones, so neither the primary street selection
        // nor the shadow readiness area widens for them (the built tests pin
        // this — the field preloads exactly the route bbox).
        const accessZones =
          navSnapshot && straightLineDistM > 500
            ? [
                zoneAround(a[0], a[1], TRANSIT_ACCESS_RADIUS_M),
                zoneAround(b[0], b[1], TRANSIT_ACCESS_RADIUS_M),
              ]
            : [];
        const coverSouth = Math.min(south, ...accessZones.map((zone) => zone.south));
        const coverNorth = Math.max(north, ...accessZones.map((zone) => zone.north));
        const coverWest = Math.min(west, ...accessZones.map((zone) => zone.west));
        const coverEast = Math.max(east, ...accessZones.map((zone) => zone.east));

        // The area the field must be able to speak for: every node the graph fetch can
        // return, padded exactly as `sampleEdges` will pad internally. Loading one area
        // and resolving another makes a provider decline geometry it actually holds.
        const shadowBbox = bboxAroundEdges(
          [{ from: [coverWest, coverSouth], to: [coverEast, coverNorth] }],
          QUERY_PAD_M,
        )!;
        const field = shadowFieldRef.current!;

        // L2a: the precomputed shade table, when the pinned generation carries
        // one. Started here so its index + slot-block fetches overlap the graph
        // and field work; null (absent, partial, aborted, or rain) leaves the
        // H1 sweep below exactly as it was. `perBucket` maps each H1 bucket's
        // clock time to a table column, computed once for the whole route.
        const shadeTablePromise: Promise<ShadeTableView | null> = (async () => {
          if (!navSnapshot || rainModeRef.current) return null;
          if (QUARANTINED_SHADE_GENERATIONS.has(navSnapshot.generation)) return null;
          const selection = selectNavigationShards(navSnapshot.manifest, {
            south: coverSouth,
            west: coverWest,
            north: coverNorth,
            east: coverEast,
          });
          if (!selection || selection.shadeShards.length === 0) return null;
          const departure = dateRef.current;
          const utcOffsetMin = utcOffsetMinAt(SHADE_ZONE, departure);
          const { slotIndices } = shadeSlotsForDeparture(departure, MAX_TIME_BUCKETS, utcOffsetMin);
          const shards = await Promise.all(
            selection.shadeShards.map((ref) =>
              loadNavigationShadeShard(navSnapshot!, ref, { signal: calcSignal, report: navPhases }),
            ),
          );
          const blocks = await Promise.all(
            shards.map((shard) =>
              loadShadeSlotBlocks(navSnapshot!, shard, slotIndices, {
                signal: calcSignal,
                report: navPhases,
              }),
            ),
          );
          return createShadeTableView(shards.map((shard, index) => ({ shard, blocks: blocks[index] })));
        })().catch(() => null);

        // Street shade types (#321): best effort and never awaited by the route.
        // Sun routes only — a rain route optimises shelter, which types don't describe.
        const signatureViewPromise: Promise<SignatureView | null> = (async () => {
          if (!navSnapshot || rainModeRef.current || !navSnapshot.manifest.signatures) return null;
          if (QUARANTINED_SHADE_GENERATIONS.has(navSnapshot.generation)) return null;
          const selection = selectNavigationShards(navSnapshot.manifest, {
            south: coverSouth,
            west: coverWest,
            north: coverNorth,
            east: coverEast,
          });
          if (!selection || selection.shadeShards.length === 0) return null;
          const index = await loadNavigationSignatureIndex(navSnapshot, { signal: calcSignal });
          if (!index) return null;
          const cells = await Promise.all(
            selection.shadeShards.map(async (ref) => {
              const shard = await loadNavigationShadeShard(navSnapshot!, ref, { signal: calcSignal });
              const cellKey = ref.key.replace(/^shades\/|\.json$/g, "");
              const payload = await loadNavigationSignatureShard(navSnapshot!, index, cellKey, {
                signal: calcSignal,
              });
              return { shard, payload };
            }),
          );
          return createSignatureView(index, cells);
        })().catch(() => null);

        readinessAbort = new AbortController();
        const readinessSignal = AbortSignal.any([calcSignal, readinessAbort.signal]);
        const readyOptions = {
          signal: readinessSignal,
          deadlineAt: Date.now() + ROUTE_READINESS_BUDGET_MS,
        };

        // The broad route-bbox preload starts beside the street fetch instead
        // of after the edge-cell readiness — both slide under the same budget
        // and deadline so neither can outlive the calculation. L2 completion
        // (#296): a route the shade table answers needs no building geometry,
        // so the preload waits on the table (which settles well before the
        // street graph) and runs only when there is none.
        const broadPreload = shadeTablePromise.then((table) =>
          table ? undefined : field.ready(shadowBbox, readyOptions).catch(() => {}),
        );
        let graph: RoutingGraph;
        const tStaticStreets = performance.now();
        try {
          graph = await fetchBestRoutingGraph(south, west, north, east, calcSignal, {
            snapshot: navSnapshot,
            accessZones,
            report: navPhases,
          });
        } catch (error) {
          readinessAbort.abort();
          throw error;
        }
        staticStreetsMs = performance.now() - tStaticStreets;
        laps.lap("streets");
        // Enumerate as soon as the graph arrives. These exact cells, rather than the
        // graph's large enclosing rectangle, are what sampling and confidence use.
        const edgeBatch = routingEdgeBatch(graph);
        shedsRef.current?.bindEdges(edgeBatch.refs);
        const edgeRefs = edgeBatch.refs;
        const edgeKeys = edgeBatch.keys;
        const edgeDistances = edgeBatch.distances;
        const directedEdgeCount = edgeBatch.directedCount;
        // L2 completion (#296): when the table holds every edge, the departure
        // sample is its first bucket too, and nothing below needs building
        // geometry, the canvas, or the live sample. Rain and a partial table
        // take the path below unchanged.
        const shadeTable = await shadeTablePromise;
        laps.lap("shadeTableLoad");
        const departureFromTable =
          shadeTable !== null && edgeKeys.every((key) => shadeTable.covers(key));
        const tFieldReady = performance.now();
        // Readiness for the exact cells the graph actually holds, not the big
        // enclosing rectangle (A2 PR 2). The broad preload launched beside the
        // street fetch waits here; the broad `shadowBbox` load below is a
        // fallback that only runs when a subset of those cells cannot speak —
        // same deadline object, same budget, same abort wiring as before.
        let coverage = { confidence: 1 };
        if (!departureFromTable) {
          await Promise.all([
            broadPreload,
            field.readyEdges?.(edgeRefs, readyOptions).catch(() => {}),
          ]);
          coverage =
            field.coverageEdges?.(edgeRefs, dateRef.current) ??
            field.coverage(shadowBbox, dateRef.current);
          if (coverage.confidence < LOW_CONFIDENCE) {
            await field.ready(shadowBbox, readyOptions).catch(() => {});
          }
        }
        fieldReadyMs = performance.now() - tFieldReady;
        laps.lap("fieldReady");
        graphFetchMs = performance.now() - tFetch;
        if (myGen !== calcGenRef.current || calcSignal.aborted) return cancelled();

        // Does the field cover this route? Asking before touching the camera is the
        // whole point of A4b: when geometry can answer, the mid-calculation `fitBounds`
        // jump and the full-canvas readback are both pure cost. The camera work stays
        // exactly as PR #160 left it on the path that still needs pixels.
        // Rain never falls back to the renderer: the canvas paints *shadow*, and
        // reading it as shelter would invent dryness. A rain edge the field cannot
        // answer keeps its real (low) confidence and reads exposed, honestly.
        const needsCanvas = routeNeedsCanvas({
          departureFromTable,
          rain: rainModeRef.current,
          coverageConfidence: coverage.confidence,
        });

        let buildingMask: ReturnType<IShadowLayer["readBuildingShadowMask"]> = null;

        if (needsCanvas) {
          // Flatten before reading the bounds: a tilted camera sees further, so the
          // in-view test has to be asked of the camera the canvas will be read from.
          const flattened = flattenForShadowReadback(map);
          const currentBounds = map.getBounds();
          const bboxInView =
            currentBounds.getWest() <= west &&
            currentBounds.getEast() >= east &&
            currentBounds.getSouth() <= south &&
            currentBounds.getNorth() >= north;

          if (!bboxInView) {
            map.fitBounds(
              [
                [west, south],
                [east, north],
              ] as [[number, number], [number, number]],
              { padding: 50, duration: 0 },
            );
          }
          if (!bboxInView || flattened) await waitForMapIdle(map);
          laps.lap("mapIdleWait");
          if (myGen !== calcGenRef.current) return cancelled();

          const tCanvas = performance.now();
          updateProgress({ message: "Reading shadow layer" });
          buildingMask = shadowLayerRef?.current?.readBuildingShadowMask() ?? null;
          // A coverage readback is tagged by the renderer. Never let a previous
          // rain frame satisfy a solar fallback (or vice versa).
          if (buildingMask && buildingMask.objective && buildingMask.objective !== "sun") {
            buildingMask = null;
          }
          const rendererTag = shadowLayerRef?.current?.getExposureContextTag?.();
          if (
            buildingMask &&
            rendererTag &&
            buildingMask.contextRevision &&
            buildingMask.contextRevision !== rendererTag.revision
          ) {
            buildingMask = null;
          }
          dedicatedMaskReadMs = performance.now() - tCanvas;
          laps.lap("maskRead");
        }

        // Project lng/lat → CSS pixels with MapLibre's transform so shadow sampling
        // stays correct under any camera orientation. A hand-rolled web-mercator
        // formula is only valid at bearing 0 / pitch 0; the moment the user rotates
        // or tilts the map it samples the wrong pixels and the shadow % is garbage.
        const projectToScreen = (lng: number, lat: number): [number, number] => {
          const p = map.project([lng, lat]);
          return [p.x, p.y];
        };

        clearVirtualNodes(graph);
        laps.lap("other");

        if (myGen !== calcGenRef.current) return cancelled();
        await yieldToBrowser();
        laps.lap("yield");
        if (myGen !== calcGenRef.current) return cancelled();

        const tShadow = performance.now();
        const edgeShadowCache = new Map<
          string,
          { left: number; right: number; source: ShadowSource; confidence: number }
        >();

        // One canonical (low id → high id) `EdgeRef` per undirected street segment,
        // with parallel arrays for its cache key and length. The field takes the whole
        // batch at once: it partitions internally into 2 km sun cells and builds one
        // region-filtered shadow index per cell, so slicing this up here would only
        // rebuild those indices and re-triangulate every prism whose shadow straddles
        // a slice boundary.
        const rainObjective = rainModeRef.current;
        const midLat = (a[1] + b[1]) / 2;
        const midLng = (a[0] + b[0]) / 2;
        // Resolve one immutable context for this calculation. The first and last
        // trip stops anchor weather, so panning while planning cannot change it.
        let rainDirection = verticalRainDirection();
        let routeWindNow: { dirDeg: number | null; windMs: number | null } | null = null;
        let routeExposureContext: ResolvedExposureContext = resolveExposureContext(
          exposureSettingsRef.current,
          {
            time: dateRef.current,
            mapCenter: [midLng, midLat],
            tripStops: [routeStops[0], routeStops[routeStops.length - 1]],
            revision: myGen,
          },
        );
        if (rainObjective && exposureSettingsRef.current.windSource === "forecast") {
          try {
            const reference = routeExposureContext.referenceLocation;
            const hours = await fetchWeatherForecast(reference.lat, reference.lng, { signal: calcSignal });
            routeExposureContext = resolveExposureContext(
              exposureSettingsRef.current,
              {
                time: dateRef.current,
                mapCenter: [midLng, midLat],
                tripStops: [routeStops[0], routeStops[routeStops.length - 1]],
                forecast: hours,
                revision: myGen,
              },
            );
            routeWindNow = {
              dirDeg: routeExposureContext.windDirectionDeg,
              windMs: routeExposureContext.windSpeedMps,
            };
            rainDirection = routeExposureContext.direction;
          } catch {
            // No forecast: the context already carries a labeled vertical fallback.
          }
          if (myGen !== calcGenRef.current || calcSignal.aborted) return cancelled();
        } else if (rainObjective) {
          rainDirection = routeExposureContext.direction;
          routeWindNow = {
            dirDeg: routeExposureContext.windDirectionDeg,
            windMs: routeExposureContext.windSpeedMps,
          };
        }
        updateProgress({
          message: rainObjective ? "Sampling street rain shelter" : "Sampling street shadow",
          current: 0,
          total: edgeRefs.length,
        });
        laps.lap("exposureContext");
        const fieldShadow: EdgeShadow[] = edgeRefs.length === 0
          ? []
          : departureFromTable
            ? departureFromShadeTable(shadeTable!, edgeKeys, dateRef.current, midLat, midLng)
            : rainObjective
              ? field.sampleRainEdges(edgeRefs, rainDirection, dateRef.current)
              : field.sampleEdges(edgeRefs, dateRef.current, navPhases);
        if (myGen !== calcGenRef.current) return cancelled();
        if (departureFromTable) {
          // Sheds are drawn, not priced, on a table route (they enter pricing
          // with L2b, #289): load them after the route rather than before it.
          const sheds = shedsRef.current;
          if (sheds) {
            void sheds.load?.(shadowBbox).then(() => {
              if (myGen !== calcGenRef.current) return;
              // `prismsFor` places the loaded permits against the bound edges,
              // which is what fills `drawnRings`.
              sheds.prismsFor(shadowBbox);
              setShedRings(sheds.drawnRings());
            });
          }
        } else {
          setShedRings(shedsRef.current?.drawnRings() ?? []);
        }

        // Per edge: trust the geometry, or fall back to pixels for that edge alone.
        // When the canvas was never read — the field covered the route — a weak edge
        // keeps the field's answer and its real confidence, and the route says so
        // rather than pretending to a certainty nothing measured.
        let canvasFallbackEdges = 0;
        let shedEdges = 0;
        const buildingProviders: Array<"tiles" | "overpass" | "nyc-static" | "dedicated-mask" | "none"> = [];
        const canopyProviders: Array<"osm" | "raster" | "both" | "none"> = [];
        let lastYield = performance.now();
        for (let i = 0; i < edgeRefs.length; i++) {
          const sample = fieldShadow[i];
          const fieldAnswered = rainObjective || sample.confidence >= LOW_CONFIDENCE || !buildingMask;
          if (fieldAnswered && sample.sheds) shedEdges++;
          if (rainObjective) {
            edgeShadowCache.set(edgeKeys[i], {
              left: sample.left,
              right: sample.right,
              source: sample.source,
              confidence: sample.confidence,
            });
            buildingProviders.push(sample.buildingSource ?? "none");
            const osmCanopy = sample.canopySources?.osm ?? false;
            const rasterCanopy = sample.canopySources?.raster ?? false;
            canopyProviders.push(
              osmCanopy && rasterCanopy
                ? "both"
                : osmCanopy
                  ? "osm"
                  : rasterCanopy
                    ? "raster"
                    : "none",
            );
          } else if (sample.confidence >= LOW_CONFIDENCE || !buildingMask) {
            edgeShadowCache.set(edgeKeys[i], {
              left: sample.left,
              right: sample.right,
              source: sample.source,
              confidence: sample.confidence,
            });
            buildingProviders.push(sample.buildingSource ?? "none");
            const osmCanopy = sample.canopySources?.osm ?? false;
            const rasterCanopy = sample.canopySources?.raster ?? false;
            canopyProviders.push(
              osmCanopy && rasterCanopy
                ? "both"
                : osmCanopy
                  ? "osm"
                  : rasterCanopy
                    ? "raster"
                    : "none",
            );
          } else {
            const pixels = sampleBuildingMaskBothSidewalks(
              projectToScreen,
              buildingMask,
              edgeRefs[i].from,
              edgeRefs[i].to,
              edgeSampleCount(edgeDistances[i]),
            );
            edgeShadowCache.set(edgeKeys[i], {
              ...pixels,
              source: "canvas",
              confidence: CANVAS_CONFIDENCE,
            });
            canvasFallbackEdges++;
            buildingProviders.push("dedicated-mask");
            canopyProviders.push("none");
          }
          const done = i + 1;
          if (shouldYield(done, edgeRefs.length, performance.now(), lastYield)) {
            updateProgress({
              message: rainObjective ? "Sampling street rain shelter" : "Sampling street shadow",
              current: done,
              total: edgeRefs.length,
            });
            laps.lap("shadowSample");
            await yieldToBrowser();
            lastYield = performance.now();
            laps.lap("yield");
            if (myGen !== calcGenRef.current) return cancelled();
          }
        }
        shadowSampleMs = performance.now() - tShadow;
        laps.lap("shadowSample");

        // H1 traversal-time exposure: one `field.sweep` prices the same batch
        // once per bucket over the walk's horizon. The bucket table is local
        // to this calculation and indexed by exactly this bucket list, and the
        // sweep ran inside the same route-scoped snapshot pin as the static
        // sample above — so no entry can be a stale answer from a different
        // geometry generation or a different bucket that happens to share
        // coordinates. Weak-confidence buckets keep the static answer the
        // gating above already chose (pixel fallbacks included, frozen in
        // time — documented in docs/notes/time-aware-routing-h1.md).
        const timeShadowByEdge = new Map<string, { left: number[]; right: number[] }>();
        let timeBucketCount = 0;
        // Via-stop legs choose their path at one instant (`dijkstra`), but
        // report it at the clock each leg actually runs at, stays included
        // (#391) — so they sweep too, over the whole trip.
        // A plan from the agent carries no stays; only the trip's own stops have them.
        const viaCount = (plan?.via ?? additionalWaypoints).length;
        const stopStays = stopStaysSec(dwellSignatureRef.current, viaCount, Boolean(plan));
        const staySec = stopStays.slice(1, -1).reduce((sum, sec) => sum + sec, 0);
        if (TIME_AWARE_ROUTING && !rainObjective && edgeRefs.length > 0) {
          const tSweep = performance.now();
          // Through every stop, not A→B: a detour via a café can be far longer.
          const throughStopsM = routeStops.slice(1).reduce((sum, stop, i) => sum + haversineMeters(routeStops[i], stop), 0);
          const horizonSec = travelTimeSeconds(
            Math.max(straightLineDistM, throughStopsM) * DEFAULT_MAX_DETOUR_FACTOR + DETOUR_FLAT_M * (viaCount + 1),
            travelModeRef.current,
          ) + staySec;
          timeBucketCount = Math.max(
            1,
            Math.min(MAX_TIME_BUCKETS, Math.ceil((horizonSec * 1000) / TIME_BUCKET_MS)),
          );
          const startMs = dateRef.current.getTime();
          const bucketDates = Array.from(
            { length: timeBucketCount },
            (_, b) => new Date(startMs + b * TIME_BUCKET_MS),
          );
          // L2a: prefer the precomputed table. It answers only for segments it
          // holds and slots whose blocks arrived; anything missing falls back to
          // the static sample, exactly like a low-confidence sweep answer does.
          // When the table does not cover the whole route the sweep runs as
          // before, so a partial table never changes an answer for the worse.
          const useTable = departureFromTable;
          shadeTableOutcome = useTable ? "used" : shadeTable === null ? "unavailable" : "coverage-miss";
          const shadeBuckets = useTable
            ? shadeSlotsForDeparture(
                dateRef.current,
                timeBucketCount,
                utcOffsetMinAt(SHADE_ZONE, dateRef.current),
              ).perBucket
            : null;
          const sweep = useTable ? null : field.sweep(edgeRefs, bucketDates);
          for (let i = 0; i < edgeRefs.length; i++) {
            const key = edgeKeys[i];
            const fallback = edgeShadowCache.get(key);
            const left: number[] = [];
            const right: number[] = [];
            for (let b = 0; b < timeBucketCount; b++) {
              if (useTable) {
                const fromTable = shadeTable!.shadowFor(key, shadeBuckets![b]);
                left.push(fromTable ? fromTable.left : (fallback?.left ?? 0));
                right.push(fromTable ? fromTable.right : (fallback?.right ?? 0));
                continue;
              }
              const sample = sweep![b]?.[i];
              const trusted =
                sample != null && (sample.confidence >= LOW_CONFIDENCE || !buildingMask);
              left.push(trusted ? sample!.left : (fallback?.left ?? 0));
              right.push(trusted ? sample!.right : (fallback?.right ?? 0));
            }
            timeShadowByEdge.set(key, { left, right });
          }
          // The sweep is sampling cost — fold it into the ledger's shadowSample
          // phase rather than inventing a new metrics key mid-checkpoint.
          shadowSampleMs += performance.now() - tSweep;
          laps.lap("sweep");
        }

        const shareOf = <T>(values: T[], value: T) =>
          edgeRefs.length === 0
            ? 0
            : values.filter((entry) => entry === value).length / edgeRefs.length;

        const tDijkstra = performance.now();
        updateProgress({ message: "Building shadow-aware graph" });
        const routingAdj = new Map<number, GraphEdge[]>();
        const ensureRA = (id: number) => {
          if (!routingAdj.has(id)) routingAdj.set(id, []);
        };

        for (const [fromId, edges] of graph.adj) {
          if (fromId < 0) continue;
          ensureRA(fromId);
          for (const edge of edges) {
            if (edge.toId < 0) continue;
            if (!graph.nodes.has(edge.toId)) continue;
            const lo = Math.min(fromId, edge.toId);
            const hi = Math.max(fromId, edge.toId);
            const { left, right } = edgeShadowCache.get(`${lo},${hi}`) ?? { left: 0, right: 0 };
            // The sweep answers in the canonical (lo→hi) direction, exactly
            // like the static sample above — so the same canonical flip
            // `parallelSidewalkEdges` applies to left/right picks each side's
            // bucket array here.
            const timeEntry = timeShadowByEdge.get(`${lo},${hi}`);
            const isCanonical = fromId < edge.toId;
            const sidewalkEdges = parallelSidewalkEdges(
              fromId,
              edge,
              left,
              right,
              rainObjective ? "rain" : "sun",
            ).map((sidewalk) => ({
              ...sidewalk,
              ...(timeEntry && !rainObjective
                ? {
                    timeShadow:
                      sidewalk.side === "left"
                        ? isCanonical
                          ? timeEntry.left
                          : timeEntry.right
                        : isCanonical
                          ? timeEntry.right
                          : timeEntry.left,
                  }
                : {}),
              ...(rainObjective
                ? { shelterConfidence: edgeShadowCache.get(`${lo},${hi}`)?.confidence ?? 0 }
                : { exposureConfidence: edgeShadowCache.get(`${lo},${hi}`)?.confidence ?? 0 }),
            }));
            routingAdj.get(fromId)!.push(...sidewalkEdges);
          }
        }
        const routingGraph: RoutingGraph = { nodes: graph.nodes, adj: routingAdj };
        const spatialGrid = new SpatialGrid(routingGraph.nodes);

        /**
         * Length of the segment between two consecutive nodes on a chosen path.
         *
         * Both sidewalk edges of a segment carry the same `distanceM`, so the first
         * match is the answer. Checking the reverse direction covers the virtual snap
         * edges, which are wired one way into their host segment.
         */
        const edgeDistanceFor = (from: number, to: number): number => {
          const forward = routingAdj.get(from)?.find((e) => e.toId === to);
          if (forward) return forward.distanceM;
          return routingAdj.get(to)?.find((e) => e.toId === from)?.distanceM ?? 0;
        };

        laps.lap("graphBuild");
        updateProgress({ message: "Snapping stops to walkable streets" });
        const MAX_SNAP_DIST_M = 100;
        const snapStops = (stops: [number, number][]) =>
          snapRouteStopsToReachableEdges(stops, routingGraph, {
            maxSnapDistanceM: MAX_SNAP_DIST_M,
            // Snap onto edges the selected mode can actually leave: a bike stop
            // snapped to a bicycle=no edge strands the search on a virtual node
            // with no legal exit.
            travelMode: travelModeRef.current,
            describeStop: (index, total) => {
              if (index === 0) return "the start point";
              if (index === total - 1) return "the destination";
              return `stop ${index + 1}`;
            },
          });
        let snappedStops: ReturnType<typeof snapRouteStopsToReachableEdges>;
        let forcedPartial: PartialRouteInfo | null = null;
        try {
          snappedStops = snapStops(routeStops);
        } catch (fullRouteError) {
          // Keep a connected prefix when a later multi-stop leg cannot be reached.
          const originalStops = routeStops;
          let prefixResult: ReturnType<typeof snapRouteStopsToReachableEdges> | null = null;
          for (let prefixLength = originalStops.length - 1; prefixLength >= 2; prefixLength--) {
            clearVirtualNodes(routingGraph);
            try {
              prefixResult = snapStops(originalStops.slice(0, prefixLength));
              routeStops = originalStops.slice(0, prefixLength);
              forcedPartial = {
                completedLegs: prefixLength - 1,
                failedLeg: prefixLength,
                totalLegs: originalStops.length - 1,
              };
              break;
            } catch {
              // Try a shorter prefix; its completed legs are still valuable.
            }
          }
          if (!prefixResult) throw fullRouteError;
          snappedStops = prefixResult;
        }
        const effectiveStartId = snappedStops.ids[0];
        const effectiveEndId = snappedStops.ids[snappedStops.ids.length - 1];
        if (process.env.NODE_ENV !== "production") {
          snappedStops.ids.forEach((id, i) => {
            const sn = routingGraph.nodes.get(id);
            if (!sn) return;
            console.log(
              `[routing] stop ${i + 1} [${routeStops[i]}] snapped to connected road at ` +
                `[${sn.lon},${sn.lat}] (${haversineMeters(routeStops[i], [sn.lon, sn.lat]).toFixed(1)} m)`,
            );
          });
        }

        const solarIntensity = computeSolarIntensity(dateRef.current, midLat, midLng);
        const CROSSING_PENALTY_M = 15;
        const travelMode = travelModeRef.current;
        const opts = {
          crossingPenaltyM: CROSSING_PENALTY_M,
          // L4 (#270): the shortest / balanced / least-sun routes from a ladder
          // of single-label searches instead of the capped Pareto front. On 10
          // real routes it keeps the same shortest, finds equal-or-less sun on
          // every one, and runs in 0.3–1.5 s where the front took 0.5–11 s
          // (route-latency.md, "L4"). Sun only; rain keeps the front.
          searchStrategy: "direct" as const,
          solarIntensity,
          straightLineDistM,
          travelMode,
          objective: rainObjective ? "rain" as const : "sun" as const,
          // H1: the bucket horizon this calculation swept (0 = static run).
          ...(timeBucketCount > 0
            ? { timeAware: { bucketMs: TIME_BUCKET_MS, bucketCount: timeBucketCount } }
            : {}),
        };
        // Station access is pedestrian even on a bike journey (mixed-mode is E6).
        const walkOpts = { ...opts, travelMode: "walk" as TravelModeId };

        let options: RouteOption[];

        if ((plan?.via ?? additionalWaypoints).length === 0) {
          updateProgress({ message: "Finding route choices" });
          laps.lap("snap");
          // L3c: end the graph-build/snap task here so the pack doesn't extend it.
          await yieldToBrowser();
          laps.lap("yield");
          if (myGen !== calcGenRef.current || calcSignal.aborted) return cancelled();
          const tPareto = performance.now();
          // L3c: the search runs in the routing worker; only the pack is main-thread work.
          const paretoResults = await searchParetoRoutes(routingGraph, effectiveStartId, effectiveEndId, opts, {
            signal: calcSignal,
            onPacked: () => laps.lap("searchPack"),
          });
          searchWindow = { start: tPareto, end: performance.now() };
          walkParetoMs += performance.now() - tPareto;
          dijkstraMs = performance.now() - tDijkstra;
          laps.lap("search");
          if (myGen !== calcGenRef.current || calcSignal.aborted) return cancelled();

          // Results are ordered [shortest, balanced, most exposed] with duplicate
          // paths removed — when only 2 remain, the second is always the exposed
          // end of the Pareto front, not "Balanced".
          const ROUTE_LABELS = rainObjective
            ? paretoResults.length === 2
              ? ["Shortest", "Driest"]
              : ["Shortest", "Balanced", "Driest"]
            : paretoResults.length === 2
              ? ["Shortest", "Most shadowed"]
              : ["Shortest", "Balanced", "Most shadowed"];
          options = paretoResults.map((result, i) => ({
            label: ROUTE_LABELS[i] ?? "Route",
            geojson: connectRouteEndpoints(graphToGeoJSON(result.nodeIds, routingGraph), a, b),
            sides: result.sides,
            nodeIds: result.nodeIds,
            distanceM: result.distanceM,
            shadowCoverage: result.shadowCoverage,
            longestContinuousShadowM: result.longestContinuousShadowM,
            longestContinuousSunM: result.longestContinuousSunM,
            shadowTransitions: result.shadowTransitions,
            detourRatio: result.detourRatio,
            turnCount: result.turnCount,
            shadowSource: summarizeShadowSource(result.nodeIds, edgeShadowCache, edgeDistanceFor),
            ...(rainObjective
              ? {
                  dryCoverage: result.dryCoverage,
                  longestContinuousWetM: result.longestContinuousWetM,
                  wetTransitions: result.wetTransitions,
                  exposureSegments: result.exposureSegments,
                  // Same summariser, same vocabulary: the sources it names —
                  // building geometry, tree canopy — describe shelter too.
                  shelterSource: summarizeShadowSource(result.nodeIds, edgeShadowCache, edgeDistanceFor),
                }
              : {}),
            sampledEdges: result.sampledEdges,
            travelMode,
            totalTimeSec: travelTimeSeconds(result.distanceM, travelMode),
            surfaceMetresM: result.surfaceMetresM,
            // H2: exposure duration (exposedDurationSec) reported alongside
            // coverage on every route option — the objective the search just
            // optimized, not a second opinion computed later. The rain branch
            // above already sets exposureSegments and objective.
            exposure: result.exposure,
          }));
        } else {
          const nodeChain = snappedStops.ids;

          const MULTI_LABELS = rainObjective
            ? (["Shortest", "Balanced", "Driest"] as const)
            : (["Shortest", "Balanced", "Most shadowed"] as const);
          const STRENGTHS = [0, 0.5, 1.0];
          options = [];

          laps.lap("snap");
          const tParetoMulti = performance.now();
          for (let si = 0; si < STRENGTHS.length; si++) {
            const strength = STRENGTHS[si];
            let totalDist = 0;
            let totalShadowDist = 0;
            let totalDryDist = 0;
            const allCoords: [number, number][] = [];
            // `segResult` is scoped to the leg loop, but provenance is a property of the
            // whole route — so the node ids have to outlive the leg that produced them.
            const allNodeIds: number[] = [];
            const legs: RouteLeg[] = [];
            const exposureSegments: NonNullable<import("../lib/routing").RouteResult["exposureSegments"]> = [];
            const sampledEdges: NonNullable<import("../lib/routing").RouteResult["sampledEdges"]> = [];
            const surfaceMetresM: Record<string, number> = {};
            let failed = false;
            let failedLeg: number | null = null;
            // #391: the clock each leg starts at — earlier legs and stays included.
            let clockSec = 0;
            // The stays this pass actually priced; the card's duration includes them.
            let stayTotalSec = 0;
            const legClock = opts.timeAware ? { timeAware: opts.timeAware } : null;

            // A1: one progress update per strength pass. The browser yield that
            // used to sit here (and once per leg) moves to a single point after
            // the pass-batched loop: each yield hands the page a full render
            // and the renderable passes are sub-millisecond searches.
            updateProgress({
              message: "Calculating route legs",
              current: si + 1,
              total: STRENGTHS.length,
            });

            for (let seg = 0; seg < nodeChain.length - 1; seg++) {
              // A stay at the stop this leg leaves (none at A), on its shadiest sidewalk.
              const stay = seg > 0 ? (stopStays[seg] ?? 0) : 0;
              if (legClock && stay > 0) {
                for (const piece of stayExposure(routingGraph, nodeChain[seg], clockSec, stay, legClock.timeAware)) {
                  exposureSegments.push({
                    distanceM: 0,
                    durationSec: piece.durationSec,
                    protection: piece.shade,
                    confidence: 1,
                    provenance: "geometry",
                  });
                }
                clockSec += stay;
                stayTotalSec += stay;
              }
              const segResult = dijkstra(
                routingGraph,
                nodeChain[seg],
                nodeChain[seg + 1],
                strength,
                legClock ? { ...opts, reportClock: { ...legClock, startSec: clockSec } } : opts,
              );
              if (myGen !== calcGenRef.current) return cancelled();
              if (!segResult) {
                failed = true;
                failedLeg = seg + 1;
                break;
              }
              const segGeojson = connectRouteEndpoints(
                graphToGeoJSON(segResult.nodeIds, routingGraph),
                routeStops[seg],
                routeStops[seg + 1],
              );
              const legCoords = segGeojson.geometry.coordinates as [number, number][];
              const stitchedCoords = allCoords.length > 0 ? legCoords.slice(1) : legCoords;
              allCoords.push(...stitchedCoords);
              allNodeIds.push(
                ...(allNodeIds.length > 0 ? segResult.nodeIds.slice(1) : segResult.nodeIds),
              );
              legs.push({
                type: "walk",
                geojson: segGeojson,
                objective: routeExposureContext.objective,
                evaluatedContext: routeExposureContext,
                distanceM: segResult.distanceM,
                shadowCoverage: segResult.shadowCoverage,
                ...(rainObjective
                  ? { shelterCoverage: segResult.exposure?.shelteredDistancePct ?? segResult.dryCoverage }
                  : {}),
                exposure: segResult.exposure,
                exposureSegments: segResult.exposureSegments,
                sampledEdges: segResult.sampledEdges,
              });
              if (segResult.endClockSec != null) clockSec = segResult.endClockSec;
              totalDist += segResult.distanceM;
              totalShadowDist += segResult.distanceM * segResult.shadowCoverage;
              totalDryDist += segResult.distanceM * (segResult.dryCoverage ?? 0);
              if (segResult.exposureSegments) {
                exposureSegments.push(...segResult.exposureSegments);
              }
              if (segResult.sampledEdges) sampledEdges.push(...segResult.sampledEdges);
              for (const [surface, metres] of Object.entries(segResult.surfaceMetresM)) {
                surfaceMetresM[surface] = (surfaceMetresM[surface] ?? 0) + metres;
              }
              if (si === 0) updatePreview(allCoords);
            }

            if (failed) {
              if (failedLeg != null && allCoords.length >= 2 && totalDist > 0) {
                const shadowCov = totalShadowDist / totalDist;
                options.push({
                  label: `${MULTI_LABELS[si] ?? "Route"} (partial)`,
                  geojson: {
                    type: "Feature",
                    properties: {},
                    geometry: { type: "LineString", coordinates: allCoords },
                  },
                  distanceM: totalDist,
                  shadowCoverage: shadowCov,
                  longestContinuousShadowM: 0,
                  longestContinuousSunM: 0,
                  shadowTransitions: 0,
                  detourRatio: 1.0,
                  turnCount: 0,
                  legs,
                  shadowSource: summarizeShadowSource(allNodeIds, edgeShadowCache, edgeDistanceFor),
                  ...(rainObjective
                    ? {
                        dryCoverage: totalDist > 0 ? totalDryDist / totalDist : 0,
                        longestContinuousWetM: 0,
                        wetTransitions: 0,
                        shelterSource: summarizeShadowSource(allNodeIds, edgeShadowCache, edgeDistanceFor),
                      }
                    : {}),
                  exposure: computeExposureMetrics(routeExposureContext.objective, exposureSegments),
                  exposureSegments,
                  sampledEdges,
                  travelMode,
                  totalTimeSec: travelTimeSeconds(totalDist, travelMode) + stayTotalSec,
                  surfaceMetresM: { ...surfaceMetresM },
                  partial: {
                    completedLegs: failedLeg - 1,
                    failedLeg,
                    totalLegs: nodeChain.length - 1,
                  },
                });
              }
              continue;
            }
            if (allCoords.length < 2) continue;

            const shadowCov = totalDist > 0 ? totalShadowDist / totalDist : 0;
            options.push({
              label: forcedPartial
                ? `${MULTI_LABELS[si] ?? "Route"} (partial)`
                : (MULTI_LABELS[si] ?? "Route"),
              geojson: connectRouteEndpoints(
                {
                  type: "Feature",
                  properties: {},
                  geometry: { type: "LineString", coordinates: allCoords },
                },
                a,
                routeStops[routeStops.length - 1],
              ),
              distanceM: totalDist,
              shadowCoverage: shadowCov,
              longestContinuousShadowM: 0,
              longestContinuousSunM: 0,
              shadowTransitions: 0,
              detourRatio: 1.0,
              turnCount: 0,
              legs,
              shadowSource: summarizeShadowSource(allNodeIds, edgeShadowCache, edgeDistanceFor),
              ...(rainObjective
                ? {
                    dryCoverage: totalDist > 0 ? totalDryDist / totalDist : 0,
                    longestContinuousWetM: 0,
                    wetTransitions: 0,
                    shelterSource: summarizeShadowSource(allNodeIds, edgeShadowCache, edgeDistanceFor),
                  }
                : {}),
              exposure: computeExposureMetrics(routeExposureContext.objective, exposureSegments),
              exposureSegments,
              sampledEdges,
              travelMode,
              totalTimeSec: travelTimeSeconds(totalDist, travelMode) + stayTotalSec,
              surfaceMetresM: { ...surfaceMetresM },
              partial: forcedPartial ?? undefined,
            });
          }

          walkParetoMs += performance.now() - tParetoMulti;
          dijkstraMs = performance.now() - tDijkstra;
          laps.lap("search");

          // A1: the one browser yield for the whole multi-leg loop. The loop
          // itself is a few sub-millisecond searches and must not be
          // serialized against a repaint, but the pass progress and the
          // si === 0 preview updates above need one paint opportunity.
          await yieldToBrowser();
          laps.lap("yield");
          if (myGen !== calcGenRef.current) return cancelled();

          options = options.filter(
            (o, i, arr) => arr.findIndex((x) => Math.abs(x.distanceM - o.distanceM) < 1) === i,
          );
        }

        if (options.length === 0)
          throw new Error(
            "No walkable path found between the selected points. Try points on connected streets.",
          );

        // Every consumer receives the exact context that priced the route. Keep
        // the legacy solar/rain fields readable, but never let a card infer the
        // objective from whichever mode happens to be visible.
        options = options.map((option) => ({
          ...option,
          objective: routeExposureContext.objective,
          evaluatedContext: routeExposureContext,
          exposure: option.exposure
            ? { ...option.exposure, evaluatedContext: routeExposureContext }
            : undefined,
        }));

        // Train transit routing
        if (straightLineDistM <= MIN_TRANSIT_DISTANCE_M) {
          if (import.meta.env.DEV)
            console.log(
              "[transit] Skipped: straight-line distance",
              straightLineDistM.toFixed(0),
              `m <= ${MIN_TRANSIT_DISTANCE_M} m`,
            );
        }
        // Set when a transit route was found and then discarded, so the user is
        // told transit was considered rather than silently shown walking only.
        let transitNotice: string | null = null;
        laps.lap("optionAssembly");
        if (!forcedPartial && straightLineDistM > MIN_TRANSIT_DISTANCE_M) {
          transitTried = true;
          try {
            updateProgress({ message: "Checking transit option" });
            const trainGraph = await transitPrefetch!;
            if (trainGraph) {
              transitStationCount = trainGraph.stations.size;
              transitLineCount = trainGraph.lineColors.size;
            }
            if (import.meta.env.DEV)
              console.log(
                "[transit] trainGraph:",
                trainGraph
                  ? `${trainGraph.stations.size} stations, ${trainGraph.lineColors.size} lines`
                  : "null",
              );

            if (trainGraph && trainGraph.stations.size >= 2) {
              // Which hour's headway gets read is a question about where the
              // rider boards, not about the browser they planned it in — the
              // published table is a New York timetable either way. `zoneAt` is
              // synchronous but empty until its boundary set loads, and this is
              // an async pipeline, so it can simply be waited for; an unresolved
              // lookup leaves the wait unpriced rather than reading hour 0 in UTC.
              await ensureZoneLookup();
              const boardZone = zoneAt(a[1], a[0]);
              const departure = boardZone
                ? {
                    at: dateRef.current,
                    utcOffsetMin: utcOffsetMinAt(boardZone, dateRef.current),
                  }
                : {};
              if (import.meta.env.DEV)
                console.log("[transit] boarding zone:", boardZone ?? "unresolved — wait unpriced");

              // Subway and bus are answered separately, and both are offered.
              //
              // Not a presentation choice: a bus stop stands every ~200 m, so
              // the five nearest "stations" to any midtown point are all bus
              // stops within a block. One unfiltered search would take bus
              // candidates at one end and subway at the other, and since the
              // spatial stubs are refused those are disconnected components —
              // so it returns no transit route at all, not merely a worse one.

              // The walk a transit offer may not be dominated by: beyond the
              // gate below (twice the time, or the walk plus fifteen minutes),
              // an offer is suppressed instead of burying the walk cards.
              const quickestWalkSec = Math.min(
                ...routesForMode(options, "walk").map(
                  (option) =>
                    option.totalTimeSec ?? travelTimeSeconds(option.distanceM, "walk"),
                ),
              );
              for (const transitMode of TRANSIT_MODES) {
                const tModeSearch = performance.now();
                const bestTrain = findBestTrainRoute(a, b, trainGraph, 1500, 5, departure, transitMode);
                const dtModeSearch = performance.now() - tModeSearch;
                trainSearchMs += dtModeSearch;
                if (transitMode === "subway") trainSearchSubwayMs += dtModeSearch;
                else trainSearchBusMs += dtModeSearch;
                if (import.meta.env.DEV)
                  console.log(
                    `[transit] bestTrain (${transitMode}):`,
                    bestTrain
                      ? `entry=${bestTrain.entryStation.name}, exit=${bestTrain.exitStation.name}, ${bestTrain.path.stationIds.length} stations, ${bestTrain.path.segments.length} segments`
                      : "null",
                  );

                if (bestTrain) {
                  const WALK_SHADOW_STRENGTH = 0.5;

                  // Entrances are fetched here, and not before, because only now
                  // is it known which two stations matter. Asking Overpass for the
                  // whole route's bbox meant a box the size of the trip plus
                  // ~3.3 km in each direction, for doors within 400 m of two
                  // points.
                  //
                  // Only for a station that publishes no doors of its own. The
                  // NYC shards carry each station's doors as OSM groups them
                  // (#430); fetching and matching by name or nearest point is
                  // what gave the Metro-North terminal's doors to the 7.
                  const tEntrances = performance.now();
                  const endpoints = [bestTrain.entryStation, bestTrain.exitStation];
                  const entranceBoxes = endpoints
                    .filter((station) => station.entrances === undefined)
                    .map((station) => boxAround(station.lat, station.lon, ENTRANCE_MATCH_MAX_M));
                  // Bus stops have no entrance geometry in OSM and need none —
                  // the stop *is* the boarding point — so the fetch and the
                  // O(entrances x stations) match are pure waste for bus. The
                  // candidate fallback below already resolves to the stop.
                  const entranceResult =
                    transitMode === "subway" && entranceBoxes.length > 0
                      ? await fetchStationEntranceBoxes(entranceBoxes, calcSignal)
                      : { entrances: [], failed: false };
                  const { entrances } = entranceResult;
                  if (import.meta.env.DEV)
                    console.log(
                      "[transit] entrances:",
                      entrances.length,
                      `in ${entranceBoxes.length} station boxes`,
                      entranceResult.failed ? "(fetch FAILED — list is cache only)" : "",
                    );

                  // Matched against **every** station, not just the two endpoints,
                  // even though only their boxes were fetched. A door inside the
                  // entry station's box may really belong to a neighbour 200 m
                  // away; offering the full set is what lets the matcher give it
                  // to that neighbour instead of misattributing it here.
                  const stationEntrances = new Map<
                    string,
                    { lat: number; lon: number; kind?: "entrance" | "station"; exitOnly?: true }[]
                  >();
                  for (const entrance of entrances) {
                    const stationId = matchEntranceToTrainStation(entrance, trainGraph.stations);
                    if (stationId != null) {
                      if (!stationEntrances.has(stationId)) stationEntrances.set(stationId, []);
                      stationEntrances
                        .get(stationId)!
                        .push({
                          lat: entrance.lat,
                          lon: entrance.lon,
                          kind: entrance.kind,
                          ...(entrance.exitOnly ? { exitOnly: entrance.exitOnly } : {}),
                        });
                    }
                  }

                  // Published doors win over anything the matcher attributed. An
                  // empty list means OSM maps no door, so the station point is used.
                  for (const station of endpoints) {
                    if (station.entrances === undefined) continue;
                    if (station.entrances.length === 0) stationEntrances.delete(station.id);
                    else
                      stationEntrances.set(
                        station.id,
                        station.entrances.map((door) => ({ ...door, kind: "entrance" as const })),
                      );
                  }

                  // An exit-only door is a way out, never a way in.
                  const boardDoors = (stationEntrances.get(bestTrain.entryStation.id) ?? []).filter(
                    (door) => !door.exitOnly,
                  );
                  const boardCandidates =
                    boardDoors.length > 0
                      ? boardDoors
                      : [{ ...bestTrain.entryStation, kind: "station" as const }];
                  const boardEntrance = pickClosestEntrance(
                    a,
                    bestTrain.entryStation,
                    boardCandidates,
                    haversineMeters,
                  );

                  const alightCandidates = stationEntrances.get(bestTrain.exitStation.id) ?? [
                    { ...bestTrain.exitStation, kind: "station" },
                  ];
                  const alightEntrance = pickClosestEntrance(
                    b,
                    bestTrain.exitStation,
                    alightCandidates,
                    haversineMeters,
                  );
                  entrancesMs += performance.now() - tEntrances;
                  entranceBoxCount += entranceBoxes.length;
                  entranceCount += entrances.length;

                  // Snap to somewhere the walker can actually reach. A station
                  // centroid, and sometimes a real entrance, sits on a fragment of
                  // the pedestrian graph that connects to nothing — station
                  // interiors and service stubs are their own islands. Nearest-node
                  // snapping lands there, the walk leg fails, and the whole transit
                  // option is dropped for a reason nobody can see.
                  //
                  // The walking route from A to B already succeeded, so both ends
                  // share one component; computing it from the start covers the
                  // alight snap too. `walkOpts` pins travel mode to walk, and walk
                  // prohibits no edge, so this set is exactly what dijkstra can
                  // traverse.
                  const tWalkLegs = performance.now();
                  const walkableFromStart = bfsReachable(routingGraph, effectiveStartId, "walk");
                  const boardNodeId = snapToReachable(
                    [boardEntrance.lon, boardEntrance.lat],
                    routingGraph,
                    walkableFromStart,
                    spatialGrid,
                  );
                  const walkA = dijkstra(
                    routingGraph,
                    effectiveStartId,
                    boardNodeId,
                    WALK_SHADOW_STRENGTH,
                    walkOpts,
                  );
                  if (import.meta.env.DEV)
                    console.log(
                      "[transit] walkA:",
                      walkA ? `${walkA.distanceM.toFixed(0)}m` : "null",
                      "boardNodeId:",
                      boardNodeId,
                    );

                  const alightNodeId = snapToReachable(
                    [alightEntrance.lon, alightEntrance.lat],
                    routingGraph,
                    walkableFromStart,
                    spatialGrid,
                  );
                  const walkB = dijkstra(
                    routingGraph,
                    alightNodeId,
                    effectiveEndId,
                    WALK_SHADOW_STRENGTH,
                    walkOpts,
                  );
                  if (import.meta.env.DEV)
                    console.log(
                      "[transit] walkB:",
                      walkB ? `${walkB.distanceM.toFixed(0)}m` : "null",
                      "alightNodeId:",
                      alightNodeId,
                    );
                  walkLegsMs += performance.now() - tWalkLegs;

                  if (!walkA || !walkB) {
                    if (import.meta.env.DEV)
                      console.warn(
                        "[transit] Walk leg failed:",
                        !walkA ? "walkA=null" : "",
                        !walkB ? "walkB=null" : "",
                      );
                    transitNotice = entranceResult.failed
                      ? `No walking route to ${bestTrain.entryStation.name}. Station entrance data could not be loaded — try again in a moment.`
                      : `Transit via ${bestTrain.entryStation.name} was found but no walking route reaches it, so it is not offered here.`;
                  }
                  if (walkA && walkB) {
                    const walkAGeoJSON = graphToGeoJSON(walkA.nodeIds, routingGraph);
                    const walkBGeoJSON = graphToGeoJSON(walkB.nodeIds, routingGraph);

                    // Built first: the transit leg's geojson below frames the
                    // map (via routeBounds), and it must frame the track, not
                    // the chord. Duplicate join points between consecutive
                    // polylines are harmless — this feeds a bounding box and
                    // nothing renders it.
                    const drawData = buildTrainDrawData(
                      bestTrain.path.segments,
                      trainGraph.lineColors,
                    );
                    const transitCoords: [number, number][] = drawData.polylines.flatMap(
                      (pl) => pl.coords,
                    );
                    const transitGeoJSON: GeoJSON.Feature<GeoJSON.LineString> = {
                      type: "Feature",
                      properties: {},
                      geometry: { type: "LineString", coordinates: transitCoords },
                    };

                    const stopNames = bestTrain.path.stationIds.map(
                      (id) => trainGraph.stations.get(id)?.name ?? `Station ${id}`,
                    );
                    const rides = summarizeTrainRides(
                      bestTrain.path.segments,
                      trainGraph.lineNames,
                      trainGraph.lineColors,
                    );

                    const primaryLine = bestTrain.path.lines[0] ?? "";
                    const lineColor = trainGraph.lineColors.get(primaryLine) ?? "#0070BD";
                    const lineName = trainGraph.lineNames.get(primaryLine) ?? primaryLine;
                    const lineMode = trainGraph.lineModes.get(primaryLine) ?? "subway";
                    // Measured per segment where the shards publish structure;
                    // the per-mode constant is the fallback — each hop at its
                    // own line's mode, so a Light Rail leg is not priced as the
                    // MTR it changes onto — and the absent coverage is what
                    // tells the card the figure is assumed.
                    const measured = bestTrain.path.exposure;
                    const sunExposure =
                      measured?.sunExposure ??
                      modeExposure(trainGraph, bestTrain.path.segments) ??
                      TRAIN_SUN_EXPOSURE[lineMode];
                    // The card names what was ridden: "Via MTR + Light Rail" in
                    // Hong Kong, "Via Subway" in New York, as before.
                    const railLabel = railCardLabel(
                      bestTrain.path.lines.flatMap((line): TrainMode[] => {
                        const mode = trainGraph.lineModes.get(line);
                        return mode ? [mode] : [];
                      }),
                      cityAt(a[0], a[1]),
                    );
                    const sunExposureCoverage = measured?.coverage;
                    const aboveGroundShare = measured?.aboveGroundShare;

                    // Riding, changing lines, and standing on the platform. The
                    // wait is carried separately as well so the card can say how
                    // much of the quoted time it is.
                    const transitTimeSec = bestTrain.path.totalSec;

                    // What the sun is doing where a bus rider stands waiting.
                    //
                    // Bus only. A subway wait happens on a platform that is
                    // usually underground, and sampling the street above it
                    // would answer a different question; there is nothing
                    // honest to say there, so nothing is said.
                    let waitExposure: TransitWaitExposure | undefined;
                    const boardingStops = bestTrain.path.waits.flatMap((wait) => {
                      const stop = trainGraph.stations.get(wait.stationId);
                      return stop ? [{ waitSec: wait.waitSec, stop }] : [];
                    });
                    if (lineMode === "bus" && boardingStops.length > 0) {
                      const tBusWait = performance.now();
                      boardingStopCount += boardingStops.length;
                      // Sampled at the departure instant, which is when the
                      // waits themselves are priced — the published tables are
                      // hourly, and a time-dependent search is a different
                      // thing entirely.
                      const when = dateRef.current;
                      const sampleAll = (): BoardingSample[] =>
                        boardingStops.map(({ waitSec, stop }) => ({
                          waitSec,
                          sample: rainObjective
                            ? null
                            : field.shadowAt(stop.lon, stop.lat, when),
                        }));
                      const rainSamples = (): Array<{
                        waitSec: number;
                        shelter: number | null;
                        confidence: number;
                      }> => boardingStops.map(({ waitSec, stop }) => {
                        const sample = field.rainAt(stop.lon, stop.lat, rainDirection, when);
                        return { waitSec, shelter: sample.shelter, confidence: sample.confidence };
                      });
                      let samples = sampleAll();
                      let shelterSamples = rainObjective ? rainSamples() : [];
                      // The route preload covered the walk corridor, and a
                      // boarding stop can sit well off it — today's bus answers
                      // board at stops kilometres apart. Load each unanswered
                      // stop's own cell: one bbox spanning all of them is the
                      // size a building provider declines outright, which is
                      // how the preload came to be useless exactly where it was
                      // needed. Bounded, because each is an Overpass round trip
                      // and the busiest few boardings carry most of the wait.
                      const unresolved = boardingStops
                        .map((entry, i) => ({ ...entry, i }))
                        .filter(({ i }) => rainObjective
                          ? shelterSamples[i].confidence < LOW_CONFIDENCE
                          : (samples[i].sample?.confidence ?? 0) < LOW_CONFIDENCE)
                        .sort((a, b) => b.waitSec - a.waitSec)
                        .slice(0, MAX_STOP_PRELOADS);
                      for (const { stop } of unresolved) {
                        await field
                          .ready(bboxAroundPoint(stop.lon, stop.lat, QUERY_PAD_M), {
                            signal: calcSignal,
                          })
                          .catch(() => {});
                        if (myGen !== calcGenRef.current || calcSignal.aborted) return cancelled();
                      }
                      if (unresolved.length > 0) {
                        samples = sampleAll();
                        shelterSamples = rainObjective ? rainSamples() : shelterSamples;
                      }
                      waitExposure = rainObjective
                        ? shelterWaitExposureFrom(shelterSamples)
                        : waitExposureFrom(samples);
                      busPreloadCount += unresolved.length;
                      busWaitMs += performance.now() - tBusWait;
                    }

                    const legs: RouteLeg[] = [
                      {
                        type: "walk",
                        geojson: walkAGeoJSON,
                        objective: routeExposureContext.objective,
                        evaluatedContext: routeExposureContext,
                        distanceM: walkA.distanceM,
                        shadowCoverage: walkA.shadowCoverage,
                        exposure: walkA.exposure,
                        exposureSegments: walkA.exposureSegments,
                        sampledEdges: walkA.sampledEdges,
                        ...(rainObjective
                          ? {
                              shelterCoverage: walkA.exposure?.shelteredDistancePct ?? walkA.dryCoverage,
                              exposure: walkA.exposure,
                            }
                          : {}),
                      },
                      {
                        type: "transit",
                        geojson: transitGeoJSON,
                        objective: routeExposureContext.objective,
                        evaluatedContext: routeExposureContext,
                        travelTimeSec: transitTimeSec,
                        waitSec: bestTrain.path.waitSec,
                        ...(boardingStops.length > 0
                          ? { waitLocations: boardingStops.map(({ stop }) => [stop.lon, stop.lat] as [number, number]) }
                          : {}),
                        ...(boardingStops.length > 0
                          ? { waitDurationsSec: boardingStops.map(({ waitSec }) => waitSec) }
                          : {}),
                        ...(waitExposure ? { waitExposure } : {}),
                        ...(rainObjective
                          ? {
                              vehicleSheltered: true,
                              vehicleShelterAssumption: "enclosed vehicle assumed sheltered",
                            }
                          : {}),
                        line: primaryLine,
                        lineColor,
                        lineName,
                        rides,
                        sunExposure,
                        ...(sunExposureCoverage != null ? { sunExposureCoverage } : {}),
                        ...(aboveGroundShare != null ? { aboveGroundShare } : {}),
                        stops: stopNames,
                      },
                      {
                        type: "walk",
                        geojson: walkBGeoJSON,
                        objective: routeExposureContext.objective,
                        evaluatedContext: routeExposureContext,
                        distanceM: walkB.distanceM,
                        shadowCoverage: walkB.shadowCoverage,
                        exposure: walkB.exposure,
                        exposureSegments: walkB.exposureSegments,
                        sampledEdges: walkB.sampledEdges,
                        ...(rainObjective
                          ? {
                              shelterCoverage: walkB.exposure?.shelteredDistancePct ?? walkB.dryCoverage,
                              exposure: walkB.exposure,
                            }
                          : {}),
                      },
                    ];

                    const totalWalkDistM = walkA.distanceM + walkB.distanceM;
                    const totalTimeSec = travelTimeSeconds(totalWalkDistM, "walk") + transitTimeSec;
                    if (transitOptionDominated(totalTimeSec, quickestWalkSec)) {
                      transitNotice =
                        transitMode === "bus"
                          ? `Via Bus would take about ${Math.round(totalTimeSec / 60)} min against a ${Math.round(quickestWalkSec / 60)} min walk, so it is not offered.`
                          : `${railLabel} would take about ${Math.round(totalTimeSec / 60)} min against a ${Math.round(quickestWalkSec / 60)} min walk, so it is not offered.`;
                      continue;
                    }
                    // Time outdoors — both walks and a sampled stop wait —
                    // weighted by seconds, not the walks alone. The ride keeps
                    // its own words on the card (docs/notes/transit-headline-exposure.md).
                    const outdoor = transitOutdoorExposure(legs, rainObjective ? "rain" : "sun");
                    const shadowCov = outdoor.shadow;
                    const transitExposure = rainObjective
                      ? transitRainMetrics(legs, routeExposureContext)
                      : undefined;

                    const combinedGeoJSON: GeoJSON.Feature<GeoJSON.LineString> = {
                      type: "Feature",
                      properties: {},
                      geometry: {
                        type: "LineString",
                        coordinates: [
                          ...walkAGeoJSON.geometry.coordinates,
                          ...walkBGeoJSON.geometry.coordinates,
                        ],
                      },
                    };

                    options.push({
                      label: transitMode === "bus" ? "Via Bus" : railLabel,
                      geojson: combinedGeoJSON,
                      distanceM: totalWalkDistM,
                      shadowCoverage: shadowCov,
                      longestContinuousShadowM: 0,
                      longestContinuousSunM: 0,
                      shadowTransitions: 0,
                      detourRatio: 1.0,
                      turnCount: walkA.turnCount + walkB.turnCount,
                      legs,
                      ...(rainObjective
                        ? {
                            exposure: transitExposure,
                            dryCoverage:
                              transitExposure && transitExposure.unknownDurationSec === 0
                                ? transitExposure.shelteredDistancePct ?? undefined
                                : undefined,
                          }
                        : {}),
                      totalTimeSec,
                      mrtEntrances: [
                        [boardEntrance.lon, boardEntrance.lat] as [number, number],
                        [alightEntrance.lon, alightEntrance.lat] as [number, number],
                      ],
                      trainDrawData: drawData,
                      // Absent for the Overpass producer, which makes none of
                      // these claims and must not borrow them (#410).
                      ...(trainGraph.provenance
                        ? { transitProvenance: trainGraph.provenance }
                        : {}),
                    });
                  }
                }
              }
            }
          } catch (e) {
            console.error("[routing] Train routing failed:", e);
          }
        }
        laps.lap("transit");

        options = options.map((option) => ({
          ...option,
          objective: routeExposureContext.objective,
          evaluatedContext: routeExposureContext,
          exposure: option.exposure
            ? { ...option.exposure, evaluatedContext: routeExposureContext }
            : undefined,
          legs: option.legs?.map((leg) => ({
            ...leg,
            objective: routeExposureContext.objective,
            evaluatedContext: routeExposureContext,
            exposure: leg.exposure
              ? { ...leg.exposure, evaluatedContext: routeExposureContext }
              : undefined,
          })),
        }));

        const routeSnapshots = options.map((o) => ({
          label: o.label,
          distanceM: o.distanceM,
          shadowCoverage: o.objective === "rain"
            ? (o.exposure?.shelteredDistancePct ?? o.dryCoverage ?? 0)
            : o.shadowCoverage,
        }));
        const { shadowCoverageGainPp, pathLengthDeltaPct } = computeDerivedKpis(routeSnapshots);
        // One clock read for both, so the stage split sums to `total` exactly.
        const tEnd = performance.now();
        const stages = laps.finish(tEnd);
        const totalMs = tEnd - t0;
        recordRoutingRun({
          timestamp: Date.now(),
          phases: {
            graphFetch: graphFetchMs,
            navSnapshot: navSnapshotMs,
            staticStreets: staticStreetsMs,
            fieldReady: fieldReadyMs,
            pointer: navPhases.pointerMs,
            manifest: navPhases.manifestMs,
            streetTransfer: navPhases.streetTransferMs,
            streetVerify: navPhases.streetVerifyMs,
            streetDecode: navPhases.streetDecodeMs,
            streetMerge: navPhases.streetMergeMs,
            buildingTransfer: navPhases.buildingTransferMs,
            buildingVerify: navPhases.buildingVerifyMs,
            buildingDecode: navPhases.buildingDecodeMs,
            buildingConvert: navPhases.buildingConvertMs,
            shadowIndexPrep: navPhases.shadowIndexPrepMs,
            shadeIndexTransfer: navPhases.shadeIndexTransferMs,
            shadePayloadTransfer: navPhases.shadePayloadTransferMs,
            canvasRead: canvasReadMs,
            dedicatedMaskRead: dedicatedMaskReadMs,
            shadowSample: shadowSampleMs,
            dijkstra: dijkstraMs,
            walkPareto: walkParetoMs,
            searchWindow,
            transitFetch: transitFetchMs,
            trainSearch: trainSearchMs,
            trainSearchSubway: trainSearchSubwayMs,
            trainSearchBus: trainSearchBusMs,
            entrances: entrancesMs,
            walkLegs: walkLegsMs,
            busWait: busWaitMs,
            stages,
            total: totalMs,
          },
          transitTried,
          transitStationCount,
          transitLineCount,
          entranceBoxCount,
          entranceCount,
          boardingStopCount,
          busPreloadCount,
          graphNodeCount: graph.nodes.size,
          graphDirectedEdges: directedEdgeCount,
          shadowFallbackShare: edgeRefs.length > 0 ? canvasFallbackEdges / edgeRefs.length : 0,
          buildingProviderShares: {
            tiles: shareOf(buildingProviders, "tiles"),
            overpass: shareOf(buildingProviders, "overpass"),
            "nyc-static": shareOf(buildingProviders, "nyc-static"),
            "dedicated-mask": shareOf(buildingProviders, "dedicated-mask"),
            none: shareOf(buildingProviders, "none"),
          },
          staticBuildingGeneration: buildingProviders.includes("nyc-static")
            ? (navSnapshot?.generation ?? null)
            : null,
          // Checkpoint 6 navigation record — the same per-calculation ledger,
          // re-published through the metrics surface (counts/bytes only).
          navigation: { ...navigationRecordFrom(navPhases), shadeTable: shadeTableOutcome },
          canopySourceShares: {
            osm: shareOf(canopyProviders, "osm"),
            raster: shareOf(canopyProviders, "raster"),
            both: shareOf(canopyProviders, "both"),
            none: shareOf(canopyProviders, "none"),
          },
          shedEdgeShare: edgeRefs.length > 0 ? shedEdges / edgeRefs.length : 0,
          fallbackReason: needsCanvas
            ? buildingMask
              ? "low-confidence"
              : "mask-unavailable"
            : null,
          routes: routeSnapshots,
          routeComputeMs: performance.now() - t0,
          shadowCoverageGainPp,
          pathLengthDeltaPct,
        });

        if (calcGenRef.current !== myGen) return cancelled();
        updateProgress({ message: "Finalizing route options" });
        const partialWarning = options.find((o) => o.partial)?.partial;
        setNavRoutes(options);
        setSelectedRouteIndex(0);
        // Street types land after the route, whenever their bytes do.
        void signatureViewPromise.then((view) => {
          if (!view || calcGenRef.current !== myGen) return;
          const coordinates = new Map<number, [number, number]>();
          for (const option of options) {
            for (const id of option.nodeIds ?? []) {
              const node = routingGraph.nodes.get(id);
              if (node) coordinates.set(id, [node.lon, node.lat]);
            }
          }
          setStreetTypeSource({ view, coordinates });
        });
        setRouteSolarIntensity(solarIntensity);
        setRouteWind(rainObjective ? routeWindNow : null);
        setRouteExposureContext(routeExposureContext);
        // These routes were priced at these conditions (per leg and arrival
        // bucket): the refresh below is for later changes only, never a
        // re-pricing at one instant of the result just committed (#391).
        lastRefreshKeyRef.current = exposureRefreshKey(
          routeExposureContext.time,
          exposureSettingsRef.current,
        );
        setRoutePreview(null);
        seam.current.setSketchPoints([]);
        seam.current.setNavWarning(
          partialWarning ? partialRouteNotice(partialWarning) : transitNotice,
        );
        seam.current.setSimplifiedWaypoints(null);
        // The panel shows one mode's list, and selection resets to its first
        // entry — so frame that, not whichever option happens to be first
        // overall.
        // After the frame that paints the route cards: started in the same
        // frame, the fit's first camera step re-renders the map before they
        // show (~0.6 s on the SwiftShader box).
        const fitTarget = routesForMode(options, routeModeRef.current)[0] ?? options[0];
        requestAnimationFrame(() => setTimeout(() => {
          if (calcGenRef.current === myGen) fitMapToRoute(fitTarget);
        }, 0));
        const metrics = options.map((option) => ({
          label: option.label,
          distanceM: option.distanceM,
          shadowCoverage: option.objective === "rain"
            ? (option.exposure?.shelteredDistancePct ?? option.dryCoverage ?? 0)
            : option.shadowCoverage,
          objective: option.objective,
          shelteredDistancePct: option.exposure?.shelteredDistancePct ?? null,
          exposedMinutes: option.exposure
            ? option.exposure.exposedDurationSec / 60
            : null,
          totalTimeSec: option.totalTimeSec,
        }));
        const unroutableLegs = options.flatMap((option) =>
          option.partial ? [option.partial] : [],
        );
        if (unroutableLegs.length > 0) {
          return {
            status: "partial",
            objective: routeExposureContext.objective,
            metrics,
            shadowProvenance: options[0]?.shadowSource ?? null,
            unroutableLegs,
          };
        }
        return {
          status: "completed",
          objective: routeExposureContext.objective,
          metrics,
          shadowProvenance: options[0]?.shadowSource ?? null,
        };
      } catch (e) {
        readinessAbort?.abort();
        if (e instanceof DOMException && e.name === "AbortError") return cancelled();
        if (calcSignal.aborted) return cancelled();
        // A calculation that did not finish on the static dataset is still
        // worth counting — fallback share is what gates removing the routine
        // Overpass path, and a failed calculation is where the decline reason
        // is visible. Counts and labels only, no coordinates.
        if (navPhases.streetSource !== "nyc-static") {
          recordNavigationDecline({
            timestamp: Date.now(),
            streetSource: navPhases.streetSource,
            reason: navPhases.streetFallbackReason,
            generation: navPhases.generation,
          });
        }
        const message = e instanceof Error ? e.message : "Routing failed";
        setNavError(message);
        if (/No walkable path found|connected walkable street/.test(message)) {
          return { status: "no_plan_found", message };
        }
        return { status: "error", message };
      } finally {
        externalSignal?.removeEventListener("abort", cancelFromOutside);
        if (calcGenRef.current === myGen) {
          // A superseded calculation leaves the camera flat on purpose — the one
          // that replaced it owns the restore, and still holds the original pitch.
          restorePitchAfterShadowReadback(mapRef.current);
          setIsCalculating(false);
          setRouteProgress(null);
          setRoutePreview(null);
        }
      }
    },
    [
      additionalWaypoints,
      mapRef,
      shadowLayerRef,
      dateRef,
      waypointARef,
      waypointBRef,
      travelModeRef,
      seam,
      fitMapToRoute,
      flattenForShadowReadback,
      restorePitchAfterShadowReadback,
      replaceAllStops,
    ],
  );

  // Conditions changes re-evaluate the displayed geometry after a short settle
  // window. The search, selected alternative and camera remain untouched; a new
  // objective still clears alternatives through the explicit mode handler.
  useEffect(() => {
    if (
      navRoutes.length === 0 ||
      !shadowFieldRef.current ||
      !routeExposureContext ||
      isCalculating
    ) return;
    const key = exposureRefreshKey(date ?? dateRef.current, {
      objective: exposureSettings.objective,
      windSource: exposureSettings.windSource,
      manualWind: {
        directionDeg: exposureSettings.manualWind.directionDeg,
        speedMps: exposureSettings.manualWind.speedMps,
      },
    });
    if (lastRefreshKeyRef.current === key) return;
    lastRefreshKeyRef.current = key;
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      if (cancelled || !shadowFieldRef.current) return;
      setNavRoutes((routes) => markExposureUpdating(routes));
      let context = resolveExposureContext(exposureSettings, {
        time: date ?? dateRef.current,
        mapCenter: [routeExposureContext.referenceLocation.lng, routeExposureContext.referenceLocation.lat],
        revision: `refresh:${key}`,
      });
      if (exposureSettings.objective === "rain" && exposureSettings.windSource === "forecast") {
        try {
          const forecast = await fetchWeatherForecast(
            context.referenceLocation.lat,
            context.referenceLocation.lng,
            { signal: controller.signal },
          );
          context = resolveExposureContext(exposureSettings, {
            time: date ?? dateRef.current,
            mapCenter: [context.referenceLocation.lng, context.referenceLocation.lat],
            forecast,
            revision: `refresh:${key}`,
          });
        } catch {
          // Vertical fallback remains an explicit context when forecast is unavailable.
        }
      }
      if (cancelled || lastRefreshKeyRef.current !== key) return;
      const field = shadowFieldRef.current;
      const next = navRoutes.map((route) => refreshRouteExposure(route, field, context));
      if (cancelled || lastRefreshKeyRef.current !== key) return;
      setRouteExposureContext(context);
      setRouteWind(
        context.objective === "rain"
          ? { dirDeg: context.windDirectionDeg, windMs: context.windSpeedMps }
          : null,
      );
      setNavRoutes(next);
    }, 250);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    date,
    exposureSettings.objective,
    exposureSettings.windSource,
    exposureSettings.manualWind.directionDeg,
    exposureSettings.manualWind.speedMps,
    isCalculating,
    navRoutes.length,
    routeExposureContext,
    setRouteWind,
    setNavRoutes,
  ]);

  const createRoutePlanRequest = useCallback(
    (plan: RoutePlan): RoutePlanRequest => {
      const planRevision = advanceRoutePlanRevision();
      // Fingerprint what the trip ACTUALLY commits, not what a C4 plan looks
      // like it should commit. A plan carries no dwell, but `replaceStops`
      // preserves the dwell of any stop whose coordinates did not move, so a
      // plan issued over a trip that already has dwell commits a non-zero
      // signature. Assuming zeros here would miss the skip below, bump the
      // revision twice, and supersede the agent's own job.
      const entries = [
        { coord: plan.from, label: plan.fromLabel },
        ...plan.via.map((coord) => ({ coord })),
        { coord: plan.to, label: plan.toLabel },
      ];
      const committedDwell = replaceAllStops(entries);
      pendingAgentPlanFingerprintRef.current = routePlanFingerprint(
        plan.from,
        plan.to,
        plan.via,
        committedDwell,
      );
      const actionId = `agent-route-action-${++routePlanActionSeqRef.current}`;
      const retry = 0;
      const request: RoutePlanRequest = {
        requestId: `agent-route-request-${routePlanActionSeqRef.current}`,
        inputVersion: ++routePlanInputVersionRef.current,
        planRevision,
        actionId,
        retry,
        idempotencyKey: `${actionId}:retry:${retry}`,
        plan,
      };
      return request;
    },
    [
      advanceRoutePlanRevision,
      replaceAllStops,
    ],
  );

  const submitRoutePlan = useCallback(
    (request: RoutePlanRequest): Promise<RoutePlanTerminalResult> => {
      const terminalPromise = agentRouteJobsRef.current.submit(request, (job, signal) =>
        calculateRoute(job.plan, signal),
      );
      // Observe completion without wrapping the coordinator's Promise: C4 callers
      // rely on concurrent submits of one action receiving the exact same lease.
      void terminalPromise.then((terminal) => {
        if (
          (terminal.status === "completed" || terminal.status === "partial") &&
          terminal.planRevision === routePlanRevisionRef.current
        ) {
          routeReceiptObjectRef.current = {
            id: `route:${terminal.requestId}:${terminal.actionId}:${terminal.planRevision}`,
            kind: "route",
            requestId: terminal.requestId,
            actionId: terminal.actionId,
            planRevision: terminal.planRevision,
          };
        }
      });
      return terminalPromise;
    },
    [calculateRoute],
  );

  const cancelRoutePlan = useCallback(
    (requestId: string) => agentRouteJobsRef.current.cancel(requestId),
    [],
  );
  // Read-only seam for C5 receipt verification. The routing owner remains the
  // sole writer of this revision and C5 never infers it from drawn geometry.
  const getCurrentPlanRevision = useCallback(() => routePlanRevisionRef.current, []);
  const getRouteReceiptMapObjects = useCallback(() => {
    const object = routeReceiptObjectRef.current;
    return object && object.planRevision === routePlanRevisionRef.current ? [object] : [];
  }, []);

  // Derived values
  const filteredRoutes = useMemo(
    () => routesForMode(navRoutes, routeMode),
    [navRoutes, routeMode],
  );

  // `selectedRouteIndex` indexes what the panel renders, so it must be resolved
  // against the same array — see `NavSeam.visibleRoutes`.
  const selectedRoute = filteredRoutes[selectedRouteIndex];
  const selectedNavRoute =
    routePreview ??
    (selectedRoute?.legs
      ? ({
          type: "FeatureCollection",
          features: selectedRoute.legs
            .filter((l: RouteLeg) => l.type === "walk")
            .map((l: RouteLeg) => l.geojson),
        } as GeoJSON.FeatureCollection)
      : (selectedRoute?.geojson ?? null));
  const navTrainDrawData = selectedRoute?.trainDrawData ?? null;
  const streetTypes = streetTypeSource?.view.types ?? null;
  const streetTypeSegments = useMemo<StreetTypeSegment[]>(
    () =>
      streetTypeSource && selectedRoute?.nodeIds && selectedRoute.sides && !routePreview
        ? routeStreetTypes(
            selectedRoute.nodeIds,
            selectedRoute.sides,
            streetTypeSource.coordinates,
            streetTypeSource.view,
          )
        : [],
    [streetTypeSource, selectedRoute, routePreview],
  );
  const navMrtEntrances = selectedRoute?.mrtEntrances ?? null;

  return {
    navRoutes,
    selectedRouteIndex,
    isCalculating,
    routeProgress,
    routePreview,
    navError,
    routeSolarIntensity,
    routeWind,
    routeExposureContext,
    shedRings,
    streetTypeSegments,
    streetTypes,
    calcGenRef,
    calcAbortRef,
    shadowFieldRef,
    bindStaticSnapshot,
    advanceRoutePlanRevision,
    cancelInFlightCalculation,
    fitMapToRoute,
    flattenForShadowReadback,
    restorePitchAfterShadowReadback,
    calculateRoute,
    createRoutePlanRequest,
    submitRoutePlan,
    cancelRoutePlan,
    getCurrentPlanRevision,
    getRouteReceiptMapObjects,
    setNavRoutes,
    setSelectedRouteIndex,
    setNavError,
    setIsCalculating,
    setRouteProgress,
    setRoutePreview,
    setRouteSolarIntensity,
    setRouteWind,
    setRouteExposureContext,
    setShedRings,
    selectedNavRoute,
    navTrainDrawData,
    navMrtEntrances,
    filteredRoutes,
    // The geometry shadow field, shared so a day sweep reuses this cache
    // rather than building a second one and re-fetching the same prisms.
    shadowField: shadowFieldRef.current,
  };
}

export type UseRoutingResult = ReturnType<typeof useRouting>;
