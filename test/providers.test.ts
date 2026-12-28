import { describe, expect, test, vi } from "vitest";
import { rentCaveat } from "../src/listing-text";
import { type HousingFeedListing, housingFeedInput, toHome as fromHousingFeed, withoutLogos } from "../src/providers/housingfeed";
import { QuotaSpentError, rentCast, rentCastPath, toHome as fromRentCast } from "../src/providers/rentcast";
import { request } from "./homes";

const listing: HousingFeedListing = {
  id: "hf_1", url: "https://example.com/1", address: "5 Test Ave Apt 2, Brooklyn, NY", city: "Brooklyn",
  canonical_city: "New York", neighborhood_group: "Brooklyn", state: "NY", rent_usd: 2500, beds: 2,
  last_seen_at: "2026-12-27T00:00:00Z",
};
const brooklyn = { city: "Brooklyn", state: "NY" };

describe("HousingFeed", () => {
  test("keeps a normal listing", () => {
    expect(fromHousingFeed(listing, brooklyn)).toMatchObject({ price: 2500, beds: 2, source: "HousingFeed" });
  });

  test("drops a home whose own city contradicts its map location", () => {
    expect(fromHousingFeed({ ...listing, city: "Ithaca", canonical_city: null }, brooklyn)).toBeNull();
  });

  test("accepts a neighborhood name as the city within New York", () => {
    const astoria = { ...listing, city: "Astoria", neighborhood_group: "Queens" };
    expect(fromHousingFeed(astoria, { city: "Queens", state: "NY" })).not.toBeNull();
  });

  test("drops a rental that links to a for-sale page", () => {
    expect(fromHousingFeed({ ...listing, url: "https://example.com/details/1/sale/queens" }, brooklyn)).toBeNull();
  });

  test("reads a per-person student listing as a room, whatever the feed calls it", () => {
    const url = "https://www.rentcollegepads.com/city/new-york-ny/listings/1";
    expect(fromHousingFeed({ ...listing, property_type: "house", url }, brooklyn)?.propertyType).toBe("room");
  });

  test("does not trust a per-bedroom price", () => {
    const result = fromHousingFeed({ ...listing, description: "Rent is $1,300 per bedroom per month." }, brooklyn);
    expect(result).toMatchObject({ price: null, priceCaveat: expect.stringContaining("$1,300 per bedroom") });
  });

  test("doubts a rent that may be a co-op owner's fee", () => {
    const coop = "Spacious 2 bedroom Co-Op near the park. The maintenance includes all utilities.";
    expect(rentCaveat(1892, 2, coop)).toContain("The maintenance includes all utilities");
    expect(rentCaveat(1892, 2, "Co-op building with on-site maintenance.")).toBeNull();
    expect(rentCaveat(1892, 2, "Rental building. The maintenance is excellent.")).toBeNull();
  });

  test("cleans up a unit number", () => {
    expect(fromHousingFeed({ ...listing, address: "221 Test Ave #15G_, Brooklyn, NY" }, brooklyn)?.address).toBe("221 Test Ave #15G, Brooklyn, NY");
  });

  test("drops an address repeated after the country", () => {
    const address = (text: string) => fromHousingFeed({ ...listing, address: text }, brooklyn)?.address;
    expect(address("1305 Test Ave, Brooklyn, NY 11236, USA, Brooklyn, NY 11236")).toBe("1305 Test Ave, Brooklyn, NY 11236");
    expect(address("26 Test St, Brooklyn, NY 11206, USA")).toBe("26 Test St, Brooklyn, NY 11206");
    expect(address("5 Usander St, Brooklyn, NY")).toBe("5 Usander St, Brooklyn, NY");
  });

  test.each([
    ["a co-living site", { url: "https://sharedeasy.club/some-home/" }],
    ["a co-living site's front page", { url: "https://outpost.me" }],
    ["a studio of 105 sq ft", { beds: 0, sqft_min: 105 }],
  ])("treats %s as a room", (_, changes) => {
    expect(fromHousingFeed({ ...listing, ...changes }, brooklyn)?.propertyType).toBe("room");
    expect(fromHousingFeed({ ...listing, sqft_min: 400 }, brooklyn)?.propertyType).not.toBe("room");
  });

  test("asks the source for its cheapest homes only when wanted", () => {
    expect(housingFeedInput(request({ cheapestFirst: true }))).toMatchObject({ sort: "cheapest", maxItems: 50, propertyType: expect.not.arrayContaining(["room"]) });
    expect(housingFeedInput(request())).not.toHaveProperty("sort");
  });

  test("does not pass off a landlord's logo as a photo", () => {
    const at = (address: string, image: string, images: string[] = []) => ({ ...listing, address, image, images });
    const photos = withoutLogos([
      at("130 New York Avenue Apt 5", "logo"), at("1180 Bushwick Avenue Apt 3B", "logo", ["kitchen"]),
      at("1804 W Rundberg Ln, A-111", "pool"), at("1806 W Rundberg Ln, B-219", "pool"),
    ]).map((l) => l.image);
    expect(photos).toEqual([undefined, "kitchen", "pool", "pool"]);
  });

  test("sends must-haves to the source", () => {
    expect(housingFeedInput(request({ mustHaves: { max_price: 2000, min_beds: 0 } }))).toMatchObject({
      state: "TX", city: "Austin", maxRent: 2000, minBeds: 0,
    });
  });
});

