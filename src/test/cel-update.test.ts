import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { runEngine } from "../lib/kyverno/engine";

const manifest = (labels: Record<string, string>, namespace = "demo", name = "app") => ({
  apiVersion: "v1", kind: "ConfigMap", metadata: { name, namespace, labels }, data: { example: "hello" },
});
const prior = manifest({ tier: "protected" });
const current = manifest({ tier: "standard" });
const settings = { admission: { operation: "UPDATE", oldObject: prior } };
const policy = (kind = "ValidatingPolicy", spec: object = {}, operations = ["UPDATE"]) => ({
  apiVersion: "policies.kyverno.io/v1", kind,
  metadata: { name: "tier-policy", ...(kind.startsWith("Namespaced") ? { namespace: "demo" } : {}) },
  spec: {
    validationActions: ["Deny"],
    matchConstraints: {
      resourceRules: [{ apiGroups: [""], apiVersions: ["v1"], operations, resources: ["configmaps"] }],
    },
    matchConditions: [{ name: "update", expression: 'request.operation == "UPDATE"' }],
    variables: [{ name: "beforeTier", expression: "oldObject.metadata.labels.tier" }],
    validations: [{ expression: "variables.beforeTier == object.metadata.labels.tier", message: "tier must not change" }],
    ...spec,
  },
});
const evaluate = (p: object, resourceYaml = stringify(current), contextYaml = stringify(settings)) =>
  runEngine({ policy: stringify(p), resources: resourceYaml, context: contextYaml });

function result(p: object, resourceYaml?: string, ctx?: string) {
  const output = evaluate(p, resourceYaml, ctx);
  if (!output.ok) throw new Error(JSON.stringify(output.errors));
  return output.evaluation.resources[0]!;
}

