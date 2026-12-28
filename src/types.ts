import type { Criteria } from "./criteria";

export type CriterionStatus = "pass" | "fail" | "unknown";

/** One criterion checked against one home. "unknown" is never treated as a pass. */
export interface CriterionResult {
  /** Which criterion this is, such as "max_price" or "feature:Balcony". */
  key: string;
  label: string;
  status: CriterionStatus;
  value: string | number | boolean | null;
  /** The listing's own words, when the answer came from its text. */
  evidence: string | null;
  /** What to show instead of yes or no, such as "About 10–15 min". */
  display: string | null;
  /** A condition on a pass, such as "Small dogs only". */
  limit: string | null;
  /** Our own explanation, when the answer needs one. */
  note: string | null;
  source: string | null;
  checkedAt: string;
}

export const PROPERTY_TYPES = [
  "house", "apartment", "condo", "townhouse", "multi_family", "manufactured", "room",
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export type Mode = "rent" | "buy";

/** A listing from any source, in one shape. null means the source did not say. */
export interface Home {
  id: string;
  mode: Mode;
  source: "HousingFeed" | "RentCast" | "Text you pasted";
  address: string;
  city: string;
  state: string;
  zip: string | null;
  neighborhood: string | null;
  lat: number | null;
  lng: number | null;
  /** Sale price, or rent per month for the whole home. */
  price: number | null;
  /** Top of the range, when one listing covers several units. */
  priceMax: number | null;
  /** Why the advertised price could not be trusted. */
  priceCaveat: string | null;
  /** The advertised figure behind a caveat. The whole home costs at least this. */
  priceFloor?: number | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  propertyType: PropertyType | null;
  yearBuilt: number | null;
  hoaMonthly: number | null;
  features: string[];
  description: string | null;
  photoUrl: string | null;
  listingUrl: string | null;
  listedDate: string | null;
  lastSeen: string;
}

export interface Location {
  city: string;
  state: string;
}

export interface SearchRequest {
  mode: Mode;
  location: Location;
  mustHaves: Criteria;
  niceToHaves: Criteria;
  /** Order by price, for "cheap" or "cheapest" with no figure. */
  cheapestFirst?: boolean;
  /** Also ask for listings old enough that they may be gone. */
  includeOld?: boolean;
}

export interface ProviderResult {
  homes: Home[];
  /** False when the source had more homes than it returned. */
  complete: boolean;
  /** Anything the user should know about what was searched. */
  note?: string;
}

/** Past this age an "active" listing may be gone. Rentals turn over faster than sales. */
export const STALE_DAYS: Record<Mode, number> = { rent: 90, buy: 180 };

/** A source of listings. Sources narrow by location and must-haves where they can. */
export interface ListingProvider {
  name: Home["source"];
  modes: readonly Mode[];
  search(request: SearchRequest): Promise<ProviderResult>;
  /** Set when requests are few: use it only if nothing else can answer. */
  scarce?: boolean;
}
