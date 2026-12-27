import { rentCaveat } from "../listing-text";
import type { Home, ListingProvider, Mode, PropertyType, SearchRequest } from "../types";
import type { LoadJson } from "./housingfeed";

/** The fields we use from RentCast. It has no photos, description or listing link. */
export interface RentCastListing {
  id: string;
  formattedAddress: string;
  city: string;
  state: string;
  zipCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  propertyType?: string | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  squareFootage?: number | null;
  yearBuilt?: number | null;
  hoa?: { fee?: number | null } | null;
  price?: number | null;
  listedDate?: string | null;
  lastSeenDate: string;
}

const TYPES: Record<string, PropertyType> = {
  "Single Family": "house",
  Apartment: "apartment",
  Condo: "condo",
  Townhouse: "townhouse",
  "Multi-Family": "multi_family",
  Manufactured: "manufactured",
};

export function toHome(listing: RentCastListing, mode: Mode): Home | null {
  if (listing.propertyType === "Land") return null;
  const priceCaveat = mode === "rent" ? rentCaveat(listing.price, listing.bedrooms, null) : null;
  return {
    id: `rc_${mode}_${listing.id}`,
    mode,
    source: "RentCast",
    address: listing.formattedAddress,
    city: listing.city,
    state: listing.state,
    zip: listing.zipCode ?? null,
    neighborhood: null,
    lat: listing.latitude ?? null,
    lng: listing.longitude ?? null,
    price: priceCaveat ? null : listing.price || null,
    priceCaveat,
    beds: listing.bedrooms ?? null,
    baths: listing.bathrooms ?? null,
    sqft: listing.squareFootage || null,
    propertyType: TYPES[listing.propertyType ?? ""] ?? null,
    yearBuilt: listing.yearBuilt || null,
    hoaMonthly: listing.hoa?.fee ?? null,
    features: [],
    description: null,
    photoUrl: null,
    listingUrl: null,
    listedDate: listing.listedDate ?? null,
    lastSeen: listing.lastSeenDate,
  };
}

/** RentCast files Queens homes under neighborhood names, so search it by area. */
const AREAS: Record<string, { latitude: string; longitude: string; radius: string }> = {
  "queens,NY": { latitude: "40.7280", longitude: "-73.7950", radius: "6" },
};

const range = (min?: number, max?: number) => `${min ?? "*"}:${max ?? "*"}`;

export function rentCastPath({ mode, location, mustHaves: m }: SearchRequest): string {
  const city = /^manhattan$/i.test(location.city) ? "New York" : location.city;
  const params = new URLSearchParams({
    ...(AREAS[`${city.toLowerCase()},${location.state}`] ?? { city, state: location.state }),
    status: "Active",
    // The most one request can return. A smaller page costs the same.
    limit: "500",
  });
  if (m.min_price !== undefined || m.max_price !== undefined) params.set("price", range(m.min_price, m.max_price));
  if (m.min_beds !== undefined || m.max_beds !== undefined) params.set("bedrooms", range(m.min_beds, m.max_beds));
  if (m.min_baths !== undefined) params.set("bathrooms", range(m.min_baths));
  if (m.property_types) {
    const names = Object.entries(TYPES).filter(([, type]) => m.property_types?.includes(type)).map(([name]) => name);
    if (names.length) params.set("propertyType", names.join("|"));
  }
  return `listings/${mode === "buy" ? "sale" : "rental/long-term"}?${params}`;
}

/** Thrown before a request is sent once the server's allowance is used. */
export class QuotaSpentError extends Error {}

/**
 * `reserve` must record the request and say whether it may be sent. RentCast
 * bills a card past its free quota, so nothing here may call it without asking.
 */
export function rentCast(
  key: string,
  reserve: () => Promise<boolean>,
  cached: LoadJson,
  fetchFn: typeof fetch = fetch,
): ListingProvider {
  return {
    name: "RentCast",
    modes: ["rent", "buy"],
    async search(request) {
      const path = rentCastPath(request);
      const listings = (await cached(`rentcast:${path}`, async () => {
        if (!(await reserve())) throw new QuotaSpentError("RentCast allowance used");
        const response = await fetchFn(`https://api.rentcast.io/v1/${path}`, {
          headers: { "X-Api-Key": key },
          signal: AbortSignal.timeout(30_000),
        });
        if (response.status === 404) return [];
        if (!response.ok) throw new Error(`RentCast HTTP ${response.status}`);
        return response.json();
      })) as RentCastListing[];
      return listings
        .filter((listing) => listing.state === request.location.state)
        .flatMap((listing) => toHome(listing, request.mode) ?? []);
    },
  };
}
