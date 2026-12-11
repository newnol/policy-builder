import { describe, expect, it } from "vitest";
import { evaluateWithEngine, selectEngine } from "@/lib/engines";

const pin = "pod-security.kubernetes.io/";
const namespace = (labels: Record<string, string>) => JSON.stringify({ apiVersion: "v1", kind: "Namespace", metadata: { name: "demo", labels } });
const pod = (spec: object = {}, ns = "demo") => JSON.stringify({ apiVersion: "v1", kind: "Pod", metadata: { name: "app", namespace: ns }, spec: { containers: [{ name: "app", image: "example/app:1" }], ...spec } });
const run = (policy: string, resources: string, context = "") => evaluateWithEngine({ policy, resources, context });
const row = (...args: Parameters<typeof run>) => {
  const result = run(...args);
  if (!result.ok) throw Error(JSON.stringify(result.errors));
  return result.evaluation.resources[0]!;
};

describe("native Kubernetes PSA in the studio registry", () => {
  // Directly adapted from upstream v0.30.0 test/fixtures_hostNamespaces.go
  // (the fixtures only change spec.hostNetwork, hostPID and hostIPC).
  it.each(["hostNetwork", "hostPID", "hostIPC"])("blocks Baseline host namespace field %s", (field) => {
    const labels = namespace({ [pin + "enforce"]: "baseline", [pin + "enforce-version"]: "v1.30", [pin + "audit"]: "baseline", [pin + "audit-version"]: "v1.30" });
    expect(selectEngine(labels).id).toBe("kubernetes-psa");
    expect(row(labels, pod({ [field]: true })).results.map((r) => [r.action, r.status])).toEqual([["Enforce", "fail"], ["Audit", "fail"], ["Warn", "skipped"]]);
    expect(row(labels, pod({ [field]: false })).outcome).toBe("passed");
  });

  it("distinguishes audit from warn and matches the target namespace", () => {
    const labels = namespace({ [pin + "audit"]: "baseline", [pin + "audit-version"]: "v1.30" });
    expect(row(labels, pod({ hostPID: true })).outcome).toBe("audited");
    expect(row(namespace({ [pin + "warn"]: "baseline", [pin + "warn-version"]: "v1.30" }), pod({ hostPID: true })).outcome).toBe("warned");
    expect(row(labels, pod({}, "other")).outcome).toBe("unknown");
  });

  it("requires explicit PSS versions; rejects mixed policy engines, resources and cluster configuration", () => {
    const labels = namespace({ [pin + "enforce"]: "restricted" });
    const unknown = row(labels, pod());
    expect(unknown.outcome).toBe("unknown");
    expect(unknown.results[0]!.message.en).toContain("v1.30");
    expect(run(labels + "\n---\napiVersion: kyverno.io/v1\nkind: ClusterPolicy", pod()).ok).toBe(false);
    expect(run(labels, "apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: app}").ok).toBe(false);
    expect(run(labels, pod(), "{}").ok).toBe(false);
  });

  it("does not pretend missing fields or deliberately unsupported host user namespace semantics are audited", () => {
    const labels = namespace({ [pin + "enforce"]: "baseline", [pin + "enforce-version"]: "v1.30" });
    expect(row(labels, pod({ hostUsers: false })).outcome).toBe("unknown");
    expect(row(namespace({ [pin + "enforce"]: "privileged" }), pod()).outcome).toBe("unmatched");
  });
});
