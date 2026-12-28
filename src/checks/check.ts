import type { Criteria } from "../criteria";
import type { Home } from "../types";

/** Something learned about a home from its location rather than its listing. */
export interface Fact {
  status: "pass" | "fail" | "unknown";
  /** What the card shows, such as "About 10–15 min". */
  display: string | null;
  note: string | null;
  /** A condition on a pass, which ranks it below one without. */
  limit?: string | null;
  source: string | null;
  checkedAt: string;
}

/** Facts for each home id, by criterion key. */
export type Facts = Map<string, Record<string, Fact>>;

/** A check that asks an outside service about homes' locations. */
export interface LocationCheck {
  /** The most homes to check at once, best first, to stay within free limits. */
  maxHomes: number;
  /** How many times to check more homes when too few pass. */
  batches: number;
  applies(criteria: Criteria): boolean;
  run(homes: Home[], criteria: Criteria, now: Date): Promise<Facts>;
}

/** The same answer for every home, for when a service fails or cannot help. */
export function sameForAll(homes: Home[], key: string, note: string, now: Date): Facts {
  const fact: Fact = { status: "unknown", display: null, note, source: null, checkedAt: now.toISOString() };
  return new Map(homes.map((home) => [home.id, { [key]: fact }]));
}

export function merge(into: Facts, from: Facts): void {
  for (const [id, facts] of from) into.set(id, { ...into.get(id), ...facts });
}
