import assert from "node:assert/strict";
import test from "node:test";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { buildingHeightM } from "../../../app/lib/shadowField/geometry";
import {
  buildHkTiles,
  encodeHkTile,
  HK_TILE_LAYER,
  hkTileKey,
  hkTilePointerKey,
  tileForLngLat,
} from "../src/hk-tiles";
import type { HkBuilding } from "../src/sources/buildings/hk-landsd";

/**
 * The tile half of K1: buildings go out as one MVT layer named `building`
 * whose `render_height` is the policy height, so the client's
 * `prismsFromTileFeatures` / `buildingHeightM` read them unchanged.
 */

function building(hkId: number, lng: number, lat: number, heightM: number | null, heightSource: HkBuilding["heightSource"]): HkBuilding {
  const d = 30 / 111_320;
  return {
    hkId,
    csuid: `CSU${hkId}`,
    block: "Tower",
    baseHeightMpd: 3.9,
    topHeightMpd: heightM === null ? null : 3.9 + heightM,
    storeys: null,
    nameEn: null,
    nameTc: null,
    heightM,
    heightSource,
    polygons: [
      [
        [
          [lng, lat],
          [lng + d, lat],
          [lng + d, lat + d],
          [lng, lat + d],
          [lng, lat],
        ],
      ],
    ],
  };
}

// General Post Office and Tregunter Tower 3 heights (TRACK_K § A), side by side in Central.
const gpo = building(1, 114.1590, 22.2840, 26.2, "source");
const tregunter = building(2, 114.1596, 22.2840, 181.8, "source");
const unknown = building(3, 114.1602, 22.2840, null, "unknown");

function decode(bytes: Uint8Array) {
  const layer = new VectorTile(new PbfReader(bytes)).layers[HK_TILE_LAYER];
  return Array.from({ length: layer.length }, (_, i) => layer.feature(i));
}

test("a z16 tile round-trips the policy heights through buildingHeightM", () => {
  const [x, y] = tileForLngLat(114.1596, 22.2841, 16);
  const bytes = encodeHkTile([gpo, tregunter], 16, x, y);
  assert.ok(bytes);
  const features = decode(bytes!);
  const heights = features
    .map((feature) => [feature.properties.hk_id, buildingHeightM(feature.properties)])
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  assert.deepEqual(heights, [
    [1, 26.2],
    [2, 181.8],
  ]);
  for (const feature of features) {
    assert.equal(feature.properties.render_min_height, 0);
    assert.equal(feature.properties.block, "Tower");
    assert.equal(feature.type, 3);
  }
});

test("an unknown height ships without render_height, so the client default applies", () => {
  const [x, y] = tileForLngLat(114.1602, 22.2841, 16);
  const features = decode(encodeHkTile([unknown], 16, x, y)!);
  assert.equal(features.length, 1);
  assert.equal(features[0].properties.render_height, undefined);
});

test("an empty tile encodes to nothing", () => {
  assert.equal(encodeHkTile([gpo], 16, 0, 0), null);
});

test("buildHkTiles covers z13–16, is deterministic, and names a content-addressed generation", () => {
  const first = buildHkTiles([gpo, tregunter, unknown], { release: "2026-11-19" });
  const second = buildHkTiles([unknown, tregunter, gpo], { release: "2026-11-19" });
  assert.match(first.generation, /^hk-bld-2026-11-19-[a-f0-9]{12}$/);
  assert.equal(first.generation, second.generation);
  assert.deepEqual(
    [...new Set(first.tiles.map((tile) => tile.z))].sort(),
    [13, 14, 15, 16],
  );
  assert.deepEqual(first.manifest.counts.byHeightSource, { source: 2, unknown: 1 });
  assert.equal(first.manifest.minzoom, 13);
  assert.equal(first.manifest.maxzoom, 16);
  assert.equal(first.manifest.layer, "building");
  assert.ok(first.manifest.bounds.west <= 114.159 && first.manifest.bounds.east >= 114.1602);
  assert.equal(first.manifest.tiles.count, first.tiles.length);
  assert.equal(first.pointer.generation, first.generation);
  assert.equal(first.pointer.manifestPath, hkTileKey(first.generation, "manifest.json"));
  assert.equal(hkTilePointerKey, "tiles/hk-buildings/current.json");
});

test("the manifest states the height method and the slope limitation", () => {
  const { manifest } = buildHkTiles([gpo], { release: "2026-11-19" });
  const notes = manifest.notes.join(" ");
  assert.match(notes, /TopHeight − BaseHeight/);
  assert.match(notes, /slope/);
  assert.match(notes, /fallback/);
});

test("the per-tile budget fails the build instead of shipping an oversized tile", () => {
  assert.throws(
    () => buildHkTiles([gpo, tregunter], { release: "2026-11-19", maxTileBytes: 10 }),
    /exceeds the per-tile budget/,
  );
});
