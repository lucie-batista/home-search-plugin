import { type Facts, type LocationCheck, merge } from "./checks/check";
import { type Criteria, NOT_CHECKED, daysListed, evaluate } from "./criteria";
import { QuotaSpentError } from "./providers/rentcast";
import { type CriterionResult, type Home, type ListingProvider, type ProviderResult, type SearchRequest, STALE_DAYS } from "./types";

export const MAX_RESULTS = 5;

export interface Match {
  home: Home;
  mustHaves: CriterionResult[];
  niceToHaves: CriterionResult[];
  daysListed: number | null;
  stale: boolean;
  /** The main thing to weigh up, in one sentence. */
  tradeoff: string;
  /** Other matching units in the same building, left out to keep results varied. */
  moreInBuilding: number;
}

export interface SearchOutcome {
  matches: Match[];
  /** Homes that fit, including those not shown. */
  totalMatches: number;
  /** How many of those are confirmed on every must-have. The rest have an unknown. */
  confirmedMatches: number;
  /** False when sources had more homes than we checked, so there may be more matches. */
  complete: boolean;
  suggestions: string[];
  notes: string[];
  /** False when no source could be asked, so "no homes" would be untrue. */
  searched: boolean;
}

const SUFFIXES: Record<string, string> = {
  street: "st", avenue: "ave", road: "rd", drive: "dr", place: "pl", lane: "ln", boulevard: "blvd",
  court: "ct", parkway: "pkwy", terrace: "ter", north: "n", south: "s", east: "e", west: "w",
};

