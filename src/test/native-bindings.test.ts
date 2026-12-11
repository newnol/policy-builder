import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { runEngine } from "@/lib/kyverno/engine";
import type { Obj } from "@/lib/kyverno/types";

const native = "admissionregistration.k8s.io/v1";
const doc = (apiVersion: string, kind: string, name: string, spec?: Obj): Obj => ({
  apiVersion,
  kind,
  metadata: { name },
  ...(spec && { spec }),
});
const yaml = (docs: Obj[]) => docs.map((d) => stringify(d)).join("---\n");
const pod = {
  ...doc("v1", "Pod", "web"),
  metadata: { name: "web", namespace: "shop", labels: { team: "shop" } },
};
const target = {
  apiGroups: [""],
  apiVersions: ["v1"],
  resources: ["pods"],
  operations: ["CREATE"],
};
const vap = (extra: Obj = {}) =>
  doc(native, "ValidatingAdmissionPolicy", "budget", {
    matchConstraints: { resourceRules: [target] },
    validations: [{ expression: "false" }],
    ...extra,
  });
const bind = (extra: Obj = {}, name = "shop") =>
  doc(native, "ValidatingAdmissionPolicyBinding", name, {
    policyName: "budget",
    validationActions: ["Deny"],
    ...extra,
  });
const cluster = doc("kyverno.io/v1", "ClusterPolicy", "label", {
  validationFailureAction: "Enforce",
  rules: [
    {
      name: "required",
      match: { resources: { kinds: ["Pod"] } },
      validate: { pattern: { metadata: { labels: { owner: "?*" } } } },
    },
  ],
});
const match = { any: [{ resources: { kinds: ["Pod"], namespaces: ["shop"] } }] };
const exc = (extra: Obj = {}) =>
  doc("kyverno.io/v2", "PolicyException", "waiver", {
    exceptions: [{ policyName: "label", ruleNames: ["required"] }],
    match,
    ...extra,
  });
