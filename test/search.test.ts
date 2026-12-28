import type { Facts } from "../src/checks/check";
import { describe, expect, test, vi } from "vitest";
import { removeProtected } from "../src/fair-housing";
import { QuotaSpentError } from "../src/providers/rentcast";
import { addressKey, dedupe, onePerBuilding, rank, searchHomes, suggestRelaxations } from "../src/search";
import type { Home, ListingProvider } from "../src/types";
import { home, NOW, request } from "./homes";

const provider = (homes: Home[] | Error, name: Home["source"] = "HousingFeed"): ListingProvider => ({
  name, modes: ["rent"], search: vi.fn(async () => { if (homes instanceof Error) throw homes; return { homes, complete: true }; }),
});

describe("duplicates", () => {
  test("matches different spellings but not different units", () => {
    const a = addressKey(home({ address: "10 Example Street, Unit 1, Austin, TX 78701" }));
    expect(a).toBe(addressKey(home({ address: "10 Example St #1" })));
    expect(a).not.toBe(addressKey(home({ address: "10 Example St #2" })));
  });

  test("keeps the most recently seen record", () => {
    const old = home({ id: "old", lastSeen: "2026-12-01T00:00:00Z" });
    expect(dedupe([old, home({ id: "new" })]).map((h) => h.id)).toEqual(["new"]);
  });
});

describe("ranking", () => {
  test("drops known failures, keeps unknowns below confirmed homes", () => {
    const homes = [
      home({ id: "unknown" }),
      home({ id: "no", description: "No pets." }),
      home({ id: "yes", description: "Pet friendly." }),
    ];
    const matches = rank(homes, request({ mustHaves: { pets: ["dogs"] } }), NOW);
    expect(matches.map((m) => m.home.id)).toEqual(["yes", "unknown"]);
    expect(matches[1]?.tradeoff).toContain("Allows dogs");
  });

  test("nice-to-haves change the order but remove nothing", () => {
    const homes = [home({ id: "small", sqft: 500 }), home({ id: "big", sqft: 1200 })];
    const matches = rank(homes, request({ niceToHaves: { min_sqft: 1000 } }), NOW);
    expect(matches.map((m) => m.home.id)).toEqual(["big", "small"]);
  });

  test("flags old listings and puts them below fresh ones", () => {
    const homes = [home({ id: "old", listedDate: "2025-01-01T00:00:00Z" }), home({ id: "fresh" })];
    const matches = rank(homes, request(), NOW);
    expect(matches.map((m) => [m.home.id, m.stale])).toEqual([["fresh", false], ["old", true]]);
  });

  test("a fresh home with one unknown is not buried under old confirmed ones", () => {
    const old = home({ id: "old", description: "Pet friendly.", listedDate: "2025-01-01T00:00:00Z" });
    const matches = rank([old, home({ id: "fresh" })], request({ mustHaves: { pets: ["dogs"] } }), NOW);
    expect(matches.map((m) => m.home.id)).toEqual(["fresh", "old"]);
  });

  test("a commute that fails is dropped, and one not checked is unknown", () => {
    const commutes = [{ to: "Office, Austin, TX", max_minutes: 20, by: "drive" as const }];
    const key = "commute:drive:20:office, austin, tx";
    const fact = { display: "Over 30 min", note: null, source: "OpenStreetMap", checkedAt: "" };
    const facts = new Map([["far", { [key]: { ...fact, status: "fail" as const } }]]);
    const matches = rank([home({ id: "far" }), home({ id: "unchecked" })], request({ mustHaves: { commutes } }), NOW, facts);
    expect(matches.map((m) => [m.home.id, m.mustHaves[0]?.status])).toEqual([["unchecked", "unknown"]]);
  });

  test("an unclear price is unknown, with the reason", () => {
    const [match] = rank([home({ price: null, priceCaveat: "$900 per bedroom" })], request({ mustHaves: { max_price: 1000 } }), NOW);
    expect(match?.mustHaves[0]).toMatchObject({ status: "unknown", note: "$900 per bedroom" });
  });
});

test("a home whose one room is over budget is over budget", () => {
  const perRoom = home({ price: null, priceCaveat: "May be one room", priceFloor: 1450 });
  const budget = (max_price: number) => request({ mustHaves: { max_price } });
  expect(rank([perRoom], budget(1000), NOW)).toEqual([]);
  expect(rank([perRoom], budget(1500), NOW)[0]?.mustHaves[0]).toMatchObject({ status: "unknown", note: "May be one room" });
  expect(suggestRelaxations([perRoom], budget(1000), NOW)).toEqual([]);
});

