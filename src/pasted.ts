import { z } from "zod";
import { isRoomRental, rentCaveat } from "./listing-text";
import { type Home, PROPERTY_TYPES } from "./types";

/**
 * A listing the user pasted. ChatGPT reads the plain facts out of it. The rest
 * is searched for in the text itself, so each answer can still quote it.
 */
export const pastedSchema = z.object({
  mode: z.enum(["rent", "buy"]),
  text: z.string().trim().min(20).max(10_000)
    .describe("Everything the user pasted about the listing, word for word, including the address and price at the top. Do not summarize or correct"),
  address: z.string().trim().min(5).max(200).optional()
    .describe("With city and state. Needed for commute, nearby places, roads and flood risk"),
  price: z.number().positive().optional().describe("Sale price, or rent per month"),
  beds: z.number().int().nonnegative().optional().describe("0 for a studio"),
  baths: z.number().nonnegative().optional(),
  sqft: z.number().positive().optional(),
  property_type: z.enum(PROPERTY_TYPES).exclude(["room"]).optional(),
  year_built: z.number().int().optional(),
  hoa_monthly: z.number().nonnegative().optional(),
});

export type Pasted = z.infer<typeof pastedSchema>;

/**
 * Whether a number appears in the text, so a figure ChatGPT misread or made up
 * is not shown as the listing's. "$450,000", "$450K" and "$1.2M" all count.
 */
export const statesNumber = (text: string, n: number): boolean => numbersIn(text).some((m) => Math.abs(m.value - n) < 0.01);

function numbersIn(text: string): { value: number; dollars: boolean }[] {
  return [...text.matchAll(/(\$\s?)?(\d[\d,]*(?:\.\d+)?)(?:\s*(k|m|thousand|million)\b)?/gi)].map(([, dollars, digits, unit]) => {
    const scale = /^[kt]/i.test(unit ?? "") ? 1000 : unit ? 1_000_000 : 1;
    return { value: Number(digits!.replaceAll(",", "")) * scale, dollars: dollars !== undefined };
  });
}

/** Whether the text gives a price at all, and not only an HOA fee or a pet deposit. */
const statesPrice = (text: string, mode: Pasted["mode"]) =>
  numbersIn(text).some((m) => m.dollars && m.value >= (mode === "buy" ? 20_000 : 500));

export function pastedHome(p: Pasted, place: { lat: number; lon: number } | null, now: Date): { home: Home; notes: string[] } {
  const notes: string[] = [];
  const ignored: string[] = [];
  const stated = (label: string, n: number | undefined): number | null => {
    if (n === undefined) return null;
    if (statesNumber(p.text, n)) return n;
    ignored.push(label);
    return null;
  };
  // ChatGPT may leave the price out of the text it passes on. Only a price that
  // disagrees with the text is dropped: hiding one the user can see is worse.
  const priceMissing = p.price !== undefined && !statesPrice(p.text, p.mode);
  const price = priceMissing ? p.price! : stated("price", p.price);
  const beds = p.beds ?? null;
  const caveat = p.mode === "rent" ? rentCaveat(price, beds, p.text) : null;
  const sqft = stated("size", p.sqft);
  const yearBuilt = stated("year built", p.year_built);
  // A listing says "no HOA" more often than "$0".
  const hoaMonthly = p.hoa_monthly === 0 ? 0 : stated("HOA fee", p.hoa_monthly);

  if (priceMissing) notes.push("The price was not in the listing text that was checked, so confirm it on the listing.");
  if (ignored.length) notes.push(`Left as unknown because the pasted text does not say so: ${ignored.join(", ")}.`);
  if (p.mode === "rent" && isRoomRental({ features: [], description: p.text })) {
    notes.push("This looks like a room in a shared home, not a whole home.");
  }
  if (p.address && !place) notes.push("The address could not be found on the map, so its location was not checked.");

  return {
    notes,
    home: {
      id: `pasted:${crypto.randomUUID()}`, mode: p.mode, source: "Text you pasted",
      address: p.address ?? "Listing you pasted", city: "", state: "", zip: null, neighborhood: null,
      lat: place?.lat ?? null, lng: place?.lon ?? null,
      price: caveat ? null : price, priceMax: null, priceCaveat: caveat, priceFloor: caveat ? price : null,
      beds, baths: p.baths ?? null, sqft, propertyType: p.property_type ?? null, yearBuilt, hoaMonthly,
      features: [], description: p.text, photoUrl: null, listingUrl: null, listedDate: null, lastSeen: now.toISOString(),
    },
  };
}
