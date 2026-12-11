import { describe, expect, it } from "vitest";
import { runEngine } from "../lib/kyverno/engine";
import { stringify } from "yaml";

const run = (expression: string, extensions: unknown[] = [], kind = "ValidatingPolicy", ns = "demo") => {
  const policy = stringify({
    apiVersion: "policies.kyverno.io/v1", kind,
    metadata: { name: "policy", ...(kind.startsWith("Namespaced") ? { namespace: "demo" } : {}) },
    spec: { validationActions: ["Deny"], matchConstraints: { resourceRules: [
      { apiGroups: [""], apiVersions: ["v1"], operations: ["CREATE"], resources: ["pods"] },
    ] }, validations: [{ expression, message: "failure" }] },
  });
  const resources = stringify({ apiVersion: "v1", kind: "Pod", metadata: { name: "pod", namespace: ns },
    spec: { containers: [{ name: "main", image: "example.invalid/image:stable" }] } });
  const result = runEngine({ policy, resources, context: extensions.map(x => stringify(x)).join("---\n") });
  if (!result.ok) throw Error(JSON.stringify(result.errors));
  return result.evaluation.resources[0]!;
};

const exception = (spec: object, name = "exception", kind = "ValidatingPolicy", version = "v1") => ({
  apiVersion: `policies.kyverno.io/${version}`, kind: "PolicyException", metadata: { name, namespace: "exceptions" },
  spec: { policyRefs: [{ kind, name: "policy" }], ...spec },
});

describe("workspace CEL PolicyException (Kyverno 1.20.0)", () => {
  it("uses explicit empty lists without a matching exception", () => {
    expect(run("'a' in exceptions.allowedValues || 'b' in exceptions.allowedImages").outcome).toBe("blocked");
    expect(run("false", [exception({}, "other", "NamespacedValidatingPolicy")]).outcome).toBe("blocked");
  });

  it("unions matching entries and leaves non-matches untouched", () => {
    const a = exception({ allowedValues: ["a"], matchConditions: [
      { name: "ns", expression: "request.namespace == 'demo'" },
    ] });
    const b = exception({ images: ["b"] }, "b");
    const expression = "'a' in exceptions.allowedValues && 'b' in exceptions.allowedImages";
    expect(run(expression, [a, b]).outcome).toBe("passed");
    expect(run(expression, [a, b], undefined, "other").outcome).toBe("blocked");
  });

  it("reports full exceptions as skipped or pass, and keeps namespaced policies in scope", () => {
    const skipped = run("false", [exception({ allowedValues: [] })]);
    expect(skipped.results[0]?.status).toBe("skipped");
    expect(run("false", [exception({ reportResult: "pass" })]).outcome).toBe("passed");
    const namespaced = exception({}, "exception", "NamespacedValidatingPolicy");
    expect(run("false", [namespaced], "NamespacedValidatingPolicy").results[0]?.status).toBe("skipped");
    expect(run("false", [namespaced], "NamespacedValidatingPolicy", "other").results).toEqual([]);
  });

  it("reports a full bypass as pass only when every matching exception asks for pass", () => {
    const a = exception({ reportResult: "pass" }, "a");
    const b = exception({ allowedValues: ["value"] }, "b");
    expect(run("false", [a, b]).results[0]?.status).toBe("skipped");
    expect(run("false", [b, a]).results[0]?.status).toBe("skipped");
    expect(run("false", [a, exception({ reportResult: "pass", allowedValues: ["value"] }, "b")]).outcome).toBe("passed");
    expect(run("false", [a, a]).outcome).toBe("unknown");
  });

  it("marks unsupported fields, versions and Namespace-dependent decisions unknown", () => {
    expect(run("false", [exception({}, "bad", undefined, "v2alpha1")]).outcome).toBe("unknown");
    expect(run("false", [exception({ expiresAt: "2000-01-01T00:00:00Z" })]).outcome).toBe("unknown");
    expect(run("false", [exception({ matchConditions: [
      { name: "check", expression: "has(namespaceObject.metadata.labels.team)" },
    ] })]).outcome).toBe("unknown");
  });
});
