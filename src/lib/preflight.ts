export const CHECK_ORDER = [
  "registry",
  "policy",
  "pause",
  "multiplier",
  "oracle",
  "deviation",
  "liquidity",
] as const;

export type CheckId = (typeof CHECK_ORDER)[number];
export type CheckStatus = "PASS" | "WARN" | "FAIL";

export type CheckResult = {
  id: CheckId;
  label: string;
  status: CheckStatus;
  value: string;
  detail: string;
  source: string;
  data: Readonly<Record<string, string | number | boolean | null>>;
};

export type Verdict = "PASS" | "BLOCK";

export type VerdictResult = {
  verdict: Verdict;
  reason: string;
};

export function evaluateVerdict(checks: readonly CheckResult[]): VerdictResult {
  const firstFailure = CHECK_ORDER
    .map((id) => checks.find((check) => check.id === id))
    .find((check) => check?.status === "FAIL");

  if (firstFailure) {
    return { verdict: "BLOCK", reason: firstFailure.detail };
  }

  return {
    verdict: "PASS",
    reason: "All seven preflight checks passed or returned a visible warning.",
  };
}
