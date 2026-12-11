import { expect, it } from "vitest";
import { runEngine } from "@/lib/kyverno/engine";

const rule = { apiGroups: [""], apiVersions: ["v1"], operations: ["CREATE"], resources: ["pods"] };
const pod = { apiVersion: "v1", kind: "Pod", metadata: { name: "probe", namespace: "shop" }, spec: { containers: [{ name: "app", image: "nginx" }] } };
const evaluate = (constraints: object, resource: object = pod) => {
  const policy = {
    apiVersion: "policies.kyverno.io/v1",
    kind: "ValidatingPolicy",
    metadata: { name: "scope-check" },
    spec: { validationActions: ["Deny"], matchConstraints: { matchPolicy: "Exact", resourceRules: [rule], ...constraints }, validations: [{ expression: "false", message: "scope marker" }] },
  };
  const run = runEngine({ policy: JSON.stringify(policy), resources: JSON.stringify(resource), context: "" });
  if (!run.ok) throw new Error(JSON.stringify(run));
  return run.evaluation.resources[0]!;
};

it.each([
  ["exact version mismatch", { apiVersions: ["v9"] }],
  ["different scope", { scope: "Cluster" }],
  ["status subresource", { resources: ["pods/status"] }],
  ["wildcard pod subresource", { resources: ["pods/*"] }],
  ["all status subresources", { resources: ["*/status"] }],
])("does not block root Pod CREATE for %s", (_, delta) => {
  expect(evaluate({ resourceRules: [{ ...rule, ...delta }] }).outcome).toBe("unmatched");
});

it("blocks a matching namespaced root CREATE despite non-matching exclusions", () => {
  expect(evaluate({resourceRules: [{...rule, scope: "Namespaced"}], excludeResourceRules: [{...rule, resources: ["pods/status"]}, {...rule, scope: "Cluster"}, {...rule, apiVersions: ["v9"]}]}).outcome).toBe("blocked");
});

it("matches cluster scope with no namespace", () => {
  const namespace = {apiVersion: "v1", kind: "Namespace", metadata:{name: "shop"}};
  const nsRule = {...rule, resources: ["namespaces"]};
  expect(evaluate({resourceRules: [{...nsRule, scope: "Cluster"}]}, namespace).outcome).toBe("blocked");
  expect(evaluate({resourceRules: [{...nsRule, scope: "Namespaced"}]}, namespace).outcome).toBe("unmatched");
});

it("marks possible API conversion or missing custom scope discovery as unevaluated", () => {
  expect(evaluate({matchPolicy: "Equivalent", resourceRules: [{...rule, apiVersions: ["v9"]}]}).unevaluated).toBe(1);
  expect(evaluate({matchPolicy: "Equivalent", excludeResourceRules: [{...rule, apiVersions: ["v9"]}]}).unevaluated).toBe(1);
  expect(evaluate({resourceRules: [{ ...rule, apiGroups:["example.test"], resources:["widgets"], scope:"Cluster"}]}, {apiVersion:"example.test/v1",kind:"Widget",metadata:{name:"probe"}}).unevaluated).toBe(1);
});
