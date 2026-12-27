import type { Home, SearchRequest } from "../src/types";

export const NOW = new Date("2026-12-27T12:00:00Z");

/** A made-up home. Tests change only what they are about. */
export function home(changes: Partial<Home> = {}): Home {
  return {
    id: "h1", mode: "rent", source: "HousingFeed",
    address: "10 Example St Apt 1, Austin, TX 78701", city: "Austin", state: "TX", zip: "78701",
    neighborhood: null, lat: 30.27, lng: -97.74,
    price: 1800, priceMax: null, priceCaveat: null, beds: 2, baths: 1, sqft: 900,
    propertyType: "apartment", yearBuilt: null, hoaMonthly: null,
    features: [], description: null, photoUrl: null, listingUrl: null,
    listedDate: "2026-12-20T00:00:00Z", lastSeen: "2026-12-27T03:00:00Z",
    ...changes,
  };
}

export function request(changes: Partial<SearchRequest> = {}): SearchRequest {
  return { mode: "rent", location: { city: "Austin", state: "TX" }, mustHaves: {}, niceToHaves: {}, ...changes };
}
