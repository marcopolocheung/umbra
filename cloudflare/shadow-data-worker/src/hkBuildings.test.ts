import { describe, expect, it } from "vitest";
import worker, { requestedKey } from "./index";

// Track K, K1: the LandsD building tiles share the navigation bucket under
// tiles/hk-buildings/, behind the same strict allow-list as navigation/nyc/.
const generation = "hk-bld-2026-11-19-89b60a951527";

function key(path: string): string | undefined {
  return requestedKey(new URL(`https://data.example.com${path}`));
}

describe("hk-buildings allow-list", () => {
  it("serves the pointer, the manifest, the tile index and z13–16 tiles", () => {
    expect(key("/tiles/hk-buildings/current.json")).toBe("tiles/hk-buildings/current.json");
    for (const file of ["manifest.json", "tiles.json", "13/6690/3571.pbf", "16/53528/28573.pbf"]) {
      expect(key(`/tiles/hk-buildings/${generation}/${file}`)).toBe(`tiles/hk-buildings/${generation}/${file}`);
    }
  });

  it("refuses other zooms, non-integer coordinates, other files and other generations", () => {
    for (const path of [
      `/tiles/hk-buildings/${generation}/12/3345/1785.pbf`,
      `/tiles/hk-buildings/${generation}/17/107056/57146.pbf`,
      `/tiles/hk-buildings/${generation}/16/53528/28573.5.pbf`,
      `/tiles/hk-buildings/${generation}/16/-1/28573.pbf`,
      `/tiles/hk-buildings/${generation}/16/53528/28573.json`,
      `/tiles/hk-buildings/${generation}/pointer.json`,
      `/tiles/hk-buildings/${generation}/16/53528/../28573.pbf`,
      "/tiles/hk-buildings/hk-bld-latest/manifest.json",
      "/tiles/hk-buildings/",
      "/tiles/other/current.json",
    ]) {
      expect(key(path), path).toBeUndefined();
    }
  });
});

function bucket(objects: Record<string, string>) {
  const calls: string[] = [];
  return {
    calls,
    async head(objectKey: string) {
      calls.push(`head:${objectKey}`);
      return objectKey in objects ? { httpEtag: '"etag"' } : null;
    },
    async get(objectKey: string) {
      calls.push(`get:${objectKey}`);
      if (!(objectKey in objects)) return null;
      const bytes = new TextEncoder().encode(objects[objectKey]);
      return {
        httpEtag: '"etag"',
        size: bytes.length,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
      };
    },
  };
}

function env() {
  const navigation = bucket({
    "tiles/hk-buildings/current.json": "{}",
    [`tiles/hk-buildings/${generation}/16/53528/28573.pbf`]: "pbf",
  });
  const shadow = bucket({});
  return {
    navigation,
    shadow,
    env: {
      NAVIGATION_DATA: navigation,
      SHADOW_TILES: shadow,
      ALLOWED_ORIGIN: "https://shademapnav.vercel.app",
      LEGACY_GENERATIONS: "",
    } as unknown as Env,
  };
}

function get(path: string) {
  return new Request(`https://data.example.com${path}`, { headers: { Origin: "https://shademapnav.vercel.app" } });
}

describe("hk-buildings delivery", () => {
  it("serves tiles from the navigation bucket as uncompressed protobuf, immutable, with CORS", async () => {
    const { env: bindings, navigation, shadow } = env();
    const response = await worker.fetch(get(`/tiles/hk-buildings/${generation}/16/53528/28573.pbf`), bindings);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/x-protobuf");
    expect(response.headers.get("Content-Encoding")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("https://shademapnav.vercel.app");
    expect(navigation.calls).toContain(`get:tiles/hk-buildings/${generation}/16/53528/28573.pbf`);
    expect(shadow.calls).toEqual([]);
  });

  it("short-caches the pointer", async () => {
    const { env: bindings } = env();
    const response = await worker.fetch(get("/tiles/hk-buildings/current.json"), bindings);
    expect(response.headers.get("Content-Type")).toBe("application/json");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=60");
  });
});