test("moderate flood risk ranks below low risk, and the card says so", () => {
  const fact = (display: string, limit: string | null) =>
    ({ avoid_flood_zone: { status: "pass" as const, display, limit, note: null, source: "FEMA flood map", checkedAt: NOW.toISOString() } });
  const facts: Facts = new Map([["a", fact("Moderate risk", "Moderate flood risk")], ["b", fact("Low risk", null)]]);
  const ranked = rank([home({ id: "a" }), home({ id: "b" })], request({ mustHaves: { avoid_flood_zone: true } }), NOW, facts);
  expect(ranked.map((m) => [m.home.id, m.tradeoff])).toEqual([
    ["b", "Meets everything you asked for."], ["a", "Fits, with a condition: moderate flood risk."],
  ]);
});

test("a price range that goes over budget is a condition, not a plain yes", () => {
  const range = home({ price: 3495, priceMax: 6519 });
  const [match] = rank([range], request({ mustHaves: { max_price: 3500 } }), NOW);
  expect(match).toMatchObject({ tradeoff: "Fits, with a condition: priced up to $6,519.", mustHaves: [{ status: "pass", limit: "Priced up to $6,519" }] });
  expect(rank([range], request({ mustHaves: { max_price: 7000 } }), NOW)[0]?.mustHaves[0]?.limit).toBeNull();
});

test("a price the listing contradicts ranks below one unanswered question", () => {
  const doubtful = home({ id: "a", price: null, priceCaveat: "May be a fee", features: ["Pets: dogs"] });
  const matches = rank([doubtful, home({ id: "b" })], request({ mustHaves: { max_price: 2000, pets: ["dogs"] } }), NOW);
  expect(matches.map((m) => m.home.id)).toEqual(["b", "a"]);
});

test("cheapest first orders by price, but not above a home with fewer doubts", () => {
  const homes = [
    home({ id: "mid", price: 1700, features: ["Laundry"] }), home({ id: "low", price: 1500 }),
    home({ id: "doubtful", price: null, priceCaveat: "Per room" }),
  ];
  const order = (cheapestFirst: boolean) =>
    rank(homes, request({ cheapestFirst, niceToHaves: { features: [{ label: "Laundry", terms: ["laundry"] }] } }), NOW).map((m) => m.home.id);
  expect(order(true)).toEqual(["low", "mid", "doubtful"]);
  expect(order(false)).toEqual(["mid", "low", "doubtful"]);
});

test("shows one home per building and counts the rest", () => {
  const homes = [1, 2, 3].map((n) => home({ id: `u${n}`, address: `10 Example St #${n}, Austin, TX` }));
  const other = home({ id: "z", address: "99 Other Rd, Austin, TX" });
  const shown = onePerBuilding(rank([...homes, other], request(), NOW));
  expect(shown.map((m) => [m.home.id, m.moreInBuilding])).toEqual([["u1", 2], ["z", 0]]);
});

describe("no dead ends", () => {
  test("says what relaxing one requirement gains", () => {
    const homes = [home({ price: 2110 }), home({ price: 2190 }), home({ price: 2600, beds: 1 })];
    const wanted = request({ mustHaves: { max_price: 2000, min_beds: 2 } });
    expect(suggestRelaxations(homes, wanted, NOW)).toEqual(["Raising your maximum to $2,200 adds 2 homes."]);
  });

  test("asks more broadly only when nothing was found", async () => {
    const source = provider([]);
    source.search = vi.fn(async (r) => ({ homes: r.includeOld ? [home({ price: 2300 })] : [], complete: true }));
    const outcome = await searchHomes(request({ mustHaves: { max_price: 2000 } }), [source], NOW);
    expect(outcome).toMatchObject({ matches: [], suggestions: ["Raising your maximum to $2,300 adds 1 home."] });
  });
});

test("an older home that fits is shown rather than nothing", async () => {
  const old = home({ id: "old", listedDate: "2025-01-01T00:00:00Z" });
  const source = provider([]);
  source.search = vi.fn(async (r) => ({ homes: r.includeOld ? [old] : [], complete: true }));
  const outcome = await searchHomes(request(), [source], NOW);
  expect(outcome.matches[0]).toMatchObject({ home: { id: "old" }, stale: true });
});

