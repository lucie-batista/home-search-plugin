import { describe, expect, test } from "vitest";
import { isRoomRental, mentions, perBedroomRent, petPolicy } from "../src/listing-text";

const text = (description: string | null, features: string[] = []) => ({ description, features });

describe("petPolicy", () => {
  test.each([
    ["This is a pet friendly building.", "dogs", "pass"],
    ["Pets are welcome.", "cats", "pass"],
    ["Sorry, no pets.", "dogs", "fail"],
    ["Pets are not allowed.", "cats", "fail"],
    ["Pet friendly, but no dogs please.", "dogs", "fail"],
    ["Pet friendly, but no dogs please.", "cats", "pass"],
    ["Cats only.", "dogs", "fail"],
    ["Pets are welcome on a case by case basis.", "dogs", "unknown"],
    ["Sunny corner unit near the dog park.", "dogs", "unknown"],
    [null, "dogs", "unknown"],
  ] as const)("%s → %s: %s", (description, pet, status) => {
    expect(petPolicy(text(description), pet).status).toBe(status);
  });

  test("reads amenity lists and keeps the quote", () => {
    expect(petPolicy(text(null, ["Pets: cats, small dogs"]), "cats")).toEqual({
      status: "pass", evidence: "Pets: cats, small dogs", limit: null,
    });
  });

  test.each([
    ["Pets: cats, small dogs", "pass", "Small dogs only"],
    ["Pet friendly. No large dogs.", "pass", "Small dogs only"],
    ["No large dogs.", "unknown", "Small dogs only"],
    ["Dogs allowed up to 40 lbs.", "pass", "Weight limit of 40 lb"],
    ["Dogs welcome. Breed restrictions apply.", "pass", "Breed restrictions"],
    ["Dogs welcome.", "pass", null],
  ] as const)("limits on dogs: %s", (description, status, limit) => {
    expect(petPolicy(text(description), "dogs")).toMatchObject({ status, limit });
  });
});

describe("mentions", () => {
  test.each([
    ["Has an in-unit washer and dryer.", ["in unit washer"], "pass"],
    ["Two balconies and a patio.", ["balcony", "balconies"], "pass"],
    ["There is no balcony.", ["balcony"], "fail"],
    ["Parking is not included.", ["parking"], "fail"],
    ["No fee. Parking included.", ["parking"], "pass"],
    ["No fee, parking included.", ["parking"], "pass"],
    ["No fee parking included.", ["parking"], "pass"],
    ["No private balcony.", ["balcony"], "fail"],
    ["The unit does not have a balcony.", ["balcony"], "fail"],
    ["Laundry hookup", ["laundry"], "unknown"],
    ["Washer and dryer connections add convenience.", ["washer"], "unknown"],
    ["Laundry hookup in unit. Laundry room downstairs.", ["laundry"], "pass"],
    ["Close to shops.", ["parking"], "unknown"],
    ["Elevated ceilings.", ["elevator"], "unknown"],
  ] as const)("%s", (description, terms, status) => {
    expect(mentions(text(description), [...terms]).status).toBe(status);
  });

  test("treats terms as plain text, not patterns", () => {
    expect(mentions(text("Plain."), ["(.*)+", ".*"]).status).toBe("unknown");
  });
});

test("spots rent quoted per bedroom", () => {
  expect(perBedroomRent("Rent is $1,300 per bedroom per month, so it is $2,600 in total.")).toContain("$1,300 per bedroom");
  expect(perBedroomRent("$950/person. Utilities included.")).not.toBeNull();
  expect(perBedroomRent("A $2,600 two bedroom apartment with one bathroom per bedroom.")).toBeNull();
});

test.each([
  ["Private room in a shared apartment near the L train.", true],
  ["Room for rent, utilities included.", true],
  ["Coliving with weekly cleaning.", true],
  ["Leased by the bedroom to students.", true],
  ["Two bedrooms with a private room for guests and shared laundry.", false],
  ["Shared backyard. Perfect for roommates.", false],
  ["Large living room for rent-stabilized living.", false],
] as const)("room rental or whole home: %s", (description, room) => {
  expect(isRoomRental({ features: [], description })).toBe(room);
});
