import { expect, test, vi } from "vitest";
import { metersToLine } from "../src/checks/geometry";
import { isBlankMap, MAX_REQUESTS, openData } from "../src/checks/http";
import { nearbyKey, placesCheck, ROADS_KEY } from "../src/checks/places";
import { home, NOW } from "./homes";

/** 0.001 degrees of latitude is about 111 meters. */
const near = home({ id: "near", lat: 40, lng: -74 });
const far = home({ id: "far", lat: 40.1, lng: -74 });
const nowhere = home({ id: "nowhere", lat: null });
const store = { attributes: { Store_Name: "Key Food" }, geometry: { x: -74, y: 40.003 } };
const grocery = { place: "grocery" as const, max_miles: 0.5 };

const check = async (answer: unknown, criteria = { nearby: [grocery] } as object) => {
  const getJson = vi.fn(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const facts = await placesCheck({ getJson }).run([near, far, nowhere], criteria, NOW);
  const key = "avoid_major_roads" in criteria ? ROADS_KEY : nearbyKey(grocery);
  return { getJson, fact: (id: string) => facts.get(id)?.[key] };
};

test("measures to the closest part of a line, not its corners", () => {
  expect(metersToLine(near, [[-74.01, 40.001], [-73.99, 40.001]])).toBeCloseTo(111, 0);
});

test("finds the nearest place for every home with one request", async () => {
  const { fact, getJson } = await check({ features: [store] });
  expect(fact("near")).toMatchObject({ status: "pass", display: "0.2 mi", note: "To Key Food, in a straight line", source: "USDA store list" });
  expect(fact("far")).toMatchObject({ status: "fail", display: "Over 0.5 mi" });
  expect(fact("nowhere")).toMatchObject({ status: "unknown", source: null });
  expect(getJson).toHaveBeenCalledTimes(1);
});

test("missing data is unknown, never a fail", async () => {
  expect((await check({ features: [] })).fact("near")?.status).toBe("unknown");
  expect((await check({ features: [store], exceededTransferLimit: true })).fact("far")?.status).toBe("unknown");
  expect((await check({ error: { code: 400 } })).fact("near")?.status).toBe("unknown");
  expect((await check(new Error("HTTP 503"))).fact("near")?.status).toBe("unknown");
});

test("no road near a home is quiet only if the map has roads further out", async () => {
  const far = { features: [{ attributes: { RouteName: "Main", F_SYSTEM: 3, AADT: 9000 }, geometry: { paths: [[[-97.8, 30.3], [-97.8, 30.31]]] } }] };
  const statusWhen = async (wider: object) => {
    const getJson = vi.fn().mockResolvedValueOnce({ features: [] }).mockResolvedValueOnce(wider);
    const facts = await placesCheck({ getJson }).run([home({ id: "a" })], { avoid_major_roads: true }, NOW);
    return facts.get("a")?.[ROADS_KEY]?.status;
  };
  expect(await statusWhen(far)).toBe("pass");
  expect(await statusWhen({ features: [] })).toBe("unknown");
});

test("an error inside a successful reply is a failure", async () => {
  const fetchFn = vi.fn(async () => Response.json({ error: { code: 500 } }));
  await expect(openData((_key, load) => load(), async () => true, fetchFn).getJson("fema", "https://example.test")).rejects.toThrow("error");
  expect(fetchFn).toHaveBeenCalledTimes(2);
});

test("a blank map is not mistaken for an answer worth saving", () => {
  expect(isBlankMap({ features: [] })).toBe(true);
  expect(isBlankMap({ features: [{}] })).toBe(false);
  // An empty listing search is saved, because asking again costs a request.
  expect(isBlankMap([])).toBe(false);
});

test("a home inside a park is next to it", async () => {
  const rings = [[[-74.1, 39.9], [-73.9, 39.9], [-73.9, 40.05], [-74.1, 40.05], [-74.1, 39.9]]];
  expect((await check({ features: [{ attributes: {}, geometry: { rings } }] })).fact("near")?.display).toBe("Under 0.1 mi");
});

test("flags a home beside a major road", async () => {
  const road = (F_SYSTEM: number, lat: number) => ({
    attributes: { RouteName: null, F_SYSTEM, AADT: 22797 }, geometry: { paths: [[[-74.01, lat], [-73.99, lat]]] },
  });
  const near = async (...features: object[]) => (await check({ features }, { avoid_major_roads: true })).fact("near");
  expect(await near(road(3, 40.0003))).toMatchObject({
    status: "fail", display: "Busy road about 100 ft away", note: "About 23,000 vehicles a day",
  });
  // About 220 meters: too far to matter for a street, but not for a highway.
  expect(await near(road(3, 40.002))).toMatchObject({ status: "pass", display: "No busy road nearby" });
  expect(await near(road(1, 40.002))).toMatchObject({ status: "fail", display: "Highway about 750 ft away" });
});

test("retries a slow government map once, but never a volunteer-run one", async () => {
  const fetchFn = vi.fn(async () => Response.json({ ok: true })).mockRejectedValueOnce(new Error("timeout"));
  const client = openData((_key, load) => load(), async () => true, fetchFn);
  expect(await client.getJson("fema", "https://example.test")).toEqual({ ok: true });
  fetchFn.mockClear().mockRejectedValueOnce(new Error("timeout"));
  await expect(client.getJson("valhalla", "https://example.test")).rejects.toThrow("timeout");
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

test("stops asking maps when time runs out", async () => {
  vi.useFakeTimers();
  try {
    const fetchFn = vi.fn(async () => Response.json({}));
    const client = openData((_key, load) => load(), async () => true, fetchFn);
    vi.advanceTimersByTime(41_000);
    await expect(client.getJson("fema", "https://example.test")).rejects.toThrow("out of time");
    expect(fetchFn).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test("stops before a search uses up the Worker's requests", async () => {
  const fetchFn = vi.fn(async () => Response.json({}));
  const client = openData((_key, load) => load(), async () => true, fetchFn);
  for (let i = 0; i < MAX_REQUESTS; i++) await client.getJson("fema", `https://example.test/${i}`);
  await expect(client.getJson("fema", "https://example.test/last")).rejects.toThrow("too many requests");
  expect(fetchFn).toHaveBeenCalledTimes(MAX_REQUESTS);
});

test("asks for subways apart from other trains, and names a commuter rail station as one", async () => {
  const asked: string[] = [];
  const check = placesCheck({
    getJson: async (_service: string, url: string) => {
      asked.push(new URL(url).searchParams.get("where")!);
      return { features: [{ attributes: { stop_name: "Long Island City", stop_type: "2" }, geometry: { x: -97.74, y: 30.27 } }] };
    },
  });
  const near = (place: "subway" | "train") => ({ place, max_miles: 0.5 });
  const facts = await check.run([home({ id: "a", lat: 30.27, lng: -97.74 })], { nearby: [near("subway"), near("train")] }, NOW);
  expect(asked).toEqual(["stop_type IN ('0','1')", "stop_type IN ('0','1','2')"]);
  expect(facts.get("a")?.["near:train:0.5"]?.note).toBe("To Long Island City (commuter or regional rail), in a straight line");
});

test("does not ask for roads that the parks map lists as parks", async () => {
  let where = "";
  const getJson = async (_service: string, url: string) => {
    where = new URL(url).searchParams.get("where")!;
    return { features: [] };
  };
  await placesCheck({ getJson }).run([near], { nearby: [{ place: "park", max_miles: 0.5 }] }, NOW);
  expect(where).toContain("Unit_Nm NOT LIKE '% Parkway' OR Unit_Nm LIKE '% Park and Parkway'");
  expect(where).toContain("NOT LIKE '% Expressway'");
});
