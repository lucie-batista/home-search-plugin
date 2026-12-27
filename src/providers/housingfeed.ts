import { rentCaveat } from "../listing-text";
import type { Home, ListingProvider, Location, PropertyType, SearchRequest } from "../types";

/** The fields we use from HousingFeed's rentals API. */
export interface HousingFeedListing {
  id: string;
  url?: string | null;
  address?: string | null;
  city?: string | null;
  canonical_city?: string | null;
  neighborhood?: string | null;
  neighborhood_group?: string | null;
  state?: string | null;
  zip?: string | null;
  lat?: number | null;
  lng?: number | null;
  rent_usd?: number | null;
  rent_max?: number | null;
  beds?: number | null;
  baths?: number | null;
  sqft_min?: number | null;
  property_type?: string | null;
  image?: string | null;
  images?: string[] | null;
  description?: string | null;
  amenities?: string[] | null;
  first_seen_at?: string | null;
  last_seen_at: string;
}

const TYPES: Record<string, PropertyType> = {
  apartment: "apartment", house: "house", condo: "condo", townhouse: "townhouse", room: "room",
};

const same = (a: string | null | undefined, b: string) => a?.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Location fields can disagree: homes in Ithaca arrive with a Brooklyn zip code,
 * coordinates and neighborhood. The home's own city decides.
 */
function inLocation(listing: HousingFeedListing, { city, state }: Location): boolean {
  if (!same(listing.state, state)) return false;
  if (same(listing.city, city) || same(listing.canonical_city, city)) return true;
  // "Astoria" belongs to a Queens search only if the source also places it in New York.
  const inNewYork = same(listing.city, "New York") || same(listing.canonical_city, "New York");
  return inNewYork && same(listing.neighborhood_group, city);
}

export function toHome(listing: HousingFeedListing, location: Location): Home | null {
  if (!listing.address || !inLocation(listing, location)) return null;
  // Some "rentals" link to a for-sale page, so nothing else about them can be trusted.
  if (listing.url && /\/(sale|for-sale)\//i.test(listing.url)) return null;

  const description = listing.description?.trim() || null;
  const priceCaveat = rentCaveat(listing.rent_usd, listing.beds, description);
  return {
    id: listing.id,
    mode: "rent",
    source: "HousingFeed",
    address: listing.address.trim(),
    city: listing.city ?? location.city,
    state: location.state,
    zip: listing.zip ?? null,
    neighborhood: listing.neighborhood ?? null,
    lat: listing.lat ?? null,
    lng: listing.lng ?? null,
    price: priceCaveat ? null : listing.rent_usd || null,
    priceCaveat,
    beds: listing.beds ?? null,
    baths: listing.baths ?? null,
    sqft: listing.sqft_min || null,
    propertyType: TYPES[listing.property_type ?? ""] ?? null,
    yearBuilt: null,
    hoaMonthly: null,
    features: listing.amenities ?? [],
    description,
    photoUrl: listing.image ?? listing.images?.[0] ?? null,
    listingUrl: listing.url ?? null,
    listedDate: listing.first_seen_at ?? null,
    lastSeen: listing.last_seen_at,
  };
}

const ENDPOINT = "https://api.apify.com/v2/acts/housingfeed~rental-listings-api/run-sync-get-dataset-items";
/** $0.09 a search, so the free $5 covers about 55 uncached searches a month. */
const MAX_LISTINGS = 30;

export function housingFeedInput({ location, mustHaves: m }: SearchRequest) {
  return {
    state: location.state,
    city: location.city,
    ...(m.min_price !== undefined && { minRent: Math.floor(m.min_price) }),
    ...(m.max_price !== undefined && { maxRent: Math.ceil(m.max_price) }),
    ...(m.min_beds !== undefined && { minBeds: m.min_beds }),
    ...(m.max_beds !== undefined && { maxBeds: m.max_beds }),
    // Listings straight from landlords, not ones copied from other portals.
    managerDirectOnly: true,
    maxItems: MAX_LISTINGS,
  };
}

/** Fetches JSON for a request, usually from a cache. */
export type LoadJson = (key: string, load: () => Promise<unknown>) => Promise<unknown>;

export function housingFeed(token: string, cached: LoadJson, fetchFn: typeof fetch = fetch): ListingProvider {
  return {
    name: "HousingFeed",
    modes: ["rent"],
    async search(request) {
      const body = JSON.stringify(housingFeedInput(request));
      const listings = (await cached(`housingfeed:${body}`, async () => {
        const response = await fetchFn(ENDPOINT, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body,
          signal: AbortSignal.timeout(45_000),
        });
        if (!response.ok) throw new Error(`HousingFeed HTTP ${response.status}`);
        return response.json();
      })) as HousingFeedListing[];
      return listings.flatMap((listing) => toHome(listing, request.location) ?? []);
    },
  };
}
