import { z } from "zod";
import type { Commute, Criteria } from "../criteria";
import type { Home } from "../types";
import { type Fact, type Facts, type LocationCheck, merge, sameForAll } from "./check";
import type { OpenDataClient } from "./http";

export const commuteKey = (c: Commute) => `commute:${c.by}:${c.max_minutes}:${c.to.toLowerCase()}`;

const COSTING = { drive: "auto", bike: "bicycle", walk: "pedestrian" } as const;

const placesSchema = z.array(z.object({ lat: z.coerce.number(), lon: z.coerce.number(), display_name: z.string() }));

type Ring = [number, number][];
const areaSchema = z.object({
  features: z.array(
    z.object({
      properties: z.object({ contour: z.number() }),
      geometry: z.discriminatedUnion("type", [
        z.object({ type: z.literal("Polygon"), coordinates: z.array(z.array(z.tuple([z.number(), z.number()]))) }),
        z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(z.array(z.array(z.tuple([z.number(), z.number()])))) }),
      ]),
    }),
  ),
});

function inRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The first ring is the outline and the rest are holes. */
export const inPolygon = (lng: number, lat: number, [outline, ...holes]: Ring[]): boolean =>
  !!outline && inRing(lng, lat, outline) && !holes.some((hole) => inRing(lng, lat, hole));

/** Times to draw. The limit itself is always one, and the last shows near misses. */
export const bands = (max: number): number[] =>
  [...new Set([Math.round(max / 2), Math.round(max * 0.75), max, Math.round(max * 1.5)])].filter((t) => t >= 3);

function describe(minutes: number[], reachedIn: number | undefined): string {
  if (reachedIn === undefined) return `Over ${minutes.at(-1)} min`;
  const below = minutes[minutes.indexOf(reachedIn) - 1];
  return below === undefined ? `Under ${reachedIn} min` : `About ${below}–${reachedIn} min`;
}

/**
 * Asks once for the area from which the destination can be reached in time, then
 * tests every home against it. Routing each home would be a request per home,
 * which the free service does not allow.
 */
export function commuteCheck(client: OpenDataClient): LocationCheck {
  async function one(commute: Commute, homes: Home[], now: Date): Promise<Facts> {
    const key = commuteKey(commute);
    if (commute.by === "transit") {
      return sameForAll(homes, key, "Transit times are not available yet, so check a trip planner.", now);
    }
    try {
      const query = new URLSearchParams({ format: "jsonv2", limit: "1", countrycodes: "us", q: commute.to });
      const [place] = placesSchema.parse(
        await client.getJson("nominatim", `https://nominatim.openstreetmap.org/search?${query}`),
      );
      if (!place) return sameForAll(homes, key, `Could not find “${commute.to}” on the map.`, now);

      const minutes = bands(commute.max_minutes);
      const json = JSON.stringify({
        locations: [{ lat: place.lat, lon: place.lon }],
        costing: COSTING[commute.by],
        contours: minutes.map((time) => ({ time })),
        polygons: true,
        // Travel towards the destination, not away from it.
        reverse: true,
        denoise: 0.3,
        generalize: 80,
      });
      const area = areaSchema.parse(
        await client.getJson("valhalla", `https://valhalla1.openstreetmap.de/isochrone?${new URLSearchParams({ json })}`),
      );
      const reaches = (home: Home, time: number) =>
        area.features
          .filter((f) => f.properties.contour === time)
          .flatMap(({ geometry: g }) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates))
          .some((polygon) => inPolygon(home.lng!, home.lat!, polygon));

      const note = `To ${place.display_name.split(", ").slice(0, 3).join(", ")}${commute.by === "drive" ? ", without traffic" : ""}`;
      return new Map(
        homes.map((home): [string, Record<string, Fact>] => {
          const known = home.lat !== null && home.lng !== null;
          const reachedIn = known ? minutes.find((time) => reaches(home, time)) : undefined;
          return [home.id, {
            [key]: {
              status: !known ? "unknown" : reachedIn !== undefined && reachedIn <= commute.max_minutes ? "pass" : "fail",
              display: known ? describe(minutes, reachedIn) : null,
              note: known ? note : "This listing has no map location.",
              source: known ? "OpenStreetMap" : null,
              checkedAt: now.toISOString(),
            },
          }];
        }),
      );
    } catch (error) {
      console.error("commute", error instanceof Error ? error.message : "failed");
      return sameForAll(homes, key, "The travel time service did not respond.", now);
    }
  }

  return {
    maxHomes: Infinity,
    applies: (criteria: Criteria) => !!criteria.commutes?.length,
    async run(homes, criteria, now) {
      const facts: Facts = new Map();
      for (const commute of criteria.commutes ?? []) merge(facts, await one(commute, homes, now));
      return facts;
    },
  };
}
