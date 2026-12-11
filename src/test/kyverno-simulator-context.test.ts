import { expect, it } from "vitest";
import { runEngine } from "@/lib/kyverno/engine";

const pod = {apiVersion: "v1", kind: "Pod", metadata: {name:"probe", namespace:"demo"}, spec:{containers:[{name:"app",image:"nginx"}]}};
const matches = (kinds: string[]) => ({any:[{resources:{kinds}}]});
const classic = (rule: object) => ({
  apiVersion:"kyverno.io/v1", kind:"ClusterPolicy", metadata:{name:"probe"},
  spec:{validationFailureAction:"Enforce", rules:[{name:"probe", match: matches(["Pod"]), ...rule}]},
});
const cel = (expression: string) => ({
  apiVersion:"policies.kyverno.io/v1",kind:"ValidatingPolicy",metadata:{name:"probe"},
  spec:{validationActions:["Deny"],matchConstraints:{resourceRules:[{apiGroups:[""],apiVersions:["v1"],resources:["pods"],operations:["CREATE"]}]},validations:[{expression}]},
});
const run = (policy: object, resource: object = pod, context = "") => {
  const result = runEngine({policy: JSON.stringify(policy), resources: JSON.stringify(resource), context});
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.evaluation.resources[0]!;
};

it.each(["Pod/exec", "v2/Pod", "apps/v1/Pod", "v1/Pod/status"])("root Pod is out of scope for classic %s", (kind) => {
  const validate = { pattern: { metadata: { name: "other" } } };
  expect(run(classic({match:matches([kind]),validate})).outcome).toBe("unmatched");
  expect(run(classic({exclude:matches([kind]),validate})).outcome).toBe("blocked");
});

it("matches an explicit classic version and group", () => {
  const deploy = {...pod, apiVersion:"apps/v1",kind:"Deployment"};
  const validate = { pattern: { metadata: { name: "other" } } };
  expect(run(classic({match:matches(["apps/v1/Deployment"]),validate}),deploy).outcome).toBe("blocked");
});

it.each(["has(request.userInfo)", "request['userInfo'].username == 'platform-admin'"])("does not invent caller identity for %s", (expression) => {
  for (const policy of [cel(expression),classic({validate:{cel:{expressions:[{expression}]}}})]) {
    expect(run(policy).outcome).toBe("unknown");
    expect(run(policy,pod,JSON.stringify({request:{userInfo:{username:"platform-admin"}}})).outcome).toBe("passed");
  }
});

it("accepts Namespace metadata only from an explicit snapshot", () => {
  const policy = cel("has(namespaceObject.metadata.labels.tier) && namespaceObject.metadata.labels.tier == 'prod'");
  expect(run(policy).outcome).toBe("unknown");
  expect(run(policy,pod,JSON.stringify({apiVersion:"v1",kind:"Namespace",metadata:{name:"demo",labels:{tier:"prod"}}})).outcome).toBe("passed");
});

it("reports controller mutation autogen without patching the source as a Pod", () => {
  const deploy = {...pod,apiVersion:"apps/v1",kind:"Deployment",spec:{template:{spec:pod.spec}}};
  const policy=classic({mutate:{patchStrategicMerge:{spec:{securityContext:{"+(runAsNonRoot)":true}}}}});
  expect(run(policy,deploy).outcome).toBe("unknown");
  expect(run(policy).mutated).toBe(true);
});
