import type { CriterionStatus, Home } from "./types";

/**
 * Reads facts out of a listing's own words. The rules are deliberately cautious:
 * no mention is "unknown", and every pass or fail comes with the quote behind it.
 */
interface TextFact {
  status: CriterionStatus;
  evidence: string | null;
}

const UNKNOWN: TextFact = { status: "unknown", evidence: null };
const MAX_QUOTE = 160;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function passages(home: Pick<Home, "features" | "description">): string[] {
  const sentences = (home.description ?? "").split(/(?<=[.!?])\s+|\n+|\s[•·]\s/);
  return [...home.features, ...sentences].map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function quote(passage: string, at: number): string {
  if (passage.length <= MAX_QUOTE) return passage;
  const start = Math.max(0, Math.min(at - 60, passage.length - MAX_QUOTE));
  const cut = passage.slice(start, start + MAX_QUOTE);
  return `${start > 0 ? "…" : ""}${cut.trim()}${start + MAX_QUOTE < passage.length ? "…" : ""}`;
}

const NEGATED_BEFORE = /\b(no|not|without|never|lacks?|cannot|can't|isn't|aren't|don't|doesn't)\b[^,;:]{0,20}$/i;
const NEGATED_AFTER = /^[^,;:.]{0,15}\b(not|isn't|aren't|unavailable|prohibited)\b/i;

/** Looks for any of the terms as whole words. */
export function mentions(home: Pick<Home, "features" | "description">, terms: string[]): TextFact {
  // Spaces and hyphens are interchangeable: "in unit" and "in-unit".
  const pattern = new RegExp(
    `(?<![\\w])(?:${terms.map((t) => escapeRegExp(t.trim()).replace(/[\s-]+/g, "[\\s-]+")).join("|")})(?:s|es)?(?![\\w])`,
    "i",
  );
  let denied: TextFact | null = null;
  for (const passage of passages(home)) {
    const match = pattern.exec(passage);
    if (!match) continue;
    const evidence = quote(passage, match.index);
    const before = passage.slice(0, match.index);
    const after = passage.slice(match.index + match[0].length);
    if (NEGATED_BEFORE.test(before) || NEGATED_AFTER.test(after)) denied ??= { status: "fail", evidence };
    else return { status: "pass", evidence };
  }
  return denied ?? UNKNOWN;
}

const PETS_DENIED = /\bno (pets|animals)\b|\bpets?\b[^.;]{0,12}\bnot (allowed|permitted|accepted)|\bpets?:\s*(no|none)\b|\bservice animals only\b/i;
const PETS_CONDITIONAL = /\bpets?\b[^.;]{0,40}\b(case[- ]by[- ]case|negotiable|upon approval|with approval|considered)\b/i;
const PETS_ALLOWED = /\bpets?[\s-]+(friendly|allowed|ok|okay|welcome|permitted)\b|\bpets are (welcome|allowed|ok)\b/i;

export function petPolicy(home: Pick<Home, "features" | "description">, pet: "dogs" | "cats"): TextFact {
  const one = pet.slice(0, -1);
  const other = pet === "dogs" ? "cats?" : "dogs?";
  const denied = new RegExp(`\\bno (large |big )?${one}s?\\b|\\b${one}s?\\b[^.;,]{0,12}\\bnot (allowed|permitted|accepted)|\\b${other} only\\b`, "i");
  const allowed = new RegExp(`\\b${one}s?[\\s-]+(friendly|allowed|ok|okay|welcome|permitted)\\b|\\bpets?:[^.;]*\\b${one}s?\\b`, "i");

  // A restriction anywhere outweighs a general "pet friendly" elsewhere.
  const rules: [RegExp, CriterionStatus][] = [
    [denied, "fail"],
    [PETS_DENIED, "fail"],
    [PETS_CONDITIONAL, "unknown"],
    [allowed, "pass"],
    [PETS_ALLOWED, "pass"],
  ];
  const all = passages(home);
  for (const [pattern, status] of rules) {
    for (const passage of all) {
      const match = pattern.exec(passage);
      if (match) return { status, evidence: quote(passage, match.index) };
    }
  }
  return UNKNOWN;
}

/** Why an advertised rent may not be for the whole home, or null if it looks fine. */
export function rentCaveat(rent: number | null | undefined, beds: number | null | undefined, description: string | null): string | null {
  const advertised = rent ? `Advertised at $${rent.toLocaleString("en-US")}` : "Advertised without a clear price";
  const perBedroom = perBedroomRent(description);
  if (perBedroom) return `${advertised}, but the listing says: “${perBedroom}”`;
  // Shared homes are often listed with every bedroom but the price of one.
  if (rent && beds && beds >= 3 && rent / beds < 450) return `${advertised}, which is low for ${beds} bedrooms. It may be the price of one room.`;
  return null;
}

/** Finds rent quoted per bedroom or person, which makes the headline price misleading. */
export function perBedroomRent(description: string | null): string | null {
  const pattern = /\$\s?[\d,]+(?:\.\d+)?\s*(?:\/|per|a|each per)\s*(?:month\s*(?:\/|per)\s*)?(?:bed(?:room)?|room|person|tenant)\b|\b(?:rent|price|rate)[^.]{0,30}\bper (?:bed(?:room)?|person|tenant)\b/i;
  for (const passage of passages({ features: [], description })) {
    const match = pattern.exec(passage);
    if (match) return quote(passage, match.index);
  }
  return null;
}
