import { expect, test, vi } from "vitest";
import { bands, commuteCheck, commuteKey, inPolygon } from "../src/checks/commute";
import { openData } from "../src/checks/http";
import { home, NOW } from "./homes";

/** A square around 0,0 of the given half-width. */
const square = (r: number): [number, number][] => [[-r, -r], [r, -r], [r, r], [-r, r], [-r, -r]];
const area = (sizes: Record<number, number>) => ({
  features: Object.entries(sizes).map(([time, r]) => ({
    properties: { contour: Number(time) }, geometry: { type: "Polygon", coordinates: [square(r)] },
  })),
});
const place = [{ lat: "0", lon: "0", display_name: "Office, Main St, Austin, Texas" }];
const commute = { to: "Office, Austin, TX", max_minutes: 20, by: "drive" as const };
const homes = [home({ id: "near", lat: 0, lng: 0.5 }), home({ id: "far", lat: 0, lng: 3.5 }), home({ id: "none", lat: null })];

test("finds points in areas, but not in their holes", () => {
  expect(inPolygon(0, 0, [square(2)])).toBe(true);
  expect(inPolygon(3, 0, [square(2)])).toBe(false);
  expect(inPolygon(0, 0, [square(2), square(1)])).toBe(false);
});

test("always draws the limit the user gave", () => {
  expect(bands(20)).toEqual([10, 15, 20, 30]);
  for (let max = 5; max <= 60; max++) {
    expect(bands(max)).toContain(max);
    expect(bands(max)).toEqual(bands(max).toSorted((a, b) => a - b));
    // The service rejects the whole request if any time is over an hour.
    expect(Math.max(...bands(max))).toBeLessThanOrEqual(60);
  }
});

test("checks every home with one routing request", async () => {
  const getJson = vi.fn(async (service: string) => (service === "nominatim" ? place : area({ 10: 1, 15: 2, 20: 3, 30: 4 })));
  const facts = await commuteCheck({ getJson }).run(homes, { commutes: [commute] }, NOW);
  const key = commuteKey(commute);
  expect(facts.get("near")?.[key]).toMatchObject({ status: "pass", display: "Under 10 min", note: expect.stringContaining("without traffic") });
  expect(facts.get("far")?.[key]).toMatchObject({ status: "fail", display: "About 20–30 min" });
  expect(facts.get("none")?.[key]).toMatchObject({ status: "unknown", source: null });
  expect(getJson).toHaveBeenCalledTimes(2);
});

test("an outage, an unknown place or transit is unknown, never a fail", async () => {
  const status = async (getJson: () => Promise<unknown>, by: "drive" | "transit" = "drive") => {
    const c = { ...commute, by };
    return (await commuteCheck({ getJson }).run(homes, { commutes: [c] }, NOW)).get("near")?.[commuteKey(c)]?.status;
  };
  expect(await status(async () => { throw new Error("HTTP 429"); })).toBe("unknown");
  expect(await status(async () => [])).toBe("unknown");
  expect(await status(async () => ({ surprise: true }))).toBe("unknown");
  expect(await status(async () => place, "transit")).toBe("unknown");
});

test("does not call a map service out of turn", async () => {
  const fetchFn = vi.fn();
  const client = openData((_key, load) => load(), async () => false, fetchFn);
  await expect(client.getJson("nominatim", "https://example.test")).rejects.toThrow("queue is full");
  expect(fetchFn).not.toHaveBeenCalled();
});
