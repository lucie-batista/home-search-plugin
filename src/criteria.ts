import { z } from "zod";
import { commuteKey } from "./checks/commute";
import { FLOOD_KEY } from "./checks/flood";
import { NEIGHBORHOOD_KEY } from "./checks/neighborhood";
import { nearbyKey, ROADS_KEY } from "./checks/places";
import type { Fact } from "./checks/check";
import { mentions, petPolicy } from "./listing-text";
import { type CriterionResult, type CriterionStatus, type Home, PROPERTY_TYPES } from "./types";

const commuteSchema = z.object({
  to: z.string().trim().min(3).max(120)
    .describe("Destination with its city and state, e.g. 'Texas State Capitol, Austin, TX'. Use a landmark, workplace or street, not a home address"),
  max_minutes: z.number().int().min(5).max(60),
  by: z.enum(["drive", "bike", "walk", "transit"]).describe("Ask if it is unclear and matters. Send `transit` for subway, bus or train trips even though those times cannot be checked: the card then shows the trip as not confirmed"),
});

export type Commute = z.infer<typeof commuteSchema>;

const nearbySchema = z.object({
  place: z.enum(["grocery", "park", "subway", "train", "bus"])
    .describe("`subway` is subway or light rail. `train` is any rail, including commuter lines, so use it only if any train will do"),
  max_miles: z.number().min(0.1).max(2).default(0.5).describe("Straight-line distance. A 10-minute walk is about 0.5"),
});

export type Nearby = z.infer<typeof nearbySchema>;

const TRIPS: Record<Commute["by"], string> = { drive: "drive", bike: "bike ride", walk: "walk", transit: "transit ride" };

const PLACE_LABELS: Record<Nearby["place"], string> = {
  grocery: "Supermarket", park: "Park", subway: "Subway or light rail", train: "Train station", bus: "Bus stop",
};

export const criteriaSchema = z.object({
  min_price: z.number().nonnegative().optional().describe("Sale price, or rent per month"),
  max_price: z.number().positive().optional().describe("Sale price, or rent per month"),
  min_beds: z.number().int().nonnegative().optional().describe("0 means a studio is fine"),
  max_beds: z.number().int().nonnegative().optional(),
  min_baths: z.number().nonnegative().optional(),
  min_sqft: z.number().positive().optional(),
  property_types: z.array(z.enum(PROPERTY_TYPES).exclude(["room"])).min(1).optional(),
  neighborhoods: z.array(z.string().min(2).max(60)).min(1).max(10).optional()
    .describe("Any of these neighborhoods"),
  max_hoa_monthly: z.number().nonnegative().optional().describe("Homes for sale only"),
  min_year_built: z.number().int().optional(),
  max_days_listed: z.number().int().positive().optional(),
  pets: z.array(z.enum(["dogs", "cats"])).min(1).optional().describe("Pets that must be allowed"),
  commutes: z.array(commuteSchema).min(1).max(2).optional().describe("Travel time limits"),
  nearby: z.array(nearbySchema).min(1).max(4).optional().describe("Kinds of place to be close to"),
  avoid_major_roads: z.literal(true).optional()
    .describe("Not beside a highway or main road. The closest check there is for 'quiet'"),
  avoid_flood_zone: z.literal(true).optional().describe("Outside FEMA's high-risk flood zones"),
  features: z
    .array(
      z.object({
        label: z.string().min(2).max(60).describe("What the user asked for, e.g. 'In-unit laundry'"),
        terms: z.array(z.string().min(2).max(40)).min(1).max(8)
          .describe("Phrases a listing would use for it, e.g. ['in-unit washer', 'in unit laundry', 'washer and dryer in unit']"),
      }),
    )
    .max(8)
    .optional()
    .describe("Anything else that could appear in the listing's text: parking, balcony, light, renovated kitchen, elevator"),
});

export type Criteria = z.infer<typeof criteriaSchema>;

const DAY = 86_400_000;

export function daysListed(home: Home, now: Date): number | null {
  if (!home.listedDate) return null;
  return Math.max(0, Math.floor((now.getTime() - Date.parse(home.listedDate)) / DAY));
}

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

/** Checks one home against each criterion given. */
export const NOT_CHECKED = "Not checked for this home.";

