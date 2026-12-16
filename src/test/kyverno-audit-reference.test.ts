import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { evaluateWithEngine } from "@/lib/engines";
import {
  AUDIT_REFERENCE_POLICY,
  AUDIT_REFERENCE_CASES,
  AUDIT_REFERENCE_NAMESPACE,
} from "./fixtures/kyverno-audit-reference";

describe("Kyverno Audit reference fixture", () => {
  it.each(AUDIT_REFERENCE_CASES)("predicts $simulated for $resource.metadata.name", ({ resource, simulated }) => {
    const namespace = { apiVersion: "v1", kind: "Namespace", metadata: { name: resource.metadata.namespace } };
    const result = evaluateWithEngine({
      policy: stringify(AUDIT_REFERENCE_POLICY),
      resources: [namespace, resource].map((doc) => stringify(doc)).join("---\n"),
      context: "",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = result.evaluation.resources.find((candidate) => candidate.name === resource.metadata.name);
    expect(row?.outcome).toBe(simulated);
    expect(row?.outcome).not.toBe("blocked");
  });

  it("does not rely on background reconciliation for admission evidence", () => {
    expect(AUDIT_REFERENCE_POLICY.spec.evaluation.background.enabled).toBe(false);
    expect(AUDIT_REFERENCE_POLICY.spec.matchConstraints.namespaceSelector.matchLabels["kubernetes.io/metadata.name"])
      .toBe(AUDIT_REFERENCE_NAMESPACE);
  });
});
