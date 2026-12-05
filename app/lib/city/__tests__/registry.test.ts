import { describe, expect, it } from "vitest";
import { CITIES, cityAt, cityFor } from "../registry";

/** A small box around a point, the shape a route calculation asks about. */
function around(lat: number, lng: number, d = 0.01) {
  return { south: lat - d, west: lng - d, north: lat + d, east: lng + d };
}

describe("cityFor", () => {
  it("answers New York for a Midtown bbox", () => {
    expect(cityFor(around(40.758, -73.9855))).toBe("nyc");
  });

  it("answers Hong Kong for a Central bbox", () => {
    expect(cityFor(around(22.2809, 114.1597))).toBe("hk");
  });

  it("answers no city for Tokyo", () => {
    expect(cityFor(around(35.68, 139.76))).toBeNull();
  });

  it("decides by the bbox centre, so a box straddling the NYC edge goes to its centre's side", () => {
    // Centre just outside the NYC rectangle (west of -74.27), box reaching into it.
    expect(cityFor({ south: 40.6, west: -74.4, north: 40.7, east: -74.2 })).toBeNull();
    // Centre just inside.
    expect(cityFor({ south: 40.6, west: -74.3, north: 40.7, east: -74.1 })).toBe("nyc");
  });

  it("is coarse: northern Shenzhen inside the HK rectangle still reads as hk", () => {
    // HK data providers decline where they publish no coverage; the registry
    // only decides which city's datasets are worth asking about.
    expect(cityFor(around(22.54, 114.05))).toBe("hk");
  });
});

describe("cityAt", () => {
  it("agrees with cityFor on points", () => {
    expect(cityAt(-73.9855, 40.758)).toBe("nyc");
    expect(cityAt(114.1597, 22.2809)).toBe("hk");
    expect(cityAt(139.76, 35.68)).toBeNull();
  });
});

describe("CITIES", () => {
  it("carries each city's own clock", () => {
    expect(CITIES.nyc.zone).toBe("America/New_York");
    expect(CITIES.hk.zone).toBe("Asia/Hong_Kong");
  });

  it("keeps the NYC rectangle the shed permits already use", () => {
    expect(CITIES.nyc.bounds).toEqual({ south: 40.47, west: -74.27, north: 40.93, east: -73.68 });
  });
});