export function evaluate(
  home: Home, criteria: Criteria, now: Date, facts: Record<string, Fact> = {},
): CriterionResult[] {
  const results: CriterionResult[] = [];
  const add = (
    key: string,
    label: string,
    status: CriterionStatus,
    value: CriterionResult["value"],
    evidence: string | null = null,
    { note = null, limit = null }: { note?: string | null; limit?: string | null } = {},
  ) =>
    results.push({
      key, label, status, value, evidence, note, limit, display: null,
      source: status === "unknown" && !evidence && !note ? null : home.source,
      checkedAt: home.lastSeen,
    });
  /** Compares a number the source may not have given. */
  const compare = (
    key: string, label: string, actual: number | null, ok: (n: number) => boolean, note: string | null = null,
  ) => add(key, label, actual === null ? "unknown" : ok(actual) ? "pass" : "fail", actual, null, { note });

  const c = criteria;
  if (c.min_price !== undefined) {
    const min = c.min_price;
    compare("min_price", `At least ${usd(min)}`, home.price, (n) => n >= min, home.priceCaveat);
  }
  if (c.max_price !== undefined) {
    const max = c.max_price;
    // Even the price of one room can be over budget, and then the home certainly is.
    const price = home.price ?? (home.priceFloor && home.priceFloor > max ? home.priceFloor : null);
    const over = price !== null && price <= max && home.priceMax !== null && home.priceMax > max;
    add("max_price", `Up to ${usd(max)}`, price === null ? "unknown" : price <= max ? "pass" : "fail", price, null, over
      ? { limit: `Priced up to ${usd(home.priceMax!)}`, note: "The listing gives a price range, so confirm what this home costs." }
      : { note: home.priceCaveat });
  }
  if (c.min_beds !== undefined) {
    const min = c.min_beds;
    compare("min_beds", min === 0 ? "Studio or larger" : `${min}+ bedrooms`, home.beds, (n) => n >= min);
  }
  if (c.max_beds !== undefined) {
    const max = c.max_beds;
    compare("max_beds", max === 0 ? "Studio" : `At most ${max} bedroom${max === 1 ? "" : "s"}`, home.beds, (n) => n <= max);
  }
  if (c.min_baths !== undefined) {
    const min = c.min_baths;
    compare("min_baths", `${min}+ bathrooms`, home.baths, (n) => n >= min);
  }
  if (c.min_sqft !== undefined) {
    const min = c.min_sqft;
    compare("min_sqft", `${min.toLocaleString("en-US")}+ sq ft`, home.sqft, (n) => n >= min);
  }
  if (c.property_types) {
    const type = home.propertyType;
    const label = c.property_types.map((t) => t.replace("_", "-")).join(" or ");
    add(
      "property_types",
      label.charAt(0).toUpperCase() + label.slice(1),
      type === null ? "unknown" : (c.property_types as string[]).includes(type) ? "pass" : "fail",
      type,
    );
  }
  if (c.max_hoa_monthly !== undefined) {
    const max = c.max_hoa_monthly;
    compare("max_hoa_monthly", `HOA fee up to ${usd(max)}/mo`, home.hoaMonthly, (n) => n <= max);
  }
  if (c.min_year_built !== undefined) {
    const min = c.min_year_built;
    compare("min_year_built", `Built ${min} or later`, home.yearBuilt, (n) => n >= min);
  }
  if (c.max_days_listed !== undefined) {
    const max = c.max_days_listed;
    compare("max_days_listed", max === 1 ? "Listed in the last day" : `Listed in the last ${max} days`, daysListed(home, now), (n) => n <= max);
  }
  for (const pet of c.pets ?? []) {
    const { status, evidence, limit } = petPolicy(home, pet);
    add(`pets:${pet}`, `Allows ${pet}`, status, status === "unknown" ? null : status === "pass", evidence, { limit });
  }
  /** Uses what a location check found. Nothing found yet is unknown. */
  const fromFact = (key: string, label: string) => {
    const fact = facts[key];
    results.push({
      key, label, evidence: null, limit: fact?.limit ?? null,
      status: fact?.status ?? "unknown",
      value: fact?.display ?? null,
      display: fact?.display ?? null,
      note: fact ? fact.note : NOT_CHECKED,
      source: fact?.source ?? null,
      checkedAt: fact?.checkedAt ?? now.toISOString(),
    });
  };
  if (c.neighborhoods) {
    const area = home.neighborhood;
    const label = `In ${c.neighborhoods.join(" or ")}`;
    const hit = area && c.neighborhoods.some((n) => area.toLowerCase().includes(n.toLowerCase()));
    if (area === null) fromFact(NEIGHBORHOOD_KEY, label);
    else add(NEIGHBORHOOD_KEY, label, hit ? "pass" : "fail", area);
  }
  for (const commute of c.commutes ?? []) {
    fromFact(commuteKey(commute), `Within ${commute.max_minutes} min ${TRIPS[commute.by]} of ${commute.to.split(",")[0]}`);
  }
  for (const nearby of c.nearby ?? []) {
    fromFact(nearbyKey(nearby), `${PLACE_LABELS[nearby.place]} within ${nearby.max_miles} mi`);
  }
  if (c.avoid_major_roads) fromFact(ROADS_KEY, "Away from major roads");
  if (c.avoid_flood_zone) fromFact(FLOOD_KEY, "Outside high-risk flood zones");
  for (const { label, terms } of c.features ?? []) {
    const { status, evidence } = mentions(home, terms);
    add(`feature:${label}`, label, status, status === "unknown" ? null : status === "pass", evidence);
  }
  return results;
}
