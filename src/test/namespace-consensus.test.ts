import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { runEngine } from "@/lib/kyverno/engine";
import { rememberNamespace, type NamespaceSnapshots } from "@/lib/kyverno/namespace-context";
import type { Obj } from "@/lib/kyverno/types";

const ns = (stage: string, side: string, name = "demo") => ({
  apiVersion: "v1",
  kind: "Namespace",
  metadata: { name, labels: { stage, side, tier: "apps" } },
});
const config = (name: string, namespace = "demo") => ({
  apiVersion: "v1",
  kind: "ConfigMap",
  metadata: { name, namespace },
});
const demo = config("demo-config");
const orderedNs = [ns("preview", "one"), ns("stable", "two")];
const namespaceSelector = (field: string, value: string) => ({ matchLabels: { [field]: value } });
const plain = { resources: { kinds: ["ConfigMap"] } };
const matches = (selector: Obj, kind = "ConfigMap") => ({
  resources: { kinds: [kind], namespaceSelector: selector },
});
const classic = (scope: Obj, exclude?: Obj) => ({
  apiVersion: "kyverno.io/v1",
  kind: "ClusterPolicy",
  metadata: { name: "owner" },
  spec: {
    validationFailureAction: "Enforce",
    rules: [
      {
        name: "require-owner",
        match: scope,
        ...(exclude ? { exclude } : {}),
        validate: { pattern: { metadata: { labels: { owner: "fixture" } } } },
      },
    ],
  },
});
const rules = {
  resourceRules: [
    { apiGroups: [""], apiVersions: ["v1"], operations: ["CREATE"], resources: ["configmaps"] },
  ],
};
const validating = (selector: Obj) => ({
  apiVersion: "policies.kyverno.io/v1",
  kind: "ValidatingPolicy",
  metadata: { name: "owner" },
  spec: {
    matchConstraints: { ...rules, namespaceSelector: selector },
    validationActions: ["Deny"],
    validations: [{ expression: "false" }],
  },
});
const native = (policyMatch: Obj, bindingMatch: Obj) => [
  {
    apiVersion: "admissionregistration.k8s.io/v1",
    kind: "ValidatingAdmissionPolicy",
    metadata: { name: "owner" },
    spec: {
      matchConstraints: { ...rules, ...policyMatch },
      validations: [{ expression: "false" }],
    },
  },
  {
    apiVersion: "admissionregistration.k8s.io/v1",
    kind: "ValidatingAdmissionPolicyBinding",
    metadata: { name: "bind-owner" },
    spec: { policyName: "owner", validationActions: ["Deny"], matchResources: bindingMatch },
  },
];
const exception = (match: Obj, exclude?: Obj) => ({
  apiVersion: "kyverno.io/v2",
  kind: "PolicyException",
  metadata: { name: "waiver", namespace: "ops" },
  spec: {
    exceptions: [{ policyName: "owner", ruleNames: ["require-owner"] }],
    match,
    ...(exclude ? { exclude } : {}),
  },
});
const yaml = (docs: Obj[]) => docs.map((doc) => stringify(doc)).join("---\n");
function run(policies: Obj[], resources: Obj[], context: Obj[] = []) {
  const out = runEngine({
    policy: yaml(policies),
    resources: yaml(resources),
    context: yaml(context),
  });
  if (!out.ok) throw new Error("Fixture is expected to be valid");
  return out.evaluation;
}