describe("Kyverno CEL root UPDATE", () => {
  it.each(["ValidatingPolicy", "NamespacedValidatingPolicy"])("uses explicit old and new objects for %s", kind => {
    expect(result(policy(kind)).outcome).toBe("blocked");
    expect(result(policy(kind), stringify(prior)).outcome).toBe("passed");
  });

  it("does not turn an out-of-scope operation or namespace into a verdict", () => {
    expect(result(policy(undefined, {}, ["CREATE"])).outcome).toBe("unmatched");
    expect(result(policy(), undefined, "").outcome).toBe("unmatched");
    const elsewhere = manifest({ tier: "protected" }, "other");
    expect(result(policy("NamespacedValidatingPolicy"), stringify(elsewhere),
      stringify({ admission: { operation: "UPDATE", oldObject: elsewhere } })).outcome).toBe("unmatched");
  });

  it("keeps default CREATE context without an admission block", () => {
    const check = policy(undefined, {
      matchConditions: [], variables: [],
      validations: [{ expression: 'request.operation == "CREATE" && oldObject == null' }],
    }, ["CREATE"]);
    expect(result(check, undefined, "").outcome).toBe("passed");
  });

  it("matches an object selector against either old or new labels", () => {
    const p = policy();
    const objectSelector = (tier: string) => ({ matchLabels: { tier } });
    const withSelector = (tier: string) =>
      ({ ...p, spec: { ...p.spec, matchConstraints: { ...p.spec.matchConstraints, objectSelector: objectSelector(tier) } } });
    expect(result(withSelector("protected")).outcome).toBe("blocked");
    expect(result(withSelector("standard")).outcome).toBe("blocked");
    expect(result(withSelector("other")).outcome).toBe("unmatched");
  });

  it("checks exceptions against the same oldObject and request operation", () => {
    const exception = { apiVersion: "policies.kyverno.io/v1", kind: "PolicyException", metadata: { name: "only-update" },
      spec: {
        policyRefs: [{ kind: "ValidatingPolicy", name: "tier-policy" }],
        matchConditions: [{ name: "old", expression: 'request.operation == "UPDATE" && oldObject.metadata.labels.tier == "protected"' }],
      } };
    expect(result(policy(), undefined, stringify(settings) + "---\n" + stringify(exception)).results[0]?.status).toBe("skipped");
  });

  it.each([
    ["missing old manifest", stringify({ admission: { operation: "UPDATE" } }), stringify(current)],
    ["wrong operation", stringify({ admission: { operation: "DELETE", oldObject: prior } }), stringify(current)],
    ["subresource", stringify({ admission: { ...settings.admission, subresource: "status" } }), stringify(current)],
    ["duplicate admission", stringify(settings) + "---\n" + stringify(settings), stringify(current)],
    ["wrong before name", stringify({ admission: { operation: "UPDATE", oldObject: manifest({}, "demo", "other") } }), stringify(current)],
    ["wrong before namespace", stringify({ admission: { operation: "UPDATE", oldObject: manifest({}, "other") } }), stringify(current)],
    ["wrong before GVK", stringify({ admission: { operation: "UPDATE", oldObject: { ...prior, kind: "Secret" } } }), stringify(current)],
    ["multiple after manifests", stringify(settings), stringify(current) + "---\n" + stringify(current)],
  ])("reports a Context error instead of assuming CREATE: %s", (_, contextYaml, resourcesYaml) => {
    const output = evaluate(policy(), resourcesYaml, contextYaml);
    expect(output.ok).toBe(false);
    if (!output.ok) expect(output.errors.some(error => error.source === "context")).toBe(true);
  });

  it("requires served CRD discovery before evaluating an UPDATE on a custom resource", () => {
    const custom = { ...prior, apiVersion: "demo.invalid/v1", kind: "Widget" };
    const admission = stringify({ admission: { operation: "UPDATE", oldObject: custom } });
    const targeted = policy(undefined, { matchConstraints: {
      resourceRules: [{ apiGroups: ["demo.invalid"], apiVersions: ["v1"], operations: ["UPDATE"], resources: ["widgets"] }],
    } });
    expect(evaluate(targeted, stringify(custom), admission).ok).toBe(false);
    const crd = { apiVersion: "apiextensions.k8s.io/v1", kind: "CustomResourceDefinition", metadata: { name: "widgets.demo.invalid" },
      spec: { group: "demo.invalid", names: { kind: "Widget", plural: "widgets" }, scope: "Namespaced",
        versions: [{ name: "v1", served: true }] } };
    expect(result(targeted, stringify(custom), admission + "---\n" + stringify(crd)).outcome).toBe("passed");
  });

  it("rejects recreated objects with different UIDs but accepts a new resourceVersion", () => {
    const before = { ...prior, metadata: { ...prior.metadata, uid: "old-uid", resourceVersion: "100" } };
    const after = { ...prior, metadata: { ...prior.metadata, uid: "new-uid", resourceVersion: "101" } };
    const contextYaml = stringify({ admission: { operation: "UPDATE", oldObject: before } });
    expect(evaluate(policy(), stringify(after), contextYaml).ok).toBe(false);
    expect(result(policy(), stringify({ ...after, metadata: { ...after.metadata, uid: "old-uid" } }), contextYaml).outcome).toBe("passed");
  });

  it("does not expose oldObject as a request member", () => {
    const p = policy(undefined, { validations: [{ expression: "request.oldObject == oldObject" }] });
    expect(result(p).outcome).toBe("unknown");
  });

  it("does not apply classic CREATE rules or their mutations to an UPDATE", () => {
    const classic = { apiVersion: "kyverno.io/v1", kind: "ClusterPolicy", metadata: { name: "classic" },
      spec: { rules: [{ name: "must-have-tag", match: { any: [{ resources: { kinds: ["ConfigMap"] } }] },
        validate: { pattern: { metadata: { labels: { tag: "present" } } } } }] } };
    expect(result(classic).outcome).toBe("unknown");
  });
});
