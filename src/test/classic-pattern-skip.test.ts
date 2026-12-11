import { expect, it } from "vitest";
import { stringify } from "yaml";
import { runEngine } from "../lib/kyverno/engine";

const skipped = { metadata: { labels: { "(team)": "api", dept: "required" } } };
const pods = [{ name: "worker", image: "demo:1" }];
const check = (validation: object, containers = pods) => {
  const result = runEngine({
    policy: stringify({ apiVersion: "kyverno.io/v1", kind: "ClusterPolicy", metadata: { name: "review" },
      spec: { validationFailureAction: "Enforce", rules: [{ name: "check", match: { any: [{ resources: { kinds: ["Pod"] } }] }, validate: validation }] } }),
    resources: stringify({ apiVersion: "v1", kind: "Pod", metadata: { name: "sample", labels: { team: "worker" } }, spec: { containers } }),
    context: "",
  });
  return result.ok ? result.evaluation.resources[0]?.results[0]?.status : undefined;
};

it("reports nested conditional anchors and anyPattern alternatives without counting skips as validation", () => {
  expect(check({ pattern: skipped })).toBe("skipped");
  expect(check({ anyPattern: [skipped, skipped] })).toBe("skipped");
  expect(check({ anyPattern: [skipped, { metadata: { name: "bad" } }] })).toBe("fail");
  expect(check({ anyPattern: [skipped, { metadata: { name: "sample" } }] })).toBe("pass");
});

it("skips nonmatching list entries and only passes when an entry validates", () => {
  const policy = { pattern: { spec: { containers: [{ "(name)": "api", image: "demo:1" }] } } };
  expect(check(policy)).toBe("skipped");
  expect(check(policy, [...pods, { name: "api", image: "demo:1" }])).toBe("pass");
  expect(check(policy, [...pods, { name: "api", image: "other:1" }])).toBe("fail");
});
