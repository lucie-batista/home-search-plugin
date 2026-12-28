import { expect, test } from "vitest";
import { statesNumber } from "../src/pasted";

test.each([
  ["Asking $450,000 for this home.", 450_000, true],
  ["Asking $450K.", 450_000, true],
  ["Listed at $1.2M", 1_200_000, true],
  ["$1.25 million", 1_250_000, true],
  ["Rent is $1,200 monthly", 1200, true],
  ["Built in 1998. 1,850 sq ft", 1850, true],
  ["Asking $450,000", 45_000, false],
  ["Asking $450,000", 425_000, false],
  ["No figures here", 2000, false],
] as const)("%s states %d: %s", (text, n, stated) => {
  expect(statesNumber(text, n)).toBe(stated);
});
