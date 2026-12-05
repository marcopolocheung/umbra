import { describe, expect, it } from "vitest";
import {
  railCardLabel,
  routeLegSummary,
  transitRides,
  transitSunLabel,
  transitSunCardLabel,
  transitSunCaveat,
  transitSunTone,
  TRANSIT_SUN_CAVEAT_ASSUMED,
} from "../routeLegSummary";
import type { RouteLeg } from "../routing";
import type { TransitWaitExposure } from "../transitWaitExposure";

const line: GeoJSON.Feature<GeoJSON.LineString> = {
  type: "Feature",
  properties: {},
  geometry: { type: "LineString", coordinates: [[0, 0], [1, 1]] },
};

describe("routeLegSummary", () => {
  it("keeps the legacy single-ride fallback for saved transit routes", () => {
    expect(transitRides({ type: "transit", geojson: line, line: "N", lineName: "Broadway Express" })).toEqual([
      { line: "N", lineName: "Broadway Express", lineColor: undefined,
        board: { id: "", name: "" }, exit: { id: "", name: "" }, stopCount: 1 },
    ]);
  });
  it("summarizes walking legs with distance and shadow", () => {
    const leg: RouteLeg = {
      type: "walk",
      geojson: line,
      distanceM: 845,
      shadowCoverage: 0.42,
    };

    expect(routeLegSummary(leg, 0)).toEqual({
      title: "Leg 1: Walk",
      detail: "845 m - 42% shadow",
    });
  });

  it("summarizes transit legs with line, time, stops, and sun exposure", () => {
    const leg: RouteLeg = {
      type: "transit",
      geojson: line,
      lineName: "Red Line",
      travelTimeSec: 620,
      stops: ["A", "B", "C"],
      sunExposure: 0,
    };

    expect(routeLegSummary(leg, 1)).toEqual({
      title: "Leg 2: Red Line",
      detail: "11 min - 2 stops - assumed underground",
    });
  });

  it("counts ridden stops across changes without counting the transfer walk", () => {
    const leg: RouteLeg = {
      type: "transit", geojson: line, line: "4", lineName: "Lexington Avenue Express",
      travelTimeSec: 1200, waitSec: 420, stops: ["A", "B", "C", "D", "E"],
      rides: [
        { line: "4", lineName: "Lexington Avenue Express", board: { id: "A", name: "A" }, exit: { id: "B", name: "B" }, stopCount: 2 },
        { line: "7", lineName: "Flushing Local", board: { id: "C", name: "C" }, exit: { id: "E", name: "E" }, stopCount: 1 },
      ],
    };
    expect(routeLegSummary(leg, 1)).toEqual({
      title: "Leg 2: Transit",
      detail: "20 min - incl. ~7 min wait - 3 stops",
    });
  });

  it("says how much of a ride's quoted time is spent on the platform", () => {
    // The wait is now inside `travelTimeSec`, so a card that only shows the
    // total says a five-minute ride takes eleven minutes and never says why.
    const leg: RouteLeg = {
      type: "transit",
      geojson: line,
      lineName: "Q",
      travelTimeSec: 620,
      waitSec: 120,
      stops: ["A", "B", "C"],
      sunExposure: 0,
    };

    expect(routeLegSummary(leg, 1).detail).toBe(
      "11 min - incl. ~2 min wait - 2 stops - assumed underground",
    );
  });

  it("says nothing about a wait the feed never priced", () => {
    // Overpass has no timetable. A "~0 min wait" would be a claim it cannot
    // make; silence is the honest rendering of an unpriced term.
    const leg: RouteLeg = {
      type: "transit",
      geojson: line,
      lineName: "Red Line",
      travelTimeSec: 620,
      waitSec: 0,
      stops: ["A", "B", "C"],
      sunExposure: 0,
    };

    expect(routeLegSummary(leg, 1).detail).not.toContain("wait");
  });

  it("does not state undergroundness as fact (#393)", () => {
    // `sunExposure` is TRAIN_SUN_EXPOSURE[mode] — a constant per mode, not a
    // measurement of this track. Every subway line prices at 0.0, and NYC's
    // elevated lines are in full sun, so the label has to read as the model
    // assumption it is.
    const elevated: RouteLeg = {
      type: "transit",
      geojson: line,
      lineName: "7",
      travelTimeSec: 600,
      stops: ["A", "B"],
      sunExposure: 0,
    };

    const { detail } = routeLegSummary(elevated, 0);
    expect(detail).toContain("assumed");
    expect(transitSunLabel(0)).toBe("assumed underground");
    expect(transitSunCardLabel(0)).toBe("Assumed underground");
    expect(TRANSIT_SUN_CAVEAT_ASSUMED).toMatch(/not measured|elevated/i);
  });

  it("states a measured ride as fact, without the assumption hedge (#393)", () => {
    // With per-segment structure the figure is a measurement, so hedging it as
    // "assumed" would now understate what is known.
    const leg: RouteLeg = {
      type: "transit",
      geojson: line,
      lineName: "7",
      travelTimeSec: 600,
      stops: ["A", "B"],
      sunExposure: 0.1875,
      sunExposureCoverage: 1,
      aboveGroundShare: 0.75,
    };
    const { detail } = routeLegSummary(leg, 0);
    // The track fact, which a passenger can check out of the window — not the
    // modelled dose, and not a claim that a seat on a viaduct equals a pavement.
    expect(detail).toContain("75% above ground");
    expect(detail).not.toContain("assumed");
  });

  it("calls a measured tunnel ride underground, not assumed underground", () => {
    expect(transitSunLabel(0, 1, 0)).toBe("underground");
    expect(transitSunCardLabel(0, 1, 0)).toBe("Underground");
    // Without coverage the same number is only an assumption.
    expect(transitSunLabel(0)).toBe("assumed underground");
  });

  it("reports coverage instead of a figure when most of the ride is unseen", () => {
    // A percentage derived from 30% of a ride reads as a measurement of the
    // ride. What is honest to report is how much of it is known.
    expect(transitSunLabel(0.2, 0.3, 0.9)).toBe("track known for 30% of the ride");
    expect(transitSunCardLabel(0.2, 0.3, 0.9)).toBe("Track mostly unknown");
    expect(transitSunTone(0.2, 0.3, 0.9)).toBe("unknown");
  });

  it("gives both cards the same judgement, so they cannot drift", () => {
    // The two cards duplicated an identical threshold before coverage existed;
    // adding a state to one and not the other is the same defect twice.
    expect(transitSunTone(0, 1, 0)).toBe("enclosed");
    expect(transitSunTone(0.025, 1, 0.1)).toBe("shaded");
    expect(transitSunTone(0.2, 1, 0.8)).toBe("sunny");
    expect(transitSunTone(undefined)).toBe("enclosed");
  });

  it("names the source when measured and the model when not", () => {
    expect(transitSunCaveat(1)).toMatch(/OpenStreetMap/);
    expect(transitSunCaveat(1)).toMatch(/open cut|embankment/i);
    // The attenuation is part of the method and has to be stated.
    expect(transitSunCaveat(1)).toMatch(/quarter|behind glass/i);
    expect(transitSunCaveat()).toBe(TRANSIT_SUN_CAVEAT_ASSUMED);
  });

  it("leaves a leg the model never priced unlabelled", () => {
    // Absent is not zero: an unpriced leg must not read as "underground".
    expect(transitSunLabel(undefined)).toBeNull();
  });

  it("labels unsampled legs in the route's mode, with a grammatical fallback", () => {
    const bare: RouteLeg = { type: "walk", geojson: line };

    expect(routeLegSummary(bare, 0)).toEqual({
      title: "Leg 1: Walk",
      detail: "Walking segment",
    });
    // "Bike" + "ing" would read "Bikeing" — the gerund exists for this.
    expect(routeLegSummary(bare, 0, "bike")).toEqual({
      title: "Leg 1: Bike",
      detail: "Cycling segment",
    });
  });

  it("labels legs from the mode policy, so new modes never read as walking", () => {
    const leg: RouteLeg = {
      type: "walk",
      geojson: line,
      distanceM: 500,
      shadowCoverage: 0.5,
    };
    expect(routeLegSummary(leg, 0, "scoot").title).toBe("Leg 1: Scoot");
    const bare: RouteLeg = { type: "walk", geojson: line };
    expect(routeLegSummary(bare, 0, "scoot")).toEqual({
      title: "Leg 1: Scoot",
      detail: "Riding segment",
    });
  });
});

