import { expect, test, vi } from "vitest";
import { neighborhoodCheck } from "../src/checks/neighborhood";
import { searchHomes } from "../src/search";
import type { ListingProvider } from "../src/types";
import { home, NOW, request } from "./homes";

const point = [{ category: "place", lat: "37.80", lon: "-122.417", geojson: { type: "Point", coordinates: [-122.417, 37.8] } }];
const square = [{ category: "place", lat: "37.80", lon: "-122.417", geojson: { type: "Polygon", coordinates: [[[-122.43, 37.79], [-122.41, 37.79], [-122.41, 37.81], [-122.43, 37.81], [-122.43, 37.79]]] } }];
const sale = (id: string, lat: number | null) =>
  home({ id, address: `${id} Example St`, mode: "buy", city: "San Francisco", state: "CA", lat, lng: -122.417 });
const homes = [sale("in", 37.801), sale("edge", 37.813), sale("far", 37.75), sale("none", null)];
const wanted = { neighborhoods: ["Russian Hill"] };

const statuses = async (answer: () => unknown, criteria = wanted) => {
  const facts = await neighborhoodCheck({ getJson: async () => answer() }).run(homes, criteria, NOW);
  return homes.map((h) => facts.get(h.id)?.neighborhoods?.status);
};

test("with only a center point, near passes with a condition, far fails and between is unknown", async () => {
  expect(await statuses(() => point)).toEqual(["pass", "unknown", "fail", "unknown"]);
  const facts = await neighborhoodCheck({ getJson: async () => point }).run(homes, wanted, NOW);
  expect(facts.get("in")?.neighborhoods?.limit).toBe("0.1 mi from the center of Russian Hill, so confirm the neighborhood");
});

test("an outline gives a plain yes or no", async () => {
  expect(await statuses(() => square)).toEqual(["pass", "fail", "fail", "unknown"]);
});

test("a bus stop with the same name, no answer or an outage is unknown, never a fail", async () => {
  expect(new Set(await statuses(() => [{ ...point[0], category: "highway" }]))).toEqual(new Set(["unknown"]));
  expect(new Set(await statuses(() => []))).toEqual(new Set(["unknown"]));
  expect(new Set(await statuses(() => { throw new Error("HTTP 429"); }))).toEqual(new Set(["unknown"]));
});

test("does not ask the map when listings name their neighborhood", async () => {
  const getJson = vi.fn();
  await neighborhoodCheck({ getJson }).run([home({ neighborhood: "Zilker" })], wanted, NOW);
  expect(getJson).not.toHaveBeenCalled();
});

test("a search leaves out homes across town and puts the nearest first", async () => {
  const provider: ListingProvider = { name: "RentCast", scarce: true, modes: ["buy"], search: async () => ({ homes, complete: true }) };
  const outcome = await searchHomes(
    request({ mode: "buy", location: { city: "San Francisco", state: "CA" }, mustHaves: wanted }),
    [provider], NOW, [neighborhoodCheck({ getJson: async () => point })],
  );
  expect(outcome.matches.map((m) => m.home.id)[0]).toBe("in");
  expect(outcome.matches[0]?.tradeoff).toContain("the center of Russian Hill");
  expect(outcome.matches.map((m) => m.home.id)).not.toContain("far");
});
