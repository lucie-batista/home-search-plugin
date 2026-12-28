import { expect, test } from "vitest";
import { mapScript } from "../src/map";

type Point = { lat: number; lng: number };
const { fitMap, project } = new Function(`${mapScript}; return { fitMap, project };`)() as {
  fitMap(homes: Point[], width: number, height: number): { zoom: number; left: number; top: number; pins: { x: number; y: number }[] };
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

test("one home is centered, and homes at one address do not hide each other", () => {
  const home = { lat: 30.27, lng: -97.74 };
  const [only] = fitMap([home], 600, 260).pins;
  expect(only!.x).toBeCloseTo(300, 0);
  const [a, b] = fitMap([home, home], 600, 260).pins;
  expect(Math.abs(a!.x - b!.x)).toBeGreaterThanOrEqual(28);
});
