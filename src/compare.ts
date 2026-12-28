import { type Facts, type LocationCheck, merge } from "./checks/check";
import { type Criteria, daysListed, evaluate } from "./criteria";
import { type CriterionResult, type Home, STALE_DAYS } from "./types";

export const MAX_COMPARED = 4;

export interface Cell {
  text: string;
  status: CriterionResult["status"] | null;
  /** The quote or explanation behind the answer. */
  detail: string | null;
  /** Lowest price or largest size, when every home's figure is known. */
  best: string | null;
}

export interface Row {
  label: string;
  cells: Cell[];
}

export interface Comparison {
  /** Price, then the user's criteria that need a row, then other facts. */
  rows: Row[];
  /** Criteria every home meets, and those no listing answers. One line each. */
  allMeet: string[];
  noneSay: string[];
  /** Where the answers came from. */
  sources: string[];
}

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
const NOT_STATED = "Not stated";
const STATUS = { pass: "Yes", fail: "No", unknown: "Unknown" } as const;

const TYPE_NAMES: Record<NonNullable<Home["propertyType"]>, string> = {
  house: "House", apartment: "Apartment", condo: "Condo", townhouse: "Townhouse",
  multi_family: "Multi-family", manufactured: "Manufactured", room: "Room",
};

/** Marks the winner of a row, but only if every home's figure is known and they differ. */
function bestOf(values: (number | null)[], pick: (...n: number[]) => number): boolean[] {
  const known = values.filter((v) => v !== null);
  if (known.length < values.length || new Set(known).size < 2) return values.map(() => false);
  const best = pick(...known);
  return values.map((v) => v === best);
}

function factRows(homes: Home[], now: Date): Row[] {
  const row = (label: string, text: (home: Home) => string | null, more: (home: Home, i: number) => Partial<Cell> = () => ({})): Row => ({
    label,
    cells: homes.map((home, i) => ({ text: text(home) ?? NOT_STATED, status: null, detail: null, best: null, ...more(home, i) })),
  });
  // A range has no single price to win with.
  const cheapest = bestOf(homes.map((h) => (h.priceMax ? null : h.price)), Math.min);
  const largest = bestOf(homes.map((h) => h.sqft), Math.max);
  const monthly = homes[0]?.mode === "rent";
  const rows = [
    row(
      monthly ? "Rent per month" : "Price",
      (h) => (h.price === null ? null : usd(h.price) + (h.priceMax ? ` to ${usd(h.priceMax)}` : "")),
      (h, i) => ({ detail: h.priceCaveat, best: cheapest[i] ? "Lowest" : null, ...(h.priceCaveat && { text: "Unclear" }) }),
    ),
    row("Bedrooms", (h) => (h.beds === 0 ? "Studio" : (h.beds?.toString() ?? null))),
    row("Bathrooms", (h) => h.baths?.toString() ?? null),
    row("Size", (h) => (h.sqft ? `${h.sqft.toLocaleString("en-US")} sq ft` : null), (_, i) => ({ best: largest[i] ? "Largest" : null })),
    row("Type", (h) => h.propertyType && TYPE_NAMES[h.propertyType]),
    row("Year built", (h) => h.yearBuilt?.toString() ?? null),
    row("HOA fee per month", (h) => (h.hoaMonthly === null ? null : usd(h.hoaMonthly))),
    row("Neighborhood", (h) => h.neighborhood),
    row("Listed", (h) => {
      const days = daysListed(h, now);
      return days === null ? null : days === 0 ? "Today" : `${days} day${days === 1 ? "" : "s"} ago`;
    }, (h) => ((daysListed(h, now) ?? 0) > STALE_DAYS[h.mode] ? { status: "unknown", detail: "Old listing, so confirm it is still available" } : {})),
  ];
  // A row no listing fills in only takes up space, but a missing price matters.
  return rows.filter((r, i) => i === 0 || r.cells.some((c) => c.text !== NOT_STATED));
}

function toCell(result: CriterionResult): Cell {
  return {
    text: result.limit ?? result.display ?? STATUS[result.status],
    status: result.limit ? "unknown" : result.status,
    detail: result.evidence ? `Listing says: “${result.evidence}”` : result.note,
    best: null,
  };
}

/**
 * Checks the chosen homes against one set of criteria, so every column answers
 * the same questions even if the homes came from different searches.
 */
export async function compareHomes(
  homes: Home[], mustHaves: Criteria, niceToHaves: Criteria, checks: LocationCheck[], now: Date,
): Promise<Comparison> {
  const facts: Facts = new Map();
  for (const criteria of [mustHaves, niceToHaves]) {
    for (const check of checks.filter((c) => c.applies(criteria))) merge(facts, await check.run(homes, criteria, now));
  }
  const criteria: Row[] = [];
  const allMeet: string[] = [];
  const noneSay: string[] = [];
  const sources = new Set<string>();
  const seen = new Set<string>();
  for (const [wanted, suffix] of [[mustHaves, ""], [niceToHaves, " (nice to have)"]] as const) {
    const columns = homes.map((home) => evaluate(home, wanted, now, facts.get(home.id)));
    columns[0]?.forEach(({ key, label }, i) => {
      if (seen.has(key)) return;
      seen.add(key);
      const results = columns.map((column) => column[i]!);
      for (const { source } of results) if (source) sources.add(source);
      const plain = results.every((r) => !r.display && !r.limit && !r.evidence && !r.note);
      if (plain && results.every((r) => r.status === "pass")) allMeet.push(label);
      else if (plain && results.every((r) => r.status === "unknown")) noneSay.push(label);
      else criteria.push({ label: label + suffix, cells: results.map(toCell) });
    });
  }
  const [price, ...details] = factRows(homes, now);
  return { rows: [...(price ? [price] : []), ...criteria, ...details], allMeet, noneSay, sources: [...sources] };
}
