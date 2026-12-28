import { expect, test } from "vitest";
import { FLOOD_KEY, floodCheck, readZones } from "../src/checks/flood";
import { home, NOW } from "./homes";

const zone = (FLD_ZONE: string, SFHA_TF: string, ZONE_SUBTY: string | null = null) => ({ FLD_ZONE, SFHA_TF, ZONE_SUBTY });

test.each([
  ["high risk", [zone("AE", "T")], "fail", "High risk"],
  ["on a boundary, the worse zone counts", [zone("X", "F"), zone("AE", "T")], "fail", "High risk"],
  ["500-year zone", [zone("X", "F", "0.2 PCT ANNUAL CHANCE FLOOD HAZARD")], "pass", "Moderate risk"],
  ["minimal", [zone("X", "F", "AREA OF MINIMAL FLOOD HAZARD")], "pass", "Low risk"],
  ["not studied", [zone("D", "F")], "unknown", null],
  ["not mapped", [], "unknown", null],
] as const)("%s", (_name, zones, status, display) => {
  expect(readZones([...zones])).toMatchObject({ status, display });
});

test("an outage or a home with no location is unknown", async () => {
  const check = floodCheck({ getJson: async () => { throw new Error("HTTP 503"); } });
  const facts = await check.run([home({ id: "a" }), home({ id: "b", lat: null })], { avoid_flood_zone: true }, NOW);
  expect([facts.get("a")?.[FLOOD_KEY]?.status, facts.get("b")?.[FLOOD_KEY]?.status]).toEqual(["unknown", "unknown"]);
});
