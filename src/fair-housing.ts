import type { Criteria } from "./criteria";

const GROUP = "white|black|african|hispanic|latin[oax]|asian|indian|jewish|christian|catholic|muslim|hindu|gay|straight|american|immigrant|foreign";
const PLACE = "people|person|neighbou?rhood|area|communit(?:y|ies)|residents?|famil(?:y|ies)|tenants?|neighbou?rs?|population";
const PROTECTED = new RegExp(
  `\\b(?:${GROUP})s?[\\s-]+(?:${PLACE})\\b|\\bno (?:kids|children|families|immigrants|section 8)\\b|\\b(?:adults|christians|whites|women|men) only\\b|\\b(?:racial|ethnic|religious|demographic)\\w*`,
  "i",
);

/**
 * Removes criteria about who lives somewhere. A listing search must not filter
 * on race, religion, family status and similar traits. Accessibility features
 * describe the home, so they are kept.
 */
export function removeProtected(criteria: Criteria): { criteria: Criteria; removed: string[] } {
  if (!criteria.features) return { criteria, removed: [] };
  const isProtected = (f: { label: string; terms: string[] }) => [f.label, ...f.terms].some((t) => PROTECTED.test(t));
  return {
    criteria: { ...criteria, features: criteria.features.filter((f) => !isProtected(f)) },
    removed: criteria.features.filter(isProtected).map((f) => f.label),
  };
}
