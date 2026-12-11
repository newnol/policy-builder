import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { runEngine } from "@/lib/kyverno/engine";
import { prepareStaticRule, staticInputs, substituteStatic } from "@/lib/kyverno/static-context";
import type { Obj } from "@/lib/kyverno/types";

const pod = {
  apiVersion: "v1",
  kind: "Pod",
  metadata: { name: "web", namespace: "shop", labels: { "team.io/name": "red" } },
  spec: { serviceAccountName: "runtime", containers: [{ name: "front" }] },
};
const cm = {
  apiVersion: "v1",
  kind: "ConfigMap",
  metadata: { name: "teams", namespace: "shop" },
  data: { team: "red" },
};
const yes = { pattern: { metadata: { name: "web" } } };
const ref = { name: "cfg", configMap: { name: "teams", namespace: "{{ request.namespace }}" } };
const pre = (key: unknown, value: unknown) => ({ all: [{ key, operator: "Equals", value }] });
function evaluate(rule: Obj, context: Obj[] = [], resources: Obj[] = [pod]) {
  const policy = stringify({
    apiVersion: "kyverno.io/v1",
    kind: "ClusterPolicy",
    metadata: { name: "demo" },
    spec: {
      validationFailureAction: "Enforce",
      rules: [{ name: "require", match: { resources: { kinds: ["Pod"] } }, ...rule }],
    },
  });
  const out = runEngine({
    policy,
    resources: resources.map((x) => stringify(x)).join("---\n"),
    context: context.map((x) => stringify(x)).join("---\n"),
  });
  expect(out.ok).toBe(true);
  if (!out.ok) throw Error("expected valid inputs");
  return out.evaluation.resources[0]!;
}