function simulate(policies: Obj[], context: Obj[] = [], resources: Obj[] = [pod]) {
  const parsed = runEngine({
    policy: yaml(policies),
    context: yaml(context),
    resources: yaml(resources),
  });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return { evaluation: parsed.evaluation, row: parsed.evaluation.resources[0]! };
}
describe("static admission attachments", () => {
  it("does not apply a VAP without its binding", () => {
    expect(simulate([vap(), bind({ policyName: "elsewhere" })]).row.outcome).toBe("unmatched");
  });
  it.each([
    ["Deny", "blocked"],
    ["Audit", "audited"],
    ["Warn", "warned"],
  ])("uses the binding's %s action", (a, outcome) => {
    const { row, evaluation } = simulate([vap(), bind({ validationActions: [a] })]);
    expect(row.outcome).toBe(outcome);
    expect(evaluation.complete).toBe(true);
  });
  it("collects the first failed CEL index and falls back to the authored message", () => {
    const { row } = simulate([vap({ validations: [
      { expression: "true" },
      { expression: "false", message: "Authored", messageExpression: "'fallback'.substring(100)" },
      { expression: "false", message: "Later" },
    ] }), bind()]);
    expect(row.outcome).toBe("blocked");
    expect(row.results[0]?.message.en).toBe("Authored");
    expect(row.results[0]?.evidence).toEqual({ kind: "cel", validationIndex: 1, expression: "false" });
    expect(simulate([vap({ validations: [{ expression: "42" }] }), bind()]).row.outcome).toBe("unknown");
  });
  it("keeps the identity and independent scope of multiple bindings", () => {
    const { row } = simulate([
      vap(),
      bind({ validationActions: ["Warn"] }, "warn"),
      bind({ matchResources: { objectSelector: { matchLabels: { team: "other" } } } }, "other"),
    ]);
    expect(row.outcome).toBe("warned");
    expect(row.results).toHaveLength(1);
    expect(row.results[0]?.rule).toContain("warn");
  });
  it("does not match requests to subresources or wrong versions under Exact", () => {
    for (const changed of [{ resources: ["pods/status"] }, { apiVersions: ["v2"] }]) {
      expect(
        simulate([
          vap(),
          bind({
            matchResources: { matchPolicy: "Exact", resourceRules: [{ ...target, ...changed }] },
          }),
        ]).row.outcome,
      ).toBe("unmatched");
    }
  });
  it.each([
    "!has(request.resource) || false",
    "!request[?'resource'].hasValue()",
    "request.?userInfo.hasValue()",
    "size(request) > 0",
  ])("does not guess unavailable native request fields: %s", (expression) => {
    const { row, evaluation } = simulate([vap({ validations: [{ expression }] }), bind()]);
    expect(row.outcome).toBe("unknown");
    expect(evaluation.complete).toBe(false);
    expect(row.results[0]?.message.en).toContain("native CEL admission context");
  });
  it("models the defined CREATE fields and treats string literals as data", () => {
    const expression = "request.operation == 'CREATE' && request.kind.kind == 'Pod' && 'request' == 'request'";
    const { row, evaluation } = simulate([vap({ validations: [{ expression }] }), bind()]);
    expect(row.outcome).toBe("passed");
    expect(evaluation.complete).toBe(true);
  });
  it("does not guess namespace labels or accept malformed selectors/actions", () => {
    for (const extra of [
      { matchResources: { namespaceSelector: { matchLabels: { team: "shop" } } } },
      {
        matchResources: {
          objectSelector: { matchExpressions: [{ key: "team", operator: "Unexpected" }] },
        },
      },
      { validationActions: ["Deny", "Warn"] },
    ]) {
      expect(simulate([vap(), bind(extra)]).row.outcome).toBe("unknown");
    }
  });
  it.each([
    ["params == null", "passed"],
    ["params != null", "blocked"],
  ])("binds null params when paramRef is omitted: %s", (expression, outcome) => {
    const policy = vap({
      paramKind: { apiVersion: "v1", kind: "ConfigMap" },
      validations: [{ expression }],
    });
    expect(simulate([policy, bind()]).row.outcome).toBe(outcome);
  });
  it("reports a missing parameter; resolves by GVK/name/namespace using either buffer", () => {
    const policy = vap({
      paramKind: { apiVersion: "v1", kind: "ConfigMap" },
      validations: [{ expression: "params.data.allowed == 'yes'" }],
    });
    const binding = bind({ paramRef: { name: "config", parameterNotFoundAction: "Deny" } });
    const param = {
      ...doc("v1", "ConfigMap", "config"),
      metadata: { name: "config", namespace: "shop" },
      data: { allowed: "yes" },
    };
    expect(simulate([policy, binding]).row.outcome).toBe("unknown");
    expect(
      simulate([policy, binding], [{ ...param, metadata: { name: "config", namespace: "other" } }])
        .row.outcome,
    ).toBe("unknown");
    expect(simulate([policy, binding], [param]).row.outcome).toBe("passed");
    expect(simulate([policy, binding], [], [pod, param]).row.outcome).toBe("passed");
  });
  it("evaluates all matching selector params and refuses ambiguous duplicate objects", () => {
    const policy = vap({
      paramKind: { apiVersion: "v1", kind: "ConfigMap" },
      validations: [{ expression: "params.data.allowed == 'yes'" }],
    });
    const binding = bind({
      paramRef: {
        selector: { matchLabels: { group: "quota" } },
        namespace: "cfg",
        parameterNotFoundAction: "Deny",
      },
    });
    const p = (name: string, v: string) => ({
      ...doc("v1", "ConfigMap", name),
      metadata: { name, namespace: "cfg", labels: { group: "quota" } },
      data: { allowed: v },
    });
    expect(simulate([policy, binding], [p("one", "yes"), p("two", "no")]).row.outcome).toBe(
      "blocked",
    );
    expect(simulate([policy, binding], [p("one", "yes"), p("one", "no")]).row.outcome).toBe(
      "unknown",
    );
  });
  it.each(["policy", "context"])(
    "shows a named exception from %s; skipped is not a passing rule",
    (source) => {
      const { row, evaluation } =
        source === "policy" ? simulate([cluster, exc()]) : simulate([cluster], [exc()]);
      expect(row.outcome).toBe("unmatched");
      expect(evaluation.complete).toBe(true);
      expect(row.results[0]?.status).toBe("skipped");
      expect(row.results[0]?.message.en).toContain("waiver");
    },
  );
  it("does not grant exclusions on an unrelated rule, excluded resource, or unknown caller", () => {
    expect(
      simulate([cluster, exc({ exceptions: [{ policyName: "label", ruleNames: ["other"] }] })]).row
        .outcome,
    ).toBe("blocked");
    expect(simulate([cluster, exc({ exclude: match })]).row.outcome).toBe("blocked");
    expect(
      simulate([
        cluster,
        exc({ match: { any: [{ resources: { kinds: ["Pod"] }, roles: ["reviewer"] }] } }),
      ]).row.outcome,
    ).toBe("unknown");
    expect(simulate([cluster, exc({ conditions: { all: [] } })]).row.outcome).toBe("unknown");
  });
  it("rejects duplicate attachment identities rather than combining incompatible revisions", () => {
    expect(
      runEngine({
        policy: yaml([vap(), bind()]),
        resources: yaml([pod]),
        context: yaml([bind({ validationActions: ["Warn"] })]),
      }).ok,
    ).toBe(false);
  });
  it("does not accidentally grant an exemption from a malformed nested filter", () => {
    expect(
      simulate([
        cluster,
        exc({ match: { any: [{ any: [{ resources: { kinds: ["Service"] } }] }] } }),
      ]).row.outcome,
    ).toBe("unknown");
  });
  it("checks namespaces in qualified classic policy references; the exception namespace is not its target namespace", () => {
    const policy = { ...cluster, kind: "Policy", metadata: { name: "label", namespace: "shop" } };
    const qualified = {
      ...exc({ exceptions: [{ policyName: "shop/label", ruleNames: ["*"] }] }),
      metadata: { name: "waiver", namespace: "ops" },
    };
    expect(simulate([policy], [exc()]).row.outcome).toBe("blocked");
    expect(simulate([policy], [qualified]).row.results[0]?.message.en).toContain("ops/waiver");
  });
  it("invalidates non-boolean admission conditions instead of silently skipping", () => {
    expect(
      simulate([vap({ matchConditions: [{ name: "condition", expression: "'text'" }] }), bind()])
        .row.outcome,
    ).toBe("unknown");
  });
  it.each([
    ["error before false", "object.metadata.annotations['missing'] == 'never'", "false"],
    ["false before error", "false", "object.metadata.annotations['missing'] == 'never'"],
  ])("skips validation when a native condition is false: %s", (_order, first, second) => {
    const matchConditions = [first, second].map((expression, i) => ({ name: "condition-" + i, expression }));
    const { row, evaluation } = simulate([vap({ matchConditions }), bind()]);
    expect(row.outcome).toBe("unmatched");
    expect(row.results).toEqual([]);
    expect(evaluation.complete).toBe(true);
  });

  it("reports an error when no native condition is definitively false", () => {
    const matchConditions = [
      { name: "matched", expression: "true" },
      { name: "error", expression: "object.metadata.annotations['missing'] == 'never'" },
    ];
    const { row, evaluation } = simulate([vap({ matchConditions }), bind()]);
    expect(row.outcome).toBe("unknown");
    expect(row.results[0]?.status).toBe("error");
    expect(row.results[0]?.message.en).toContain("matchConditions");
    expect(evaluation.complete).toBe(false);
  });
});
