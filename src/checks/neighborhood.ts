import { z } from "zod";
import type { Home } from "../types";
import { inPolygon } from "./commute";
import type { Fact, Facts, LocationCheck } from "./check";
import { METERS_PER_MILE, metersToLine } from "./geometry";
import type { OpenDataClient } from "./http";

export const NEIGHBORHOOD_KEY = "neighborhoods";

const ring = z.array(z.tuple([z.number(), z.number()]));
const foundSchema = z.array(z.object({
  category: z.string(),
  lat: z.coerce.number(),
  lon: z.coerce.number(),
  geojson: z.object({ type: z.string(), coordinates: z.unknown() }),
}));

interface Area {
  name: string;
  center: [number, number];
  /** Empty when the map has only a center point, as it does for most of the US. */
  outline: z.infer<typeof ring>[][];
}

/** Without an outline, this close to the center is in or beside it, and this far is not. */
const NEAR_MILES = 0.5;
const FAR_MILES = 1.5;

type Answer = Pick<Fact, "status" | "display" | "note" | "limit">;

export function judgeArea(home: Home, { name, center, outline }: Area): Answer {
  if (outline.length) {
    const inside = outline.some((polygon) => inPolygon(home.lng!, home.lat!, polygon));
    return { status: inside ? "pass" : "fail", display: inside ? `In ${name}` : `Not in ${name}`, note: null };
  }
  const miles = metersToLine(home, [center]) / METERS_PER_MILE;
  const display = `${miles.toFixed(1)} mi from center`;
  const note = `The map has no outline for ${name}, only its center.`;
  if (miles > FAR_MILES) return { status: "fail", display, note };
  if (miles > NEAR_MILES) return { status: "unknown", display, note };
  return { status: "pass", display, note, limit: `${miles.toFixed(1)} mi from the center of ${name}, so confirm the neighborhood` };
}

/**
 * Places homes in a neighborhood by their position, for listings that do not
 * name one. Homes for sale never do.
 */
export function neighborhoodCheck(client: OpenDataClient): LocationCheck {
  async function find(name: string, city: string, state: string): Promise<Area | null> {
    // The map calls San Francisco's Mission District just "Mission".
    for (const text of new Set([name, name.replace(/ (district|neighborhood)$/i, "")])) {
      const query = new URLSearchParams({
        format: "jsonv2", limit: "5", countrycodes: "us", layer: "address",
        polygon_geojson: "1", polygon_threshold: "0.0003", q: `${text}, ${city}, ${state}`,
      });
      const found = foundSchema.parse(
        await client.getJson("nominatim", `https://nominatim.openstreetmap.org/search?${query}`),
      );
      // A shop or bus stop can share the name.
      const place = found.find((p) => p.category === "place" || p.category === "boundary");
      if (!place) continue;
      const { type, coordinates } = place.geojson;
      const outline = type === "Polygon" ? [z.array(ring).parse(coordinates)]
        : type === "MultiPolygon" ? z.array(z.array(ring)).parse(coordinates) : [];
      return { name, center: [place.lon, place.lat], outline };
    }
    return null;
  }

  return {
    maxHomes: Infinity,
    batches: 1,
    applies: (criteria) => !!criteria.neighborhoods?.length,
    async run(homes, criteria, now): Promise<Facts> {
      const unnamed = homes.filter((h) => h.neighborhood === null);
      const where = unnamed.find((h) => h.city);
      const areas: Area[] = [];
      let missing: string | null = null;
      if (where) {
        for (const name of criteria.neighborhoods ?? []) {
          try {
            const area = await find(name, where.city, where.state);
            if (area) areas.push(area);
            else missing = `Could not find ${name} on the map.`;
          } catch (error) {
            console.error("neighborhood", error instanceof Error ? error.message : "failed");
            missing = "The map service did not respond.";
          }
        }
      }
      const judge = (home: Home): Answer => {
        if (home.lat === null || home.lng === null) {
          return { status: "unknown", display: null, note: "This listing has no map location." };
        }
        const answers = areas.map((area) => judgeArea(home, area));
        return answers.find((a) => a.status === "pass")
          ?? answers.find((a) => a.status === "unknown")
          // It could still be in the one that was not found.
          ?? (missing || !answers.length
            ? { status: "unknown", display: null, note: missing ?? "This listing does not name its neighborhood." }
            : answers[0]!);
      };
      return new Map(unnamed.map((home): [string, Record<string, Fact>] => {
        const answer = judge(home);
        return [home.id, {
          [NEIGHBORHOOD_KEY]: { ...answer, source: answer.display ? "OpenStreetMap" : null, checkedAt: now.toISOString() },
        }];
      }));
    },
  };
}