describe("Namespace selector consensus from pasted snapshots", () => {
  const varies = namespaceSelector("stage", "preview");
  const common = namespaceSelector("tier", "apps");
  const never = namespaceSelector("stage", "never");
  it.each([
    ["classic match", [classic(matches(varies))]],
    ["classic exclude", [classic(plain, matches(varies))]],
    ["Kyverno CEL", [validating(varies)]],
    ["native policy", native({ namespaceSelector: varies }, {})],
    ["native binding", native({}, { namespaceSelector: varies })],
    ["exception match", [classic(plain), exception(matches(varies))]],
    ["exception exclude", [classic(plain), exception(plain, matches(varies))]],
  ])(
    "is Unknown in either document order when %s depends on conflicting labels",
    (_scenario, policies) => {
      for (const variants of [orderedNs, [...orderedNs].reverse()]) {
        const result = run(policies, [demo, ...variants]);
        expect(result.resources[0]?.outcome).toBe("unknown");
        expect(result.resources[0]?.results[0]?.status).toBe("error");
        expect(result.resources[0]?.results[0]?.message.en).toContain(
          "conflicting Namespace labels",
        );
        expect(result.complete).toBe(false);
      }
    },
  );

  it.each([
    ["consistent match", classic(matches(common)), "blocked"],
    ["consistent non-match", classic(matches(never)), "unmatched"],
    ["consistent exclude", classic(plain, matches(common)), "unmatched"],
    ["irrelevant namespace", classic(matches(varies, "Pod")), "unmatched"],
    ["any has an independent known match", classic({ any: [matches(varies), plain] }), "blocked"],
    [
      "all has an independent non-match",
      classic({ all: [matches(varies), matches(never)] }),
      "unmatched",
    ],
  ])("keeps known results for %s", (_desc, p, expected) => {
    for (const variants of [orderedNs, [...orderedNs].reverse()]) {
      const result = run([p], [demo, ...variants]);
      expect(result.resources[0]?.outcome).toBe(expected);
      expect(result.complete).toBe(true);
    }
  });

  it("keeps namespace name shorthand/empty selectors usable but does not guess absent Namespace labels", () => {
    expect(
      run([classic(matches(namespaceSelector("kubernetes.io/metadata.name", "demo")))], [demo])
        .resources[0]?.outcome,
    ).toBe("blocked");
    expect(run([classic(matches({}))], [demo]).resources[0]?.outcome).toBe("blocked");
    expect(run([classic(plain, matches(varies))], [demo]).resources[0]?.outcome).toBe("unknown");
    expect(run([validating(varies)], [demo]).resources[0]?.outcome).toBe("unknown");
  });

  it("does not let a namespaced disagreement taint a different known observation; checks policy/binding scope intersection", () => {
    const policies = native(
      { namespaceSelector: varies },
      {
        objectSelector: { matchLabels: { unrelated: "yes" } },
      },
    );
    expect(run(policies, [demo, ...orderedNs]).resources[0]?.outcome).toBe("unmatched");
    expect(
      run(
        [classic(matches(varies))],
        [config("other-config", "other"), ...orderedNs],
        [ns("preview", "three", "other")],
      ).resources[0]?.outcome,
    ).toBe("blocked");
  });

  it("treats Namespace resources as their own separate observations", () => {
    const output = run([classic(matches(varies, "Namespace"))], orderedNs);
    expect(output.resources.map((r) => r.outcome)).toEqual(["blocked", "unmatched"]);
  });
  it("matches on whole selector truth, including expression operators", () => {
    const always = {
      matchExpressions: [{ key: "stage", operator: "In", values: ["preview", "stable"] }],
    };
    const maybe = { matchExpressions: [{ key: "stage", operator: "NotIn", values: ["stable"] }] };
    expect(run([classic(matches(always))], [demo, ...orderedNs]).resources[0]?.outcome).toBe(
      "blocked",
    );
    expect(run([classic(matches(maybe))], [demo, ...orderedNs]).resources[0]?.outcome).toBe(
      "unknown",
    );
  });

  it("does not grant exemptions on malformed or unavailable selectors", () => {
    const invalid = { matchLabels: ["not", "a", "mapping"] };
    const excluded = run([classic(plain, matches(invalid))], [demo, ...orderedNs]);
    expect(excluded.resources[0]?.outcome).toBe("unknown");
    expect(excluded.resources[0]?.results[0]?.message.en).toContain(
      "namespaceSelector.matchLabels",
    );
    const wrongKind = run([classic(plain, matches(varies, "Pod"))], [demo]);
    expect(wrongKind.resources[0]?.outcome).toBe("blocked");
    const builtInMismatch = {
      matchLabels: { "kubernetes.io/metadata.name": "other", stage: "preview" },
    };
    expect(run([classic(matches(builtInMismatch))], [demo]).resources[0]?.outcome).toBe(
      "unmatched",
    );
  });

  it.each([
    ["native policy scope", native({ namespaceSelector: varies }, {})],
    ["native binding scope", native({}, { namespaceSelector: varies })],
    ["Kyverno CEL policy scope", [validating(varies)]],
    ["otherwise-unused namespaceObject", [validating(common)]],
  ])("lets a literal false CEL match condition decide %s without guessing labels", (name, policies) => {
    const policy = policies[0]!;
    const next = {
      ...policy,
      spec: {
        ...policy.spec,
        matchConditions: [{ name: "not-in-this-example", expression: "(false)" }],
        ...(name === "otherwise-unused namespaceObject" && {
          validations: [{ expression: "namespaceObject == null" }],
        }),
      },
    };
    for (const variants of [orderedNs, [...orderedNs].reverse(), []]) {
      const result = run([next, ...policies.slice(1)], [demo, ...variants]);
      expect(result.resources[0]?.outcome).toBe("unmatched");
      expect(result.resources[0]?.results).toEqual([]);
      expect(result.complete).toBe(true);
    }
  });

  it("does not treat a quoted false string as definitive exclusion", () => {
    const policy = validating(varies);
    const spec = {
      ...policy.spec,
      matchConditions: [{ name: "not-a-boolean", expression: '"false"' }],
    };
    expect(run([{ ...policy, spec }], [demo, ...orderedNs]).resources[0]?.outcome).toBe("unknown");
  });

  it("has no synthetic namespaceObject when source snapshots disagree", () => {
    const policy = validating(common);
    const val = (expression: string) => ({
      ...policy,
      spec: { ...policy.spec, validations: [{ expression }] },
    });
    expect(run([val("namespaceObject == null")], [demo, ...orderedNs]).resources[0]?.outcome).toBe(
      "unknown",
    );
    expect(
      run([val('"namespaceObject" == "namespaceObject"')], [demo, ...orderedNs]).resources[0]
        ?.outcome,
    ).toBe("passed");
    expect(
      run(
        [val("namespaceObject.metadata.labels.stage == 'preview'")],
        [demo, orderedNs[0]!, orderedNs[0]!],
      ).resources[0]?.outcome,
    ).toBe("passed");
  });
  it("deduplicates identical label maps regardless of field order, even for collation ties", () => {
    const snapshots: NamespaceSnapshots = new Map();
    rememberNamespace(snapshots, "demo", { é: "precomposed", "e\u0301": "decomposed" });
    rememberNamespace(snapshots, "demo", { "e\u0301": "decomposed", é: "precomposed" });
    expect(snapshots.get("demo")?.size).toBe(1);
  });
});
