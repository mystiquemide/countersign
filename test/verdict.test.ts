import assert from "node:assert/strict";
import test from "node:test";
import { evaluateVerdict, type CheckResult } from "../src/lib/preflight";

const check = (id: CheckResult["id"], status: CheckResult["status"], detail = `${id} ${status}`): CheckResult => ({
  id,
  label: id,
  status,
  value: status,
  detail,
  source: "test",
  data: {},
});

test("warnings never block a preflight", () => {
  const result = evaluateVerdict([
    check("registry", "PASS"),
    check("policy", "PASS"),
    check("pause", "PASS"),
    check("multiplier", "WARN"),
    check("oracle", "WARN"),
    check("deviation", "PASS"),
    check("liquidity", "PASS"),
  ]);
  assert.equal(result.verdict, "PASS");
});

test("the first failing check provides the block reason", () => {
  const result = evaluateVerdict([
    check("registry", "PASS"),
    check("policy", "FAIL", "policy failure"),
    check("pause", "FAIL", "pause failure"),
    check("multiplier", "PASS"),
    check("oracle", "PASS"),
    check("deviation", "PASS"),
    check("liquidity", "PASS"),
  ]);
  assert.deepEqual(result, { verdict: "BLOCK", reason: "policy failure" });
});

test("all passing checks produce a pass verdict", () => {
  const result = evaluateVerdict([
    check("registry", "PASS"),
    check("policy", "PASS"),
    check("pause", "PASS"),
    check("multiplier", "PASS"),
    check("oracle", "PASS"),
    check("deviation", "PASS"),
    check("liquidity", "PASS"),
  ]);
  assert.equal(result.verdict, "PASS");
});
