import { describe, expect, it } from "vitest";
import { runEngine } from "@/lib/kyverno/engine";

const policy = `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: require-owner
spec:
  validationFailureAction: Enforce
  rules:
    - name: check-owner
      match:
        resources:
          kinds: [ConfigMap]
      validate:
        pattern:
          metadata:
            labels:
              owner: fixture
`;
const resources = `apiVersion: v1
kind: ConfigMap
metadata:
  name: example
  labels: {owner: fixture}
`;
function simulate(policyInput: string) {
  const out = runEngine({ policy: policyInput, resources, context: "" });
  if (!out.ok) throw new Error("The valid companion policy must still be evaluated");
  return out.evaluation;
}

describe("policy input coverage", () => {
  it.each(["42", "null", "~", '""', "[hello]"])(
    "reports an explicit non-object policy value without changing its valid companion's result: %s",
    (value) => {
      const result = simulate(`${policy}---\n${value}\n`);
      expect(result.complete).toBe(false);
      expect(result.resources[0]?.outcome).toBe("passed");
      expect(result.unevaluatedRules).toBe(0);
      expect(result.warnings).toEqual([
        {
          en: "Skipped policy YAML values that are not objects (count: 1).",
          vi: "Bỏ qua giá trị YAML trong policy vì không phải đối tượng (số lượng: 1).",
        },
      ]);
    },
  );

  it("aggregates non-object entries in a policy List and standalone scalar documents", () => {
    const result = simulate(`${policy}---\nkind: List\nitems: [null, 42]\n---\nfalse\n`);
    expect(result.complete).toBe(false);
    expect(result.warnings[0]?.en).toContain("(count: 3)");
    expect(result.resources[0]?.outcome).toBe("passed");
  });

  it("ignores empty separators and comment-only documents", () => {
    const result = simulate(`---\n# empty\n---\n${policy}--- # intentionally empty\n---\n...\n`);
    expect(result.complete).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(result.resources[0]?.outcome).toBe("passed");
  });
});
