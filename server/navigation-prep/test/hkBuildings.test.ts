import assert from "node:assert/strict";
import test from "node:test";
import {
  featuresFromGeoJsonChunks,
  normalizeHkBuildings,
  releaseFromFilename,
} from "../src/sources/buildings/hk-landsd";

/**
 * The HK building policy on the measured LandsD fixtures (TRACK_K § Ground
 * truth A): heights are TopHeight − BaseHeight in mPD, open-sided structures
 * leave the building layer for K3, and every fallback is typed and counted.
 */

const square = (lng: number, lat: number, metres = 20): number[][][] => {
  const d = metres / 111_320;
  return [
    [
      [lng, lat],
      [lng + d, lat],
      [lng + d, lat + d],
      [lng, lat + d],
      [lng, lat],
    ],
  ];
};

let nextId = 1;
function feature(
  props: Record<string, unknown>,
  coordinates: number[][][] = square(114.15 + nextId * 0.001, 22.28),
) {
  const id = nextId++;
  return {
    type: "Feature",
    geometry: { type: "Polygon", coordinates },
    properties: {
      BuildingID: id,
      BuildingCSUID: `CSU${id}`,
      Status: "Active",
      BuildingBlockType: "Tower",
      BaseHeight: null,
      TopHeight: null,
      Storeys: null,
      BuildingNameEN: null,
      BuildingNameTC: null,
      ...props,
    },
  };
}

const gpo = feature({ BuildingNameEN: "GENERAL POST OFFICE", BaseHeight: 3.9, TopHeight: 30.1, Storeys: 7 });
const kamYuen = feature({ BuildingNameEN: "KAM YUEN MANSION BLOCK B", BaseHeight: 131.4, TopHeight: 151.2 });
const tregunter = feature({ BuildingNameEN: "TREGUNTER TOWER 3", BaseHeight: 189.9, TopHeight: 371.7, Storeys: 60 });
const ifcPodium = feature({ BuildingNameEN: "TWO IFC", BuildingBlockType: "Podium", BaseHeight: 5.8, TopHeight: 46.4 });
const openSided = feature({ BuildingBlockType: "Open-sided Structure", BaseHeight: 4, TopHeight: 7 });
const storeysOnly = feature({ Storeys: 10 });
const inverted = feature({ BaseHeight: 50, TopHeight: 40 });
const tooTall = feature({ BaseHeight: 0, TopHeight: 600 });
const bare = feature({});
const temporaryBare = feature({ BuildingBlockType: "Temporary Structure" });
const temporaryKnown = feature({ BuildingBlockType: "Temporary Structure", BaseHeight: 10, TopHeight: 14.5 });

const result = normalizeHkBuildings([
  gpo,
  kamYuen,
  tregunter,
  ifcPodium,
  openSided,
  storeysOnly,
  inverted,
  tooTall,
  bare,
  temporaryBare,
  temporaryKnown,
]);

function byId(source: { properties: Record<string, unknown> }) {
  return result.buildings.find((building) => building.hkId === source.properties.BuildingID);
}

test("source heights are TopHeight − BaseHeight, rounded to 0.1 m", () => {
  assert.deepEqual(
    [gpo, kamYuen, tregunter, ifcPodium].map((source) => [byId(source)?.heightM, byId(source)?.heightSource]),
    [
      [26.2, "source"],
      [19.8, "source"],
      [181.8, "source"],
      [40.6, "source"],
    ],
  );
});

test("the intermediate keeps LandsD identity, block type, base mPD and names", () => {
  const building = byId(gpo)!;
  assert.equal(building.csuid, gpo.properties.BuildingCSUID);
  assert.equal(building.block, "Tower");
  assert.equal(building.baseHeightMpd, 3.9);
  assert.equal(building.nameEn, "GENERAL POST OFFICE");
  assert.equal(byId(ifcPodium)!.block, "Podium");
});

test("open-sided structures leave the building layer and land in opensided", () => {
  assert.equal(byId(openSided), undefined);
  assert.equal(result.opensided.length, 1);
  assert.equal(result.opensided[0].hkId, openSided.properties.BuildingID);
});

test("a tower without heights takes Storeys × 3.1 as a fallback", () => {
  assert.deepEqual([byId(storeysOnly)?.heightM, byId(storeysOnly)?.heightSource], [31, "fallback"]);
});

test("top ≤ base and implausible heights take the fallback path and are counted", () => {
  assert.equal(byId(inverted)?.heightSource, "fallback");
  assert.equal(byId(tooTall)?.heightSource, "fallback");
  assert.equal(result.stats.invalidHeights, 2);
});

