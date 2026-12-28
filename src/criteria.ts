import { z } from "zod";
import { commuteKey } from "./checks/commute";
import { FLOOD_KEY } from "./checks/flood";
import type { Fact } from "./checks/check";
import { mentions, petPolicy } from "./listing-text";
import { type CriterionResult, type CriterionStatus, type Home, PROPERTY_TYPES } from "./types";

const commuteSchema = z.object({
  to: z.string().trim().min(3).max(120)
    .describe("Destination with its city and state, e.g. 'Texas State Capitol, Austin, TX'. Use a landmark, workplace or street, not a home address"),
  max_minutes: z.number().int().min(5).max(60),
  by: z.enum(["drive", "bike", "walk", "transit"]).describe("Ask if it is unclear and matters. Transit times cannot be checked"),
});

export type Commute = z.infer<typeof commuteSchema>;

export const criteriaSchema = z.object({
  min_price: z.number().nonnegative().optional().describe("Sale price, or rent per month"),
  max_price: z.number().positive().optional().describe("Sale price, or rent per month"),
  min_beds: z.number().int().nonnegative().optional().describe("0 means a studio is fine"),
  max_beds: z.number().int().nonnegative().optional(),
  min_baths: z.number().nonnegative().optional(),
  min_sqft: z.number().positive().optional(),
  property_types: z.array(z.enum(PROPERTY_TYPES)).min(1).optional(),
  neighborhoods: z.array(z.string().min(2).max(60)).min(1).max(10).optional()
    .describe("Any of these neighborhoods"),
  max_hoa_monthly: z.number().nonnegative().optional().describe("Homes for sale only"),
  min_year_built: z.number().int().optional(),
  max_days_listed: z.number().int().positive().optional(),
  pets: z.array(z.enum(["dogs", "cats"])).min(1).optional().describe("Pets that must be allowed"),
  commutes: z.array(commuteSchema).min(1).max(2).optional().describe("Travel time limits"),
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
    compare("max_price", `Up to ${usd(max)}`, home.price, (n) => n <= max, home.priceCaveat);
  }
  if (c.min_beds !== undefined) {
    const min = c.min_beds;
    compare("min_beds", min === 0 ? "Studio or larger" : `${min}+ bedrooms`, home.beds, (n) => n >= min);
  }
  if (c.max_beds !== undefined) {
    const max = c.max_beds;
    compare("max_beds", max === 0 ? "Studio" : `At most ${max} bedrooms`, home.beds, (n) => n <= max);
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
      type === null ? "unknown" : c.property_types.includes(type) ? "pass" : "fail",
      type,
    );
  }
  if (c.neighborhoods) {
    const area = home.neighborhood;
    const hit = area && c.neighborhoods.some((n) => area.toLowerCase().includes(n.toLowerCase()));
    add("neighborhoods", `In ${c.neighborhoods.join(" or ")}`, area === null ? "unknown" : hit ? "pass" : "fail", area);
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
    compare("max_days_listed", `Listed in the last ${max} days`, daysListed(home, now), (n) => n <= max);
  }
  for (const pet of c.pets ?? []) {
    const { status, evidence, limit } = petPolicy(home, pet);
    add(`pets:${pet}`, `Allows ${pet}`, status, status === "unknown" ? null : status === "pass", evidence, { limit });
  }
  /** Uses what a location check found. Nothing found yet is unknown. */
  const fromFact = (key: string, label: string) => {
    const fact = facts[key];
    results.push({
      key, label, evidence: null, limit: null,
      status: fact?.status ?? "unknown",
      value: fact?.display ?? null,
      display: fact?.display ?? null,
      note: fact ? fact.note : "Not checked for this home.",
      source: fact?.source ?? null,
      checkedAt: fact?.checkedAt ?? now.toISOString(),
    });
  };
  for (const commute of c.commutes ?? []) {
    fromFact(commuteKey(commute), `Within ${commute.max_minutes} min ${commute.by} of ${commute.to.split(",")[0]}`);
  }
  if (c.avoid_flood_zone) fromFact(FLOOD_KEY, "Outside high-risk flood zones");
  for (const { label, terms } of c.features ?? []) {
    const { status, evidence } = mentions(home, terms);
    add(`feature:${label}`, label, status, status === "unknown" ? null : status === "pass", evidence);
  }
  return results;
}