function streetKey(home: Pick<Home, "address" | "city">): string {
  const lower = home.address.toLowerCase();
  const cityAt = lower.lastIndexOf(`, ${home.city.toLowerCase()}`);
  return (cityAt > 0 ? lower.slice(0, cityAt) : lower)
    .replace(/\b(apt|apartment|unit|suite|ste)\b\.?|#/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .map((word) => SUFFIXES[word] ?? word)
    .join(" ");
}

/** The same home written differently gives the same key; a different unit does not. */
export function addressKey(home: Pick<Home, "address" | "city" | "beds">): string {
  // Buildings listed without a unit use one address for every floor plan.
  return `${streetKey(home)}|${home.city.toLowerCase()}|${home.beds}`;
}

/** Keeps the best match in each building, so five results are five places to consider. */
export function onePerBuilding(matches: Match[]): Match[] {
  const buildings = new Map<string, Match>();
  for (const match of matches) {
    // House number and the start of the street name, before any unit.
    const key = streetKey(match.home).split(" ").slice(0, 3).join(" ");
    const best = buildings.get(key);
    if (best) best.moreInBuilding += 1;
    else buildings.set(key, { ...match, moreInBuilding: 0 });
  }
  return [...buildings.values()];
}

export function dedupe(homes: Home[]): Home[] {
  const newest = new Map<string, Home>();
  for (const home of homes) {
    const key = addressKey(home);
    const existing = newest.get(key);
    if (!existing || home.lastSeen > existing.lastSeen) newest.set(key, home);
  }
  return [...newest.values()];
}

const count = (results: CriterionResult[], status: CriterionResult["status"]) =>
  results.filter((r) => r.status === status).length;

const list = (labels: string[]) => labels.map((l) => `"${l}"`).join(", ");

/** One sentence on the main thing to weigh up. */
function describeTradeoff(must: CriterionResult[], nice: CriterionResult[], stale: boolean, days: number | null): string {
  const failed = must.filter((r) => r.status === "fail");
  if (failed.length) return `Does not meet ${list(failed.map((r) => r.label))}.`;
  const unknown = must.filter((r) => r.status === "unknown");
  const missed = nice.filter((r) => r.status === "fail");
  const unsure = nice.filter((r) => r.status === "unknown");
  const open = unknown.length ? `Not confirmed: ${list(unknown.map((r) => r.label))}.` : "";
  if (stale) return `Listed ${days} days ago, so confirm it is still available. ${open}`.trim();
  if (open) return `${open} Check before you visit.`;
  const limits = [...must, ...nice].filter((r) => r.limit).map((r) => r.limit!.charAt(0).toLowerCase() + r.limit!.slice(1));
  if (limits.length) return `Fits, with a condition: ${limits.join("; ")}.`;
  if (missed.length) return `Meets every must-have, but not ${list(missed.map((r) => r.label))}.`;
  if (unsure.length) return `Meets every must-have. The listing does not say about ${list(unsure.map((r) => r.label))}.`;
  return must.length + nice.length ? "Passes every check." : "Fits your location.";
}

/**
 * Doubts about a home: must-haves the listing leaves open, whether it is still
 * available, and a price the listing itself contradicts, which is worse than silence.
 */
const doubts = (m: Match) => count(m.mustHaves, "unknown") + Number(m.stale) + Number(m.home.priceCaveat !== null);

type Wanted = Pick<SearchRequest, "mustHaves" | "niceToHaves">;

/** Checks one home against everything asked for, whether or not it fits. */
function assess(home: Home, wanted: Wanted, now: Date, facts: Facts): Match {
  const mustHaves = evaluate(home, wanted.mustHaves, now, facts.get(home.id));
  const niceToHaves = evaluate(home, wanted.niceToHaves, now, facts.get(home.id));
  const days = daysListed(home, now);
  const stale = days !== null && days > STALE_DAYS[home.mode];
  return { home, mustHaves, niceToHaves, daysListed: days, stale, tradeoff: describeTradeoff(mustHaves, niceToHaves, stale, days), moreInBuilding: 0 };
}

/** Checks one home on its own, including its location. */
export async function checkHome(home: Home, wanted: Wanted, checks: LocationCheck[], now: Date): Promise<Match> {
  return assess(home, wanted, now, await locate([home], wanted, checks, now));
}

/** Runs every location check the criteria need on these homes. */
export async function locate(homes: Home[], wanted: Wanted, checks: LocationCheck[], now: Date): Promise<Facts> {
  const facts: Facts = new Map();
  for (const criteria of [wanted.mustHaves, wanted.niceToHaves]) {
    for (const check of checks.filter((c) => c.applies(criteria))) merge(facts, await check.run(homes, criteria, now));
  }
  return facts;
}

const conditions = (m: Match) => m.mustHaves.filter((r) => r.limit).length;

/** Fewest doubts first, then price if asked for, then fewest conditions, then nice-to-haves, then newest. */
export function rank(homes: Home[], request: SearchRequest, now: Date, facts: Facts = new Map()): Match[] {
  return homes
    .map((home) => assess(home, request, now, facts))
    .filter((m) => count(m.mustHaves, "fail") === 0)
    .sort(
      (a, b) =>
        doubts(a) - doubts(b) ||
        (request.cheapestFirst ? (a.home.price ?? Infinity) - (b.home.price ?? Infinity) || 0 : 0) ||
        conditions(a) - conditions(b) ||
        count(b.niceToHaves, "pass") - count(a.niceToHaves, "pass") ||
        count(a.niceToHaves, "fail") - count(b.niceToHaves, "fail") ||
        (a.daysListed ?? Infinity) - (b.daysListed ?? Infinity) ||
        a.home.id.localeCompare(b.home.id),
    );
}

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
const homesCount = (n: number) => `${n} home${n === 1 ? "" : "s"}`;

/** For homes that miss exactly one must-have, says what giving it up would gain. */
export function suggestRelaxations(homes: Home[], request: SearchRequest, now: Date, facts: Facts = new Map()): string[] {
  const nearMisses = new Map<string, { result: CriterionResult; homes: Home[] }>();
  for (const home of homes) {
    const failed = evaluate(home, request.mustHaves, now, facts.get(home.id)).filter((r) => r.status === "fail");
    const only = failed[0];
    if (!only || failed.length > 1) continue;
    // With no real price, there is no budget to suggest.
    if (only.key === "max_price" && home.price === null) continue;
    const group = nearMisses.get(only.key) ?? { result: only, homes: [] };
    group.homes.push(home);
    nearMisses.set(only.key, group);
  }
  return [...nearMisses.values()]
    .sort((a, b) => b.homes.length - a.homes.length)
    .slice(0, 3)
    .map(({ result, homes: missed }) => {
      if (result.key === "max_price") {
        const prices = missed.map((h) => h.price ?? 0).sort((a, b) => a - b);
        const step = request.mode === "buy" ? 5000 : 50;
        const target = Math.ceil((prices[Math.min(2, prices.length - 1)] ?? 0) / step) * step;
        const gained = prices.filter((p) => p <= target).length;
        return `Raising your maximum to ${usd(target)} adds ${homesCount(gained)}.`;
      }
      if (result.key === "min_beds") {
        const beds = Math.max(...missed.map((h) => h.beds ?? 0));
        const gained = missed.filter((h) => h.beds === beds).length;
        return `Accepting ${beds === 0 ? "a studio" : `${beds} bedroom${beds === 1 ? "" : "s"}`} adds ${homesCount(gained)}.`;
      }
      return `Dropping "${result.label}" adds ${homesCount(missed.length)}.`;
    });
}

/**
 * Sources filter on these, so near misses only appear if we ask more broadly.
 * `budget` multiplies the price limit.
 */
function loosen(request: SearchRequest, budget: number): SearchRequest {
  const m = request.mustHaves;
  const mustHaves: Criteria = { ...m };
  if (m.max_price !== undefined) mustHaves.max_price = budget === Infinity ? undefined : Math.round(m.max_price * budget);
  if (m.min_beds) mustHaves.min_beds = m.min_beds - 1;
  // At any price, the cheapest homes show the smallest raise that helps.
  return { ...request, mustHaves, includeOld: true, cheapestFirst: request.cheapestFirst || budget === Infinity };
}

/** When no home is one change away, says how far off the nearest one is. */
function describeClosest(homes: Home[], request: SearchRequest, now: Date, facts: Facts): string[] {
  const [closest] = homes
    .map((home) => ({ home, failed: evaluate(home, request.mustHaves, now, facts.get(home.id)).filter((r) => r.status === "fail") }))
    .filter(({ home, failed }) => failed.length > 0 && home.price !== null)
    .sort((a, b) => a.failed.length - b.failed.length || a.home.price! - b.home.price!);
  if (!closest) return [];
  const { beds, price } = closest.home;
  const size = beds === null ? "a home" : beds === 0 ? "a studio" : `a ${beds}-bedroom`;
  return [`The closest is ${size} at ${usd(price!)}${request.mode === "rent" ? " a month" : ""}, which misses ${list(closest.failed.map((r) => r.label))}.`];
}

/**
 * Runs the location checks the request needs, starting with the most promising
 * homes. If too few of those pass a must-have, it checks the next ones.
 */
async function checkLocations(
  homes: Home[], request: SearchRequest, checks: LocationCheck[], now: Date, slow: () => boolean,
): Promise<Facts> {
  const facts: Facts = new Map();
  for (const criteria of [request.mustHaves, request.niceToHaves]) {
    for (const check of checks.filter((c) => c.applies(criteria))) {
      const checked = new Set<string>();
      for (let batch = 0; batch < (criteria === request.mustHaves ? check.batches : 1); batch++) {
        if (batch && slow()) break;
        const ranked = rank(homes, request, now, facts);
        if (onePerBuilding(ranked.filter((m) => checked.has(m.home.id))).length >= MAX_RESULTS) break;
        const next = ranked.map((m) => m.home).filter((h) => !checked.has(h.id)).slice(0, check.maxHomes);
        if (!next.length) break;
        merge(facts, await check.run(next, criteria, now));
        for (const home of next) checked.add(home.id);
      }
    }
  }
  return facts;
}

/**
 * A room's price is for one room, but its bedroom count is for the whole flat,
 * so it looks like a bargain home. This search is for whole homes only.
 */
function withoutRooms(result: ProviderResult): ProviderResult {
  const homes = result.homes.filter((h) => h.propertyType !== "room");
  const left = result.homes.length - homes.length;
  if (!left) return result;
  const note = `${left} listing${left === 1 ? "" : "s"} for a room in a shared home ${left === 1 ? "was" : "were"} left out.`;
  return { ...result, homes, note: result.note ? `${result.note} ${note}` : note };
}

/** Once a search has taken this long, it works with what it has. */
const SLOW_MS = 20_000;

/**
 * Tries each source in order and stops at the first with a match. A scarce
 * source is asked only if the others had no homes at all, and asked again more
 * broadly only if it had none itself.
 */
export async function searchHomes(
  request: SearchRequest, providers: ListingProvider[], now: Date, checks: LocationCheck[] = [], clock: () => number = Date.now,
): Promise<SearchOutcome> {
  const started = clock();
  const slow = () => clock() - started > SLOW_MS;
  const notes: string[] = [];
  const facts: Facts = new Map();
  const seen: Home[] = [];
  let working: ListingProvider | undefined;

  const ask = async (provider: ListingProvider, query: SearchRequest): Promise<ProviderResult | null> => {
    try {
      return withoutRooms(await provider.search(query));
    } catch (error) {
      console.error(provider.name, error instanceof Error ? error.message : "failed");
      notes.push(
        error instanceof QuotaSpentError
          ? `${provider.name} was not searched: this project's free request allowance is used up.`
          : `${provider.name} could not be reached, so its homes are missing.`,
      );
      return null;
    }
  };

  /** The outcome if these homes contain a match, judged by what the user actually asked for. */
  const outcome = async (result: ProviderResult): Promise<SearchOutcome | null> => {
    const homes = dedupe(result.homes);
    merge(facts, await checkLocations(homes, request, checks, now, slow));
    const matches = rank(homes, request, now, facts);
    if (!matches.length) return null;
    const found = result.note ? [...notes, result.note] : [...notes];
    if (matches.some((m) => m.mustHaves.some((c) => c.note === NOT_CHECKED))) {
      found.push("Location was checked for the most promising homes only, so the total includes homes that may not fit.");
    }
    return {
      matches: onePerBuilding(matches).slice(0, MAX_RESULTS),
      totalMatches: matches.length,
      confirmedMatches: matches.filter((m) => m.mustHaves.every((c) => c.status === "pass")).length,
      complete: result.complete,
      suggestions: matches.length < 3 ? suggestRelaxations(homes, request, now, facts) : [],
      notes: found,
      searched: true,
    };
  };

  for (const provider of providers.filter((p) => p.modes.includes(request.mode))) {
    if (provider.scarce && seen.length) continue;
    const result = await ask(provider, request);
    if (!result) continue;
    working ??= provider;
    seen.push(...result.homes);
    const found = await outcome(result);
    if (found) return found;
  }

  let suggestions = suggestRelaxations(dedupe(seen), request, now, facts);
  // Close misses first, then any price, so an unrealistic budget still learns the
  // going rate. A scarce source gets one try, so it takes the middle.
  const budgets = working?.scarce ? (seen.length ? [] : [2]) : [1.25, Infinity];
  for (const budget of budgets) {
    if (!working || suggestions.length || slow()) break;
    const wider = await ask(working, loosen(request, budget));
    // Asking more broadly also brings back older listings, and one may fit as it is.
    const found = wider && (await outcome(wider));
    if (found) return found;
    seen.push(...(wider?.homes ?? []));
    suggestions = suggestRelaxations(dedupe(wider?.homes ?? []), request, now, facts);
  }
  if (!suggestions.length) suggestions = describeClosest(dedupe(seen), request, now, facts);
  return { matches: [], totalMatches: 0, confirmedMatches: 0, complete: true, suggestions, notes, searched: working !== undefined };
}
