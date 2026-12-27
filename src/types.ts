export type CriterionStatus = "pass" | "fail" | "unknown";

/** One criterion checked against one home. "unknown" is never treated as a pass. */
export interface CriterionResult {
  status: CriterionStatus;
  value: string | number | boolean | null;
  source: string | null;
  checkedAt: string;
}
