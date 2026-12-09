import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { runEngine } from "@/lib/kyverno/engine";
import type { Obj } from "@/lib/kyverno/types";

const pod = {
  apiVersion: "v1",
  kind: "Pod",
  metadata: { name: "demo", namespace: "shop", labels: { team: "red" } },
  spec: {
    containers: [
      { name: "web", image: "nginx:1.27", ports: [{ containerPort: 8080, hostPort: 8080 }] },
    ],
  },
};
const match = { any: [{ resources: { kinds: ["Pod"] } }] };
const classic = (rule: Obj) => ({
  apiVersion: "kyverno.io/v1",
  kind: "ClusterPolicy",
  metadata: { name: "demo" },
  spec: { rules: [{ name: "check", match, ...rule }] },
});
const snapshot = (policy: Obj[], context: Obj[] = []) => {
  const yaml = (entries: Obj[]) => entries.map((entry) => stringify(entry)).join("---\n");
  const output = runEngine({
    policy: yaml(policy),
    resources: yaml([pod]),
    context: yaml(context),
  });
  if (!output.ok) throw new Error(JSON.stringify(output.errors));
  return { row: output.evaluation.resources[0]!, complete: output.evaluation.complete };
};
const requirement = {
  failureAction: "Enforce",
  podSecurity: { level: "baseline", version: "latest" },
};
const precondition = (key: string, value: string) => ({
  all: [{ key, operator: "Equals", value }],
});

describe("integrated offline policy evidence", () => {
  it("still reports a failing pattern after resolving a reference from the workload", () => {
    const { row, complete } = snapshot([
      classic({
        validate: {
          failureAction: "Enforce",
          pattern: { metadata: { name: "{{ request.object.metadata.labels.team }}" } },
        },
      }),
    ]);
    expect(complete).toBe(true);
    expect(row.outcome).toBe("blocked");
    expect(row.results[0]?.status).toBe("fail");
  });

  it.each([
    ["{{ request.object.metadata.labels.team }}", "blue", "unmatched", true],
    ["{{ request.object.metadata.labels.missing }}", "blue", "unknown", false],
    ["{{ request.object.spec.containers[].name }}", "blue", "unknown", false],
    ["{{ request.object.metadata.labels.team }}", "red", "blocked", true],
  ])(
    "does not turn a false or unknown precondition into a Pod Security pass: %s",
    (key, value, outcome, complete) => {
      const s = snapshot([
        classic({ preconditions: precondition(key, value), validate: requirement }),
      ]);
      expect(s.row.outcome).toBe(outcome);
      expect(s.complete).toBe(complete);
    },
  );

  it("honors a named exception before evaluating the unused static context of a Pod Security rule", () => {
    const policy = classic({
      context: [{ name: "cfg", configMap: { name: "not-supplied", namespace: "shop" } }],
      validate: requirement,
    });
    const exception = {
      apiVersion: "kyverno.io/v2",
      kind: "PolicyException",
      metadata: { name: "example-waiver", namespace: "policy-exceptions" },
      spec: { exceptions: [{ policyName: "demo", ruleNames: ["check"] }], match },
    };
    expect(snapshot([policy]).row.outcome).toBe("unknown");
    const { row, complete } = snapshot([policy], [exception]);
    expect(row.outcome).toBe("unmatched");
    expect(complete).toBe(true);
    expect(row.results).toMatchObject([{ status: "skipped" }]);
  });

  it("does not turn an UPDATE-only native policy into a CREATE result", () => {
    const { row, complete } = snapshot([
      {
        apiVersion: "admissionregistration.k8s.io/v1",
        kind: "ValidatingAdmissionPolicy",
        metadata: { name: "demo-update" },
        spec: {
          matchConstraints: {
            resourceRules: [
              { apiGroups: [""], apiVersions: ["v1"], operations: ["UPDATE"], resources: ["pods"] },
            ],
          },
          validations: [{ expression: "false" }],
        },
      },
      {
        apiVersion: "admissionregistration.k8s.io/v1",
        kind: "ValidatingAdmissionPolicyBinding",
        metadata: { name: "demo-update-binding" },
        spec: { policyName: "demo-update", validationActions: ["Deny"] },
      },
    ]);
    expect(row.outcome).toBe("unmatched");
    expect(row.results).toEqual([]);
    expect(complete).toBe(true);
  });
});