describe("the wait at a bus stop", () => {
  const busLeg = (waitExposure?: TransitWaitExposure): RouteLeg => ({
    type: "transit",
    geojson: line,
    lineName: "M15",
    travelTimeSec: 900,
    waitSec: 300,
    stops: ["A", "B"],
    sunExposure: 0.25,
    ...(waitExposure ? { waitExposure } : {}),
  });

  it("states the sun measured at the boarding stop", () => {
    // The five minutes standing still are a quarter of this journey and were
    // priced from a per-mode constant until now.
    expect(routeLegSummary(busLeg({ shadow: 0.8, coverage: 1, boardings: 1 }), 1).detail).toContain(
      "incl. ~5 min wait, stop 80% shadowed",
    );
  });

  it("says the stops' sun is unknown rather than assuming shade (#393)", () => {
    const detail = routeLegSummary(busLeg({ coverage: 0.2, boardings: 3 }), 1).detail;
    expect(detail).toContain("incl. ~5 min wait, sun at the stops unknown");
    expect(detail).not.toContain("shadowed");
  });

  it("speaks of stops, plural, when the rider boards more than once", () => {
    // A measured midtown trip boards three times; one stop's shadow cannot
    // stand for the whole quoted wait, and the wording must not imply it does.
    expect(routeLegSummary(busLeg({ shadow: 0.62, coverage: 1, boardings: 3 }), 1).detail).toContain(
      "incl. ~5 min wait, stops 62% shadowed",
    );
  });

  it("leaves a wait this app does not model unqualified", () => {
    // A subway platform carries no `waitExposure`: the wait line must not imply
    // the stop was looked at, nor that looking failed.
    const detail = routeLegSummary(busLeg(), 1).detail;
    expect(detail).toContain("incl. ~5 min wait");
    expect(detail).not.toContain("unknown");
    expect(detail).not.toContain("stop 0%");
  });
});

