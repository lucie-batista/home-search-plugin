import { z } from "zod";
import type { CriterionResult } from "./types";

const criterionResultSchema = z.object({
  status: z.enum(["pass", "fail", "unknown"]),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  source: z.string().nullable(),
  checkedAt: z.string(),
}) satisfies z.ZodType<CriterionResult>;

export const homeSchema = z.object({
  isSample: z.boolean(),
  address: z.string(),
  monthlyRentUsd: z.number(),
  beds: z.number(),
  baths: z.number(),
  criteria: z.array(z.object({ label: z.string(), result: criterionResultSchema })),
});

export type Home = z.infer<typeof homeSchema>;

const checkedAt = "2026-12-27T00:00:00Z";

export const sampleHome: Home = {
  isSample: true,
  address: "123 Example Street, Apt 4, New York, NY",
  monthlyRentUsd: 2850,
  beds: 2,
  baths: 1,
  criteria: [
    { label: "Under $3,000", result: { status: "pass", value: 2850, source: "Sample data", checkedAt } },
    { label: "2+ bedrooms", result: { status: "pass", value: 2, source: "Sample data", checkedAt } },
    { label: "Allows dogs", result: { status: "unknown", value: null, source: null, checkedAt } },
  ],
};
