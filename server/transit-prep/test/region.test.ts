import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { generationId } from "../src/build";
import { publishPlan } from "../src/publish";

// A generation's region is part of its id, and the published keys and pointer
// follow from it: one bucket can hold every city without one city's pointer
// ever naming another's generation (docs/tracks/TRACK_T.md § T0).

const feeds = [{ id: "subway", version: "v1", startDate: "20260101", endDate: "20261231", sha256: "a".repeat(64) }];
const shards = [{ key: "subway.json", sha256: "b".repeat(64) }];
const at = new Date("2026-12-04T12:00:00Z");

test("generation ids default to New York, unchanged", () => {
  assert.match(generationId(feeds, shards, at), /^nyc-2026-12-04-[a-f0-9]{12}$/);
});

test("a Hong Kong generation id carries its region and the same content hash", () => {
  const nyc = generationId(feeds, shards, at);
  const hk = generationId(feeds, shards, at, "hk");
  assert.match(hk, /^hk-2026-12-04-[a-f0-9]{12}$/);
  assert.equal(hk.slice(-12), nyc.slice(-12));
});

async function seedGeneration(generation: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "tp-region-"));
  const directory = join(root, "normalized", generation);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "manifest.json"), JSON.stringify({ generation, shards: [{ key: "subway.json" }] }));
  await writeFile(join(directory, "subway.json"), "{}");
  return root;
}

async function planFor(generation: string) {
  const root = await seedGeneration(generation);
  const previous = process.env.TRANSIT_PREP_ROOT;
  process.env.TRANSIT_PREP_ROOT = root;
  try {
    const plan = await publishPlan(generation);
    const pointer = JSON.parse(await readFile(join(root, "normalized", generation, "current.json"), "utf8"));
    return { plan, pointer };
  } finally {
    if (previous === undefined) delete process.env.TRANSIT_PREP_ROOT;
    else process.env.TRANSIT_PREP_ROOT = previous;
  }
}

test("a New York generation still publishes under transit/nyc", async () => {
  const generation = "nyc-2026-12-04-0123456789ab";
  const { plan, pointer } = await planFor(generation);
  assert.deepEqual(
    plan.objects.map((object) => object.key),
    [
      `transit/nyc/${generation}/subway.json`,
      `transit/nyc/${generation}/manifest.json`,
      "transit/nyc/current.json",
    ],
  );
  assert.equal(pointer.dataset, "nyc-transit");
  assert.equal(pointer.manifestPath, `transit/nyc/${generation}/manifest.json`);
});

test("a Hong Kong generation publishes under transit/hk with an hk-transit pointer", async () => {
  const generation = "hk-2026-12-04-0123456789ab";
  const { plan, pointer } = await planFor(generation);
  assert.deepEqual(
    plan.objects.map((object) => object.key),
    [
      `transit/hk/${generation}/subway.json`,
      `transit/hk/${generation}/manifest.json`,
      "transit/hk/current.json",
    ],
  );
  assert.equal(pointer.dataset, "hk-transit");
  assert.equal(pointer.manifestPath, `transit/hk/${generation}/manifest.json`);
});

test("a prefix override left pointing at another city cannot publish over it", async () => {
  // A leftover R2_TRANSIT_PREFIX=transit/nyc must not let an HK generation
  // overwrite New York's current.json.
  const previous = process.env.R2_TRANSIT_PREFIX;
  process.env.R2_TRANSIT_PREFIX = "transit/nyc";
  try {
    await assert.rejects(() => planFor("hk-2026-12-04-0123456789ab"), /R2_TRANSIT_PREFIX/);
    const { plan } = await planFor("nyc-2026-12-04-0123456789ab");
    assert.equal(plan.objects.at(-1)?.key, "transit/nyc/current.json");
    process.env.R2_TRANSIT_PREFIX = "staging/transit/hk";
    const staged = await planFor("hk-2026-12-04-0123456789ab");
    assert.equal(staged.plan.objects.at(-1)?.key, "staging/transit/hk/current.json");
  } finally {
    if (previous === undefined) delete process.env.R2_TRANSIT_PREFIX;
    else process.env.R2_TRANSIT_PREFIX = previous;
  }
});

test("publish refuses a generation whose region it cannot name", async () => {
  await assert.rejects(() => planFor("tokyo-2026-12-04-0123456789ab"), /region/);
});
