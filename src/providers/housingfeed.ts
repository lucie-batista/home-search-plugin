import { z } from "zod";
import { isRoomRental, rentCaveat } from "../listing-text";
import type { Home, ListingProvider, Location, PropertyType, SearchRequest } from "../types";
import { type LoadJson, parseRows } from "./rows";

const text = z.string().nullish();
const number = z.number().nullish();

/** The fields we use from HousingFeed's rentals API. */
const listingSchema = z.object({
  id: z.string(),
  url: text, address: text, city: text, canonical_city: text,
  neighborhood: text, neighborhood_group: text, state: text, zip: text,
  lat: number, lng: number, rent_usd: number, rent_max: number,
  beds: number, baths: number, sqft_min: number,
  property_type: text, image: text, images: z.array(z.string()).nullish(),
  description: text, amenities: z.array(z.string()).nullish(),
  first_seen_at: text, last_seen_at: z.string(),
});

export type HousingFeedListing = z.infer<typeof listingSchema>;

const TYPES: Record<string, PropertyType> = {
  apartment: "apartment", house: "house", condo: "condo", townhouse: "townhouse", room: "room",
};

/** "St. Louis" and "Saint Louis" are one city. */
const plain = (name: string) =>
  name.trim().toLowerCase().replace(/^(st|ft|mt)\b\.?/, (_, short: string) => ({ st: "saint", ft: "fort", mt: "mount" })[short]!);
const same = (a: string | null | undefined, b: string) => !!a && plain(a) === plain(b);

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

/**
 * These sites lease by the person: student housing and co-living. The feed calls
 * some of their listings houses or apartments, with the price of one bed.
 */
const PER_PERSON_SITE = /^https?:\/\/(www\.)?(rentcollegepads\.com|sharedeasy\.club|outpost\.me)(\/|$)/i;

/** New York's smallest legal apartment is 150 sq ft. Below that it is a bedroom. */
const SMALLEST_HOME_SQFT = 150;

const isRoom = (listing: HousingFeedListing) =>
  PER_PERSON_SITE.test(listing.url ?? "") ||
  (!!listing.sqft_min && listing.sqft_min < SMALLEST_HOME_SQFT) ||
  isRoomRental({ features: listing.amenities ?? [], description: listing.description ?? null });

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
    // Some units arrive as "#15G_", and some addresses repeat after the country.
    address: listing.address.trim().replace(/_+(?=,|$)/g, "").replace(/,\s*(?:USA|США|United States)(?=,|$).*$/, ""),
    city: listing.city ?? location.city,
    state: location.state,
    zip: listing.zip ?? null,
    neighborhood: listing.neighborhood ?? null,
    lat: listing.lat ?? null,
    lng: listing.lng ?? null,
    price: priceCaveat ? null : listing.rent_usd || null,
    priceMax: !priceCaveat && listing.rent_max && listing.rent_max > (listing.rent_usd ?? 0) ? listing.rent_max : null,
    priceCaveat,
    priceFloor: priceCaveat ? listing.rent_usd : null,
    beds: listing.beds ?? null,
    baths: listing.baths ?? null,
    sqft: listing.sqft_min || null,
    propertyType: isRoom(listing) ? "room" : (TYPES[listing.property_type ?? ""] ?? null),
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

/** The street without its house number, as neighboring buildings of one complex share photos. */
const street = (address: string | null | undefined) =>
  (address ?? "").toLowerCase().replace(/^[\d\s-]+/, "").split(/[\s,]+/).slice(0, 2).join(" ");

/** Some landlords send their logo as the photo. A picture used for homes on different streets shows neither. */
export function withoutLogos(listings: HousingFeedListing[]): HousingFeedListing[] {
  const pictures = (l: HousingFeedListing) => [...new Set([l.image, ...(l.images ?? [])].filter((url): url is string => !!url))];
  const streets = new Map<string, Set<string>>();
  for (const listing of listings) {
    for (const url of pictures(listing)) streets.set(url, (streets.get(url) ?? new Set()).add(street(listing.address)));
  }
  return listings.map((listing) => {
    const [image, ...images] = pictures(listing).filter((url) => streets.get(url)!.size === 1);
    return { ...listing, image, images };
  });
}

const ENDPOINT = "https://api.apify.com/v2/acts/housingfeed~rental-listings-api/run-sync-get-dataset-items";
/** $0.09 a search, so the free $5 covers about 55 uncached searches a month. */
const MAX_LISTINGS = 30;
/** The cheapest listings are mostly rooms, which are dropped, so ask for the most the free plan allows. */
const MAX_CHEAPEST = 50;

const maxListings = (request: SearchRequest) => (request.cheapestFirst ? MAX_CHEAPEST : MAX_LISTINGS);

export function housingFeedInput(request: SearchRequest) {
  const { location, mustHaves: m } = request;
  return {
    state: location.state,
    city: location.city,
    ...(m.min_price !== undefined && { minRent: Math.floor(m.min_price) }),
    ...(m.max_price !== undefined && { maxRent: Math.ceil(m.max_price) }),
    ...(m.min_beds !== undefined && { minBeds: m.min_beds }),
    ...(m.max_beds !== undefined && { maxBeds: m.max_beds }),
    // Listings straight from landlords, not ones copied from other portals.
    managerDirectOnly: true,
    maxItems: maxListings(request),
    // Naming the types leaves out rooms, and listings with no type, which at the low end are nearly all rooms.
    ...(request.cheapestFirst && { sort: "cheapest", propertyType: ["apartment", "house", "condo", "townhouse"] }),
  };
}

export function housingFeed(token: string, cached: LoadJson, fetchFn: typeof fetch = fetch): ListingProvider {
  return {
    name: "HousingFeed",
    modes: ["rent"],
    async search(request) {
      const body = JSON.stringify(housingFeedInput(request));
      const data = await cached(`housingfeed:${body}`, async () => {
        const response = await fetchFn(ENDPOINT, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body,
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) throw new Error(`HousingFeed HTTP ${response.status}`);
        const rows: unknown = await response.json();
        // Checked before caching, so an error page is never saved for a day.
        parseRows("HousingFeed", listingSchema, rows);
        return rows;
      });
      const listings = parseRows("HousingFeed", listingSchema, data);
      return {
        homes: withoutLogos(listings).flatMap((listing) => toHome(listing, request.location) ?? []),
        complete: listings.length < maxListings(request),
      };
    },
  };
}