describe("RentCast", () => {
  const sale = {
    id: "1", formattedAddress: "1 Test Dr, Austin, TX", city: "Austin", state: "TX", price: 400000,
    propertyType: "Single Family", lastSeenDate: "2026-12-27T00:00:00Z",
  };

  test("drops empty land", () => {
    expect(fromRentCast({ ...sale, propertyType: "Land" }, "buy")).toBeNull();
    expect(fromRentCast(sale, "buy")).toMatchObject({ propertyType: "house", hoaMonthly: null });
  });

  test("does not trust one room's price for a whole home", () => {
    const flat = { ...sale, propertyType: "Apartment", bedrooms: 4, price: 1200 };
    expect(fromRentCast(flat, "rent")).toMatchObject({ price: null, priceCaveat: expect.stringContaining("one room") });
    expect(fromRentCast({ ...flat, price: 2400 }, "rent")).toMatchObject({ price: 2400, priceCaveat: null });
  });

  test("builds the documented range format", () => {
    const path = rentCastPath(request({ mode: "buy", mustHaves: { max_price: 500000, min_beds: 3, property_types: ["house"] } }));
    const query = new URLSearchParams(path.split("?")[1]);
    expect(path).toMatch(/^listings\/sale\?/);
    expect(Object.fromEntries(query)).toMatchObject({ price: "*:500000", bedrooms: "3:*", propertyType: "Single Family", city: "Austin" });
  });

  test("leaves out old listings unless asked, so they cannot fill the page", () => {
    const age = (changes: object) => new URLSearchParams(rentCastPath(request({ mode: "buy", ...changes })).split("?")[1]).get("daysOld");
    expect(age({})).toBe("*:180");
    expect(age({ includeOld: true })).toBeNull();
    expect(age({ mustHaves: { max_days_listed: 7 } })).toBe("*:7");
  });

  test("similar budgets share one request", () => {
    const path = (max_price: number) => rentCastPath(request({ mode: "buy", mustHaves: { max_price } }));
    expect(path(475_000)).toBe(path(500_000));
    expect(path(500_001)).not.toBe(path(500_000));
  });

  test("skips a malformed listing, but not a changed format", async () => {
    const run = (rows: unknown) => rentCast("key", async () => true, async () => rows, vi.fn()).search(request({ mode: "buy" }));
    expect((await run([sale, { id: 7 }])).homes).toHaveLength(1);
    await expect(run([{ id: 7 }])).rejects.toThrow("unknown format");
    await expect(run({ error: "no" })).rejects.toThrow("did not return a list");
  });

  test("never sends a request once the allowance is used", async () => {
    const fetchFn = vi.fn();
    const provider = rentCast("key", async () => false, (_key, load) => load(), fetchFn);
    await expect(provider.search(request({ mode: "buy" }))).rejects.toBeInstanceOf(QuotaSpentError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  test("a cached answer uses none of the allowance", async () => {
    const reserve = vi.fn(async () => true);
    const provider = rentCast("key", reserve, async () => [sale], vi.fn());
    expect((await provider.search(request({ mode: "buy" }))).homes).toHaveLength(1);
    expect(reserve).not.toHaveBeenCalled();
  });
});
