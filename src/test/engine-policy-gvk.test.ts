import { describe, expect, it } from "vitest";
import { evaluateWithEngine } from "@/lib/engines";
import { listPolicies } from "@/lib/kyverno/engine";

const policy = (apiVersion: string, kind: string, name: string) => `apiVersion: ${apiVersion}
kind: ${kind}
metadata:
  name: ${name}
  namespace: demo
spec:
  validationActions: [Deny]
  matchConstraints:
    resourceRules:
      - apiGroups: [""]
        apiVersions: ["v1"]
        operations: ["CREATE"]
        resources: ["pods"]
  validations:
    - expression: "false"
`;

const resources = "apiVersion: v1\nkind: Pod\nmetadata: {name: web, namespace: demo}\n";

describe.each(["ValidatingPolicy", "NamespacedValidatingPolicy"])("%s exact CEL API", (kind) => {
  const known = policy("policies.kyverno.io/v1", kind, "known");
  it("evaluates the supported v1 kind", () => {
    const out = evaluateWithEngine({ policy: known, resources, context: "" });
    expect(out.ok && out.evaluation.resources[0]?.outcome).toBe("blocked");
  });
  it.each(["other.example/v1", "policies.kyverno.io/v999"])("does not evaluate %s as Kyverno", (api) => {
    const other = policy(api, kind, "foreign");
    expect(listPolicies(other)).toEqual([]);
    expect(evaluateWithEngine({ policy: other, resources, context: "" }).ok).toBe(false);
    const out = evaluateWithEngine({ policy: known + "---\n" + other, resources, context: "" });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.evaluation.complete).toBe(false);
    expect(out.evaluation.resources[0]?.results.map((result) => result.policy)).toEqual(["known"]);
    expect(out.evaluation.warnings.some((w) => w.en.includes("foreign"))).toBe(true);
  });
});
