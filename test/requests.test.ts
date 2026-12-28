import { expect, test } from "vitest";
import requests from "../evals/requests.json";
import { criteriaSchema } from "../src/criteria";

/** The full run needs saved listings, which are not in the repository. This part always runs. */
test.each(requests.filter((r) => r.args).map((r) => [r.say, r.args!]))("our arguments fit the tool: %s", (_say, args) => {
  for (const criteria of [args.must_haves, (args as { nice_to_haves?: object }).nice_to_haves]) {
    // Equal means nothing was dropped as an unknown field.
    if (criteria) expect(criteriaSchema.parse(criteria)).toEqual(criteria);
  }
});