describe("routeLegSummary after sunset", () => {
  it("quotes no daylight shadow share on a walk leg or a bus stop wait", () => {
    const walk: RouteLeg = { type: "walk", geojson: line, distanceM: 93, shadowCoverage: 1 };
    expect(routeLegSummary(walk, 0, "walk", true).detail).toBe("93 m");
    expect(routeLegSummary(walk, 0).detail).toBe("93 m - 100% shadow");

    const bus: RouteLeg = {
      type: "transit",
      geojson: line,
      travelTimeSec: 480,
      waitSec: 300,
      waitExposure: { coverage: 1, boardings: 1, shadow: 1 },
    };
    expect(routeLegSummary(bus, 1, "walk", true).detail).toContain("incl. ~5 min wait");
    expect(routeLegSummary(bus, 1, "walk", true).detail).not.toContain("shadowed");
  });

  it("keeps shelter figures, which do not depend on the sun", () => {
    const wet: RouteLeg = { type: "walk", geojson: line, distanceM: 93, shelterCoverage: 0.4 };
    expect(routeLegSummary(wet, 0, "walk", true).detail).toBe("93 m - 40% sheltered");
  });
});

describe("the rail card's label names what was ridden", () => {
  it("keeps New York's subway as it was, Staten Island Railway included", () => {
    expect(railCardLabel(["subway"], "nyc")).toBe("Via Subway");
    expect(railCardLabel(["subway", "subway"], "nyc")).toBe("Via Subway");
    // MTA publishes SIR as route_type 2, which the client reads as light_rail.
    expect(railCardLabel(["light_rail"], "nyc")).toBe("Via Subway");
  });

  it("calls Hong Kong's heavy rail the MTR, and names Light Rail when it is ridden", () => {
    expect(railCardLabel(["subway"], "hk")).toBe("Via MTR");
    expect(railCardLabel(["light_rail"], "hk")).toBe("Via Light Rail");
    // Whichever comes first on the ride, the heavy rail leads the label.
    expect(railCardLabel(["light_rail", "subway"], "hk")).toBe("Via MTR + Light Rail");
  });

  it("names Light Rail outside any published city, where Overpass now offers it", () => {
    expect(railCardLabel(["light_rail"], null)).toBe("Via Light Rail");
    expect(railCardLabel(["subway", "monorail"], null)).toBe("Via Subway + Monorail");
    expect(railCardLabel([], null)).toBe("Via Subway");
  });
});