test("checks more homes when too few of the first ones pass", async () => {
  const homes = Array.from({ length: 30 }, (_, i) => home({ id: String(i), address: `${i} Oak St, Austin, TX` }));
  const run = vi.fn(async (batch: Home[]): Promise<Facts> => new Map(batch.map((h) => [h.id, {
    avoid_flood_zone: { status: run.mock.calls.length > 1 ? "pass" as const : "fail" as const, display: "x", note: null, source: "FEMA", checkedAt: "" },
  }])));
  const check = { maxHomes: 12, batches: 3, applies: (c: object) => "avoid_flood_zone" in c, run };
  const outcome = await searchHomes(request({ mustHaves: { avoid_flood_zone: true } }), [provider(homes)], NOW, [check]);
  expect(run).toHaveBeenCalledTimes(2);
  expect(outcome.matches.map((m) => m.mustHaves[0]?.status)).toEqual(Array(5).fill("pass"));
});

test("leaves out rooms in shared homes", async () => {
  const homes = [home({ id: "room", propertyType: "room", price: 900 }), home({ id: "flat", address: "2 Elm St" })];
  const outcome = await searchHomes(request(), [provider(homes)], NOW);
  expect(outcome.matches.map((m) => m.home.id)).toEqual(["flat"]);
  expect(outcome.notes).toEqual(["1 listing for a room in a shared home was left out."]);
});

test("an unrealistic budget still learns the going rate", async () => {
  const source = provider([]);
  source.search = vi.fn(async (r) => ({ homes: r.mustHaves.max_price || !r.cheapestFirst ? [] : [home({ price: 3900 })], complete: true }));
  const outcome = await searchHomes(request({ mustHaves: { max_price: 1000 } }), [source], NOW);
  expect(outcome.suggestions).toEqual([expect.stringContaining("$3,900")]);
  expect(source.search).toHaveBeenCalledTimes(3);
});

test("a slow search does not go on to ask more", async () => {
  const source = provider([]);
  let time = 0;
  source.search = vi.fn(async () => { time += 25_000; return { homes: [], complete: true }; });
  await searchHomes(request({ mustHaves: { max_price: 1000 } }), [source], NOW, [], () => time);
  expect(source.search).toHaveBeenCalledTimes(1);
});

test("names the closest home when none is one change away", async () => {
  const outcome = await searchHomes(
    request({ mustHaves: { max_price: 1000, min_beds: 4 } }), [provider([home({ price: 2400, beds: 3 })])], NOW,
  );
  expect(outcome.suggestions).toEqual(['The closest is a 3-bedroom at $2,400 a month, which misses "Up to $1,000", "4+ bedrooms".']);
});

describe("a scarce source", () => {
  const scarce = (homes: Home[]) => ({ ...provider(homes), scarce: true });
  const wanted = request({ mustHaves: { max_price: 1000, min_beds: 5 } });

  test("is not asked when another source had homes, even if none matched", async () => {
    const source = scarce([home()]);
    await searchHomes(wanted, [provider([home()]), source], NOW);
    expect(source.search).not.toHaveBeenCalled();
  });

  test("is asked when the other source fails, and only once if it has homes", async () => {
    const source = scarce([home()]);
    await searchHomes(wanted, [provider(new Error("down")), source], NOW);
    expect(source.search).toHaveBeenCalledTimes(1);
  });
});

test("a limit on a pass is not described as a perfect match", () => {
  const [match] = rank([home({ features: ["Pets: cats, small dogs"] })], request({ mustHaves: { pets: ["dogs"] } }), NOW);
  expect(match?.tradeoff).toBe("Fits, with a condition: small dogs only.");
});

describe("sources", () => {
  test("does not spend the backup source when the first has matches", async () => {
    const backup = provider([home()], "RentCast");
    await searchHomes(request(), [provider([home()]), backup], NOW);
    expect(backup.search).not.toHaveBeenCalled();
  });

  test("uses the backup and says so when the first is down", async () => {
    const outcome = await searchHomes(request(), [provider(new Error("HTTP 500")), provider([home()], "RentCast")], NOW);
    expect(outcome.matches).toHaveLength(1);
    expect(outcome.notes[0]).toContain("HousingFeed could not be reached");
  });

  test("explains a used-up allowance", async () => {
    const outcome = await searchHomes(request(), [provider(new QuotaSpentError(), "RentCast")], NOW);
    expect(outcome.notes[0]).toContain("allowance is used up");
    expect(outcome.searched).toBe(false);
  });
});

test("fair housing: drops criteria about people, keeps ones about the home", () => {
  const { criteria, removed } = removeProtected({
    features: [
      { label: "Christian neighborhood", terms: ["church community"] },
      { label: "White kitchen", terms: ["white cabinets"] },
      { label: "Wheelchair accessible", terms: ["wheelchair", "step-free"] },
    ],
  });
  expect(removed).toEqual(["Christian neighborhood"]);
  expect(criteria.features?.map((f) => f.label)).toEqual(["White kitchen", "Wheelchair accessible"]);
});
