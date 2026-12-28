import { z } from "zod";
import { rentCaveat } from "../listing-text";
import { type Home, type ListingProvider, type Mode, type PropertyType, type SearchRequest, STALE_DAYS } from "../types";
import { type LoadJson, parseRows } from "./rows";

const text = z.string().nullish();
const number = z.number().nullish();

/** The fields we use from RentCast. It has no photos, description or listing link. */
const listingSchema = z.object({
  id: z.string(), formattedAddress: z.string(), city: z.string(), state: z.string(), zipCode: text,
  latitude: number, longitude: number, propertyType: text,
  bedrooms: number, bathrooms: number, squareFootage: number, yearBuilt: number,
  hoa: z.object({ fee: number }).nullish(),
  price: number, listedDate: text, lastSeenDate: z.string(),
});

export type RentCastListing = z.infer<typeof listingSchema>;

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
    priceMax: null,
    priceCaveat,
    priceFloor: priceCaveat ? listing.price : null,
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

/** The most one request can return. A smaller page costs the same. */
const PAGE = 500;

/** Similar budgets ask for the same page, so they share one saved answer. */
const PRICE_STEP: Record<Mode, number> = { rent: 500, buy: 100_000 };

const range = (min?: number, max?: number) => `${min ?? "*"}:${max ?? "*"}`;

export function rentCastPath({ mode, location, mustHaves: m, includeOld }: SearchRequest): string {
  const city = /^manhattan$/i.test(location.city) ? "New York" : location.city;
  const params = new URLSearchParams({
    ...(AREAS[`${city.toLowerCase()},${location.state}`] ?? { city, state: location.state }),
    status: "Active",
    limit: String(PAGE),
  });
  // A page can fill up with sales listed years ago, hiding the ones still available.
  const maxAge = m.max_days_listed ?? (includeOld ? undefined : STALE_DAYS[mode]);
  if (maxAge !== undefined) params.set("daysOld", range(undefined, maxAge));
  if (m.min_price !== undefined || m.max_price !== undefined) {
    const step = PRICE_STEP[mode];
    const down = m.min_price === undefined ? undefined : Math.floor(m.min_price / step) * step;
    const up = m.max_price === undefined ? undefined : Math.ceil(m.max_price / step) * step;
    params.set("price", range(down, up));
  }
  if (m.min_beds !== undefined || m.max_beds !== undefined) params.set("bedrooms", range(m.min_beds, m.max_beds));
  if (m.property_types) {
    const names = Object.entries(TYPES).filter(([, type]) => (m.property_types as string[]).includes(type)).map(([name]) => name);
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
    scarce: true,
    modes: ["rent", "buy"],
    async search(request) {
      const path = rentCastPath(request);
      const data = await cached(`rentcast:${path}`, async () => {
        if (!(await reserve())) throw new QuotaSpentError("RentCast allowance used");
        const response = await fetchFn(`https://api.rentcast.io/v1/${path}`, {
          headers: { "X-Api-Key": key },
          signal: AbortSignal.timeout(15_000),
        });
        if (response.status === 404) return [];
        if (!response.ok) throw new Error(`RentCast HTTP ${response.status}`);
        const rows: unknown = await response.json();
        // Checked before caching, so an error page is never saved for a day.
        parseRows("RentCast", listingSchema, rows);
        return rows;
      });
      const listings = parseRows("RentCast", listingSchema, data);
      return {
        homes: listings
          .filter((listing) => listing.state === request.location.state)
          .flatMap((listing) => toHome(listing, request.mode) ?? []),
        complete: listings.length < PAGE,
        ...(!request.includeOld && request.mustHaves.max_days_listed === undefined && {
          note: `Only homes listed in the last ${STALE_DAYS[request.mode]} days were searched, because older listings are often gone.`,
        }),
      };
    },
  };
}