test("a tower with nothing to go on takes the per-type median", () => {
  // Tower source heights: 26.2, 19.8, 181.8 → median 26.2.
  assert.deepEqual([byId(bare)?.heightM, byId(bare)?.heightSource], [26.2, "fallback"]);
  assert.deepEqual([byId(inverted)?.heightM, byId(tooTall)?.heightM], [26.2, 26.2]);
});

test("temporary structures use their heights when present, else 3.0 m", () => {
  assert.deepEqual([byId(temporaryKnown)?.heightM, byId(temporaryKnown)?.heightSource], [4.5, "source"]);
  assert.deepEqual([byId(temporaryBare)?.heightM, byId(temporaryBare)?.heightSource], [3, "fallback"]);
});

test("counts by heightSource and block type are reported", () => {
  assert.deepEqual(result.stats.byHeightSource, { fallback: 5, source: 5 });
  assert.deepEqual(result.stats.byBlockType, { Podium: 1, "Temporary Structure": 2, Tower: 7 });
  assert.equal(result.stats.opensided, 1);
});

test("rings are repaired and rejected as the NYC normalizer does, and counted", () => {
  const sliver = feature({ BaseHeight: 1, TopHeight: 5 }, [
    [
      [114.2, 22.3],
      [114.2, 22.3],
      [114.2000001, 22.3],
      [114.2, 22.3],
    ],
  ]);
  const unclosed = feature({ BaseHeight: 1, TopHeight: 5 }, [square(114.21, 22.3)[0].slice(0, 4)]);
  const outcome = normalizeHkBuildings([sliver, unclosed]);
  assert.deepEqual(outcome.stats.rejected, [{ reason: "invalid-rings", count: 1 }]);
  assert.equal(outcome.stats.repairedRings, 1);
  const ring = outcome.buildings[0].polygons[0][0];
  assert.deepEqual(ring[0], ring[ring.length - 1]);
});

test("short edges survive; only a real crossing is rejected", () => {
  // LandsD footprints carry centimetre-scale edges. A tolerance-based
  // orientation test reads every cross product on such an edge as collinear
  // and misreports a crossing (11,738 false rejections on the 2026-11-19
  // release, this tower among them); the HK check rejects only proper crossings.
  const tower1105760360 = [
    [114.1023422067, 22.4302878837],
    [114.1023359149, 22.4302466025],
    [114.1023966483, 22.4302397312],
    [114.1023977486, 22.4302530336],
    [114.1023849158, 22.4302549693],
    [114.1023876304, 22.4302829559],
    [114.1023431973, 22.4302883357],
    [114.1023422224, 22.4302884578],
    [114.1023422067, 22.4302878837],
  ];
  const d = 20 / 111_320;
  const [lng, lat] = [114.16, 22.28];
  const bowtie = [
    [lng, lat],
    [lng + d, lat + d],
    [lng + d, lat],
    [lng, lat + d],
    [lng, lat],
  ];
  const outcome = normalizeHkBuildings([
    feature({ BaseHeight: 1, TopHeight: 5 }, [tower1105760360]),
    feature({ BaseHeight: 1, TopHeight: 5 }, [bowtie]),
  ]);
  assert.equal(outcome.buildings.length, 1);
  assert.deepEqual(outcome.stats.rejected, [{ reason: "invalid-rings", count: 1 }]);
});

test("non-Active records and unknown block types are rejected and counted", () => {
  const outcome = normalizeHkBuildings([
    feature({ Status: "Demolished", BaseHeight: 1, TopHeight: 5 }),
    feature({ BuildingBlockType: "Spaceport", BaseHeight: 1, TopHeight: 5 }),
  ]);
  assert.equal(outcome.buildings.length, 0);
  assert.deepEqual(outcome.stats.rejected, [
    { reason: "inactive", count: 1 },
    { reason: "unknown-block-type", count: 1 },
  ]);
});

test("the streaming splitter yields every feature of a pretty-printed file split anywhere", async () => {
  const text = JSON.stringify(
    { type: "FeatureCollection", name: "Building", features: [gpo, { ...kamYuen, properties: { ...kamYuen.properties, BuildingNameEN: 'a "quoted" } {name' } }] },
    null,
    "\t",
  );
  async function* chunks(size: number) {
    for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size);
  }
  for (const size of [1, 7, 4096]) {
    const features = [];
    for await (const value of featuresFromGeoJsonChunks(chunks(size))) features.push(value);
    assert.equal(features.length, 2);
    assert.equal((features[1] as typeof kamYuen).properties.BuildingNameEN, 'a "quoted" } {name');
  }
});

test("the release date comes from the served filename", () => {
  assert.equal(releaseFromFilename("Building_Outline_Public_v20261119_Building_converted.geojson"), "2026-11-19");
  assert.throws(() => releaseFromFilename("Building.geojson"));
});
