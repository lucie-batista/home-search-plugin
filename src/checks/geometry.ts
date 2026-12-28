import type { Home } from "../types";

/** Longitude, latitude. */
export type Point = [number, number];

export const METERS_PER_MILE = 1609.34;
const METERS_PER_DEGREE = 111_320;

export function inRing(lng: number, lat: number, ring: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Straight-line meters from a home to a line of points. Accurate at the scale of a city. */
export function metersToLine(home: Home, line: Point[]): number {
  const kx = METERS_PER_DEGREE * Math.cos((home.lat! * Math.PI) / 180);
  const at = ([lng, lat]: Point): Point => [(lng - home.lng!) * kx, (lat - home.lat!) * METERS_PER_DEGREE];
  let nearest = Infinity;
  line.forEach((point, i) => {
    const [bx, by] = at(point);
    const [ax, ay] = at(line[i - 1] ?? point);
    const [dx, dy] = [bx - ax, by - ay];
    const length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
    nearest = Math.min(nearest, Math.hypot(ax + t * dx, ay + t * dy));
  });
  return nearest;
}
