import { describe, expect, it } from "vitest";
import { runEngine } from "../lib/kyverno/engine";

const evaluate = (expression: string, vars: string[] = [], conditions: string[] = []) => {
  const policy = JSON.stringify({
    apiVersion: "policies.kyverno.io/v1",
    kind: "ValidatingPolicy",
    metadata: { name: "cel-parity" },
    spec: {
      validationActions: ["Deny"],
      matchConstraints: {
        resourceRules: [{ apiGroups: [""], apiVersions: ["v1"], resources: ["pods"], operations: ["CREATE"] }],
      },
      matchConditions: conditions.map((expression, i) => ({ name: "condition" + i, expression })),
      variables: vars.map((expression, i) => ({ name: "v" + i, expression })),
      validations: [{ expression, message: "validation failed" }],
    },
  });
  const resources = JSON.stringify({
    apiVersion: "v1", kind: "Pod", metadata: { name: "demo", namespace: "default" },
    spec: { containers: [{ name: "app", image: "example.invalid/demo" }] },
  });
  const result = runEngine({ policy, resources, context: "" });
  if (!result.ok) throw new Error(JSON.stringify(result));
  const pod = result.evaluation.resources[0];
  if (!pod) throw new Error("Expected the fixture Pod result");
  return pod.outcome;
};

// Regressions: Kyverno CLI 1.20.0 passes the unused variable and skips the error-then-false condition.
describe("Kyverno CEL parity", () => {
  const missing = 'object.metadata.labels.missing == "x"';

  it("does not evaluate unused or short-circuited variables", () => {
    expect(evaluate("true", [missing])).toBe("passed");
    expect(evaluate("true || variables.v0", [missing])).toBe("passed");
    expect(evaluate("variables.v0", [missing])).toBe("unknown");
  });

  it("resolves chained earlier variables but rejects forward references", () => {
    expect(evaluate("variables.v1", ["true", "variables.v0"])).toBe("passed");
    expect(evaluate("variables.v0", ["variables.v1", "true"])).toBe("unknown");
  });

  it("skips on false even if another match condition errors", () => {
    expect(evaluate("false", [], [missing, "false"])).toBe("unmatched");
    expect(evaluate("false", [], ["false", missing])).toBe("unmatched");
    expect(evaluate("false", [], [missing, "true"])).toBe("unknown");
    expect(evaluate("false", [], ["true"])).toBe("blocked");
  });
});