describe("classic static context through YAML inputs", () => {
  it("applies exactly when the static any/all preconditions match", () => {
    const rule = { validate: { pattern: { metadata: { name: "other" } } } };
    expect(
      evaluate({ ...rule, preconditions: pre("{{ request.namespace }}", "elsewhere") }).outcome,
    ).toBe("unmatched");
    expect(
      evaluate({
        ...rule,
        preconditions: {
          any: pre("{{ request.operation }}", "CREATE").all,
          all: pre('{{ request.object.metadata.labels."team.io/name" }}', "red").all,
        },
      }).outcome,
    ).toBe("blocked");
  });
  it("handles typed context variables, ordered substitutions and a negative list index", () => {
    const rule = {
      context: [
        { name: "names", variable: { value: "{{ request.object.spec.containers }}" } },
        { name: "app", variable: { value: "{{ names }}", jmesPath: "[-1].name" } },
        { name: "message", variable: { value: "expected {{ app }}" } },
      ],
      validate: {
        pattern: { metadata: { name: "{{ app }}" } },
        message: "{{ message }}; {{ missing }}",
      },
    };
    expect(evaluate(rule).results[0]?.message.en).toContain("expected front; {{ missing }}");
  });
  it("accepts JMESPath token whitespace without changing quoted keys or joining digits", () => {
    const rule = (jmesPath: string) => ({
      context: [{ name: "want", variable: { jmesPath, default: "web" } }],
      validate: { pattern: { metadata: { name: "{{want}}" } } },
    });
    const spaced = rule("request . object . spec . containers [ 0 ] . name");
    expect(evaluate(spaced).outcome).toBe("blocked");
    expect(evaluate(spaced, [], [{ ...pod, metadata: { ...pod.metadata, name: "front" } }]).outcome).toBe("passed");
    const labeled = { ...pod, metadata: { ...pod.metadata, labels: { "demo label": "web" } } };
    expect(evaluate(rule('request . object.metadata.labels . "demo label"'), [], [labeled]).outcome).toBe("passed");
    for (const query of ["request.object.spec.containers[0 1].name", "request.object.metadata.na me", "request . [0]"])
      expect(evaluate(rule(query)).outcome).toBe("unknown");
  });
  it("supports a templated static JMESPath and an inline value identity query", () => {
    const rule = {
      context: [
        { name: "entry", variable: { jmesPath: 'request.object.metadata.labels."{{ request.object.metadata.annotations.key }}"' } },
        { name: "identity", variable: { value: "{{ entry }}", jmesPath: "@" } },
      ],
      validate: { pattern: { metadata: { labels: { "team.io/name": "{{ identity }}" } } } },
    };
    const input = { ...pod, metadata: { ...pod.metadata, annotations: { key: "team.io/name" } } };
    expect(evaluate(rule, [], [input]).outcome).toBe("passed");
    expect(evaluate(rule).outcome).toBe("unknown");
    const invalid = { ...pod, metadata: { ...pod.metadata, annotations: { key: 'x" || length(@)' } } };
    expect(evaluate(rule, [], [invalid]).outcome).toBe("unknown");
  });

  it("preserves typed values in a strategic merge patch", () => {
    const result = evaluate({
      context: [{ name: "count", variable: { value: 3 } }],
      mutate: {
        patchStrategicMerge: {
          spec: { testNumber: "{{ count }}" },
          metadata: { labels: { caller: "{{ request.name }}-{{ request.namespace }}" } },
        },
      },
    });
    expect(result.afterYaml).toContain("testNumber: 3");
    expect(result.afterYaml).toContain("caller: web-shop");
  });
  it("resolves a uniquely namespaced ConfigMap from either buffer but never guesses", () => {
    const r = { context: [ref], preconditions: pre("{{cfg.data.team}}", "red"), validate: yes };
    expect(evaluate(r, [], [pod, cm]).outcome).toBe("passed");
    expect(evaluate(r, [cm]).outcome).toBe("passed");
    expect(evaluate(r, [cm], [pod, cm]).outcome).toBe("unknown");
    expect(
      evaluate(r, [{ ...cm, metadata: { ...cm.metadata, namespace: "another" } }]).outcome,
    ).toBe("unknown");
    expect(evaluate(r).outcome).toBe("unknown");
  });
  it("uses explicit request.userInfo only and distinguishes the caller's service account from Pod identity", () => {
    const rule = {
      preconditions: {
        all: [
          ...pre("{{ serviceAccountName }}", "builder").all,
          ...pre("{{ request.userInfo.groups[0] }}", "ci").all,
        ],
      },
      validate: yes,
    };
    const ctx = {
      request: { userInfo: { username: "system:serviceaccount:tools:builder", groups: ["ci"] } },
    };
    expect(evaluate(rule, [ctx]).outcome).toBe("passed");
    expect(evaluate(rule).outcome).toBe("unknown");
    expect(evaluate(rule, [ctx, ctx]).outcome).toBe("unknown");
  });
  it("uses a default for a known missing property, not for an unavailable root or unsupported syntax", () => {
    const r = (jmesPath: string) => ({
      context: [{ name: "want", variable: { jmesPath, default: "web" } }],
      validate: { pattern: { metadata: { name: "{{want}}" } } },
    });
    expect(evaluate(r("request.object.metadata.labels.absent")).outcome).toBe("passed");
    for (const query of [
      "request.userInfo.username",
      "unknown.x",
      "length(request.object.spec.containers)",
    ])
      expect(evaluate(r(query)).outcome).toBe("unknown");
  });
  it.each(["apiCall", "imageRegistry", "globalReference"])(
    "never resolves an external %s",
    (source) => {
      expect(
        evaluate({ context: [{ name: "outside", [source]: {} }], validate: yes }).outcome,
      ).toBe("unknown");
      expect(
        evaluate({
          match: { resources: { kinds: ["Node"] } },
          context: [{ name: "outside", [source]: {} }],
          validate: yes,
        }).outcome,
      ).toBe("unmatched");
    },
  );
  it("keeps nested templating, dynamic keys, prototype paths and missing element unknown", () => {
    for (const s of [
      "{{ element.name }}",
      "{{ request.object.__proto__ }}",
      "{{ request.object.toString }}",
      "{{ request.{{key}} }}",
      "\\{{ request.name }}",
    ])
      expect(evaluate({ validate: { pattern: { metadata: { name: s } } } }).outcome).toBe(
        "unknown",
      );
    expect(
      evaluate({
        mutate: { patchStrategicMerge: { metadata: { labels: { "{{ request.name }}": "v" } } } },
      }).outcome,
    ).toBe("unknown");
  });
  it("never interpolates literal Secret data into result messages", () => {
    const secret = {
      apiVersion: "v1",
      kind: "Secret",
      metadata: { name: "s" },
      data: { private: "example-private" },
    };
    const r = evaluate(
      {
        match: { resources: { kinds: ["Secret"] } },
        validate: {
          pattern: { metadata: { name: "not-s" } },
          message: "NOT {{request.object.data.private}}",
        },
      },
      [],
      [secret],
    );
    expect(r.outcome).toBe("blocked");
    expect(JSON.stringify(r)).not.toContain("example-private");
  });
  it("accepts an explicitly bound element without pretending to evaluate foreach itself", () => {
    const result = prepareStaticRule({}, pod, "shop", staticInputs([], []), {
      element: { name: "front" },
    });
    expect("scope" in result && substituteStatic("{{ element.name }}", result.scope)).toBe("front");
  });
});

it("uses upstream caller name/namespace and variables in validation messages and patches", () => {
  const principal = (username: string) => ({ request: { userInfo: { username, groups: ["ci"] } } });
  const service = principal("system:serviceaccount:tools:builder");
  const human = principal("human");
  const rule = (name: string, namespace: string) => ({
    preconditions: { all: [
      ...pre("{{ serviceAccountName }}", name).all,
      ...pre("{{ serviceAccountNamespace }}", namespace).all,
      ...pre("{{ request.userInfo.groups[0] }}", "ci").all,
    ] },
    validate: { message: "Expected caller {{ request.userInfo.username }}", pattern: { metadata: { name: "builder" } } },
  });
  expect(evaluate(rule("builder", "tools"), [service]).results[0]?.message.en)
    .toContain("Expected caller system:serviceaccount:tools:builder");
  expect(evaluate(rule("", ""), [human]).results[0]?.message.en).toContain("Expected caller human");
  expect(evaluate(rule("", "")).outcome).toBe("unknown");
  const patch = {
    context: [{ name: "tag", variable: { value: "{{ request.object.metadata.name }}-{{ serviceAccountNamespace }}" } }],
    mutate: { patchStrategicMerge: { metadata: { labels: { caller: "{{ tag }}" } } } },
  };
  expect(evaluate(patch, [service]).afterYaml).toContain("caller: web-tools");
  expect(evaluate(patch, [human]).afterYaml).toContain("caller: web-");
  expect(evaluate(patch).outcome).toBe("unknown");
});
