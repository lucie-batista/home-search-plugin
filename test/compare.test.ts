import { expect, test } from "vitest";
import type { LocationCheck } from "../src/checks/check";
import { compareHomes } from "../src/compare";
import { home, NOW } from "./homes";

const row = (rows: { label: string; cells: unknown[] }[], label: string) => rows.find((r) => r.label === label)?.cells;

test("marks the lowest price only when every price is known", async () => {
  const facts = async (...homes: ReturnType<typeof home>[]) => (await compareHomes(homes, {}, {}, [], NOW)).rows;
  const cheap = home({ id: "a", price: 1500 });
  expect(row(await facts(cheap, home({ price: 1800 })), "Rent per month")).toMatchObject([{ text: "$1,500", best: "Lowest" }, { best: null }]);
  expect(row(await facts(cheap, home({ price: null, priceCaveat: "Per bedroom" })), "Rent per month"))
    .toMatchObject([{ best: null }, { text: "Unclear", detail: "Per bedroom" }]);
  expect(row(await facts(cheap, home({ price: 1400, priceMax: 1900 })), "Rent per month"))
    .toMatchObject([{ best: null }, { text: "$1,400 to $1,900" }]);
});

test("says what a listing leaves out, and drops rows no listing fills", async () => {
  const { rows: facts } = await compareHomes(
    [home({ id: "a", sqft: 700, yearBuilt: null }), home({ id: "b", sqft: null, yearBuilt: null })], {}, {}, [], NOW,
  );
  expect(row(facts, "Size")).toMatchObject([{ text: "700 sq ft", best: null }, { text: "Not stated" }]);
  expect(row(facts, "Year built")).toBeUndefined();
});

test("gives a row to answers that differ, and one line to those that do not", async () => {
  const homes = [
    home({ id: "a", description: "Dogs allowed.", features: [] }),
    home({ id: "b", description: "No pets.", features: [] }),
  ];
  const result = await compareHomes(
    homes, { max_price: 5000, pets: ["dogs"] }, { features: [{ label: "Pool", terms: ["pool"] }] }, [], NOW,
  );
  expect(result.rows.slice(0, 2).map((r) => r.label)).toEqual(["Rent per month", "Allows dogs"]);
  expect(row(result.rows, "Pool")).toBeUndefined();
  expect(row(result.rows, "Allows dogs")).toMatchObject([
    { text: "Yes", detail: "Listing says: “Dogs allowed.”" }, { text: "No", status: "fail" },
  ]);
  expect(result.allMeet).toEqual(["Up to $5,000"]);
  expect(result.noneSay).toEqual(["Pool"]);
});

test("checks every home's location, including ones that fail", async () => {
  const check: LocationCheck = {
    maxHomes: 1, batches: 1, applies: (c) => c.avoid_flood_zone === true,
    run: async (homes) => new Map(homes.map((h) => [h.id, {
      avoid_flood_zone: { status: h.id === "a" ? "fail" : "pass", display: h.id === "a" ? "High risk" : "Low risk", note: null, source: "FEMA flood map", checkedAt: "" },
    }])),
  };
  const result = await compareHomes([home({ id: "a" }), home({ id: "b" })], { avoid_flood_zone: true }, {}, [check], NOW);
  expect(result.rows[1]?.cells.map((c) => c.text)).toEqual(["High risk", "Low risk"]);
  expect(result.sources).toEqual(["FEMA flood map"]);
});
