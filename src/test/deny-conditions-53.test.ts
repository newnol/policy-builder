import { describe, expect, it } from "vitest";
import { evaluateLiteralConditions as evaluate } from "@/lib/kyverno/deny-conditions";

const c = (operator: string, key: unknown, value: unknown) => ({ key, operator, value });

describe("literal deny condition operators", () => {
  it.each([
    ["Equals", false, false, true],
    ["AllIn", ["my-app"], "my-app", true],
    ["NotIn", "ready", "ready", false],
    ["NotEquals", 1, 1, false],
    ["Equals", "128Mi", "0.125Gi", true],
    ["NotEquals", "1h", "60m", false],
    ["GreaterThan", "1100m", "1", true],
    ["LessThan", "128Mi", "1Gi", true],
    ["GreaterThanOrEquals", "0.1k", "100", true],
    ["LessThanOrEquals", 3, 2, false],
    ["DurationGreaterThan", "1h30m", 5399, true],
    ["DurationGreaterThanOrEquals", "-1s", "-999ms", false],
    ["DurationLessThan", "1.25s", "1250ms", false],
    ["DurationLessThanOrEquals", "250µs", "0.25ms", true],
    ["AnyIn", ["dev", "prod"], ["prod"], true],
    ["AllIn", ["dev", "prod"], ["prod"], false],
    ["AnyNotIn", ["dev", "prod"], ["prod"], true],
    ["AllNotIn", ["dev", "prod"], ["prod"], false],
    ["In", ["dev", "prod"], ["dev", "prod", "test"], true],
    ["NotIn", ["dev", "prod"], ["prod"], true],
    ["In", ["dev", "prod"], ["prod"], false],
    ["NotIn", "true", [true, false], false],
    ["AnyIn", "2", [1, 2, 3], true],
    ["AllNotIn", ["dev", "test"], ["prod"], true],
  ] as const)("%s compares %j with %j", (op, key, value, expected) => {
    expect(evaluate({ all: [c(op, key, value)] })).toBe(expected);
  });

  it("combines any/all with AND and treats a legacy list as all", () => {
    const t = c("Equals", "web", "web"),
      f = c("Equals", "web", "api");
    expect(evaluate({ any: [f, t], all: [t] })).toBe(true);
    expect(evaluate({ any: [t], all: [t, f] })).toBe(false);
    expect(evaluate({ any: [f], all: [t] })).toBe(false);
    expect(evaluate([t, f])).toBe(false);
  });

  it.each([
    { all: [c("NotEquals", "1Mi", "bad-unit")] },
    { all: [c("AnyNotIn", "no", "true")] },
    null,
    {},
    [],
    { any: [] },
    { all: [] },
    { any: {} },
    { wrong: [] },
    { all: [null] },
    { any: [c("Unknown", 3, 2)] },
    { all: [c("Equals", ["x"], ["x"])] },
    { any: [c("AnyIn", "x", [{ a: 1 }])] },
    { all: [c("GreaterThan", ["4"], 1)] },
    { any: [c("DurationLessThan", "5w", 0)] },
    { any: [c("LessThan", "2GiB", "1Gi")] },
    { any: [c("Equals", "good", "good"), c("Equals", "{{ a }}", "x")] },
    { all: [c("Equals", "a", "b"), c("AnyIn", "x", ["{{ b }}"])] },
    { any: [c("Equals", "app123", "app*")] },
    { all: [c("AnyIn", "x", '["x"]')] },
    { all: [c("DurationGreaterThan", "10000000000000h", "1h")] },
    { all: [c("LessThan", "0.00000000001", "0.00000000002")] },
  ])("keeps unsupported or malformed input unknown: %j", (conditions) => {
    expect(evaluate(conditions)).toBeUndefined();
  });
});
