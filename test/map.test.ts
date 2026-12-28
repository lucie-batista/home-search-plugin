import { expect, test } from "vitest";
import { mapScript } from "../src/map";

type Point = { lat: number; lng: number };
const { fitMap, project } = new Function(`${mapScript}; return { fitMap, project };`)() as {
  fitMap(homes: Point[], width: number, height: number): { zoom: number; tile: number; left: number; top: number; pins: { x: number; y: number }[] };
  project(home: Point, size: number): { x: number; y: number };
};

test("finds the published tile for a known place", () => {
  // Brooklyn at zoom 13 is tile 2413, 3080 in the standard web map grid.
  const { x, y } = project({ lat: 40.69, lng: -73.94 }, 256 * 2 ** 13);
  expect([Math.floor(x / 256), Math.floor(y / 256)]).toEqual([2413, 3080]);
});

test.each([[700, 260], [320, 260]])("every pin is inside a map %d wide", (width, height) => {
  const homes = [{ lat: 40.70, lng: -73.92 }, { lat: 40.58, lng: -73.96 }, { lat: 40.65, lng: -74.01 }];
  for (const { x, y } of fitMap(homes, width, height).pins) {
    expect(x).toBeGreaterThan(14);
    expect(x).toBeLessThan(width - 14);
    expect(y).toBeGreaterThan(14);
    expect(y).toBeLessThan(height - 14);
  }
});

test("the homes fill the map, however far apart they are", () => {
  for (const spread of [0.02, 0.03, 0.05, 0.08, 0.13]) {
    const { pins, tile } = fitMap([{ lat: 40.6, lng: -73.95 }, { lat: 40.6 + spread, lng: -73.95 }], 330, 260);
    expect(Math.abs(pins[0]!.y - pins[1]!.y)).toBeCloseTo(260 - 3 * 28, 0);
    expect(tile).toBeGreaterThan(180);
    expect(tile).toBeLessThan(363);
  }
});

test("one home is centered, and homes at one address do not hide each other", () => {
  const home = { lat: 30.27, lng: -97.74 };
  const [only] = fitMap([home], 600, 260).pins;
  expect(only!.x).toBeCloseTo(300, 0);
  const [a, b] = fitMap([home, home], 600, 260).pins;
  expect(Math.hypot(a!.x - b!.x, a!.y - b!.y)).toBeGreaterThanOrEqual(28);
});

test("a pin stays beside its home when neighbors crowd it", () => {
  const block = { lat: 30.17, lng: -97.75 };
  const { pins } = fitMap([block, block, block, { lat: 30.38, lng: -97.70 }, block], 600, 260);
  for (const i of [1, 2, 4]) expect(Math.hypot(pins[i]!.x - pins[0]!.x, pins[i]!.y - pins[0]!.y)).toBeLessThan(40);
  for (const [i, a] of pins.entries()) for (const b of pins.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(28);
});
