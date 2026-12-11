import { expect, it } from "vitest";
import { stringify } from "yaml";
import { runEngine } from "../lib/kyverno/engine";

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

it("keeps Kyverno 1.19.1 scalar-array subset and literal negation semantics", () => {
  const drop = (values: string[]) => ({ spec: { containers: [{ securityContext: { capabilities: { drop: values } } }] } });
  const actual = (values: string[]) => [{ ...pods[0]!, ...drop(values).spec.containers[0] }];
  expect(check({ pattern: drop(["ALL"]) }, actual([]))).toBe("pass");
  expect(check({ pattern: drop(["ALL", "NET_RAW"]) }, actual(["ALL"]))).toBe("pass");
  expect(check({ pattern: drop(["NET_RAW", "ALL"]) }, actual(["ALL"]))).toBe("fail");
  expect(check({ pattern: drop([]) }, actual(["ALL"]))).toBe("fail");
  expect(check({ pattern: drop(["ALL"]) }, actual(["ALL", "NET_RAW"]))).toBe("fail");
  const pull = (value: string) => ({ pattern: { spec: { containers: [{ imagePullPolicy: value }] } } });
  const always = [{ ...pods[0]!, imagePullPolicy: "Always" }];
  expect(check(pull("!=Always"), always)).toBe("pass");
  expect(check(pull("!Always"), always)).toBe("fail");
});

it.each([
  { spec: { containers: [[{ "(name)": "sidecar-*" }]] } },
  { metadata: { "<(name)": "sample" } },
  { metadata: { labels: { team: "1-5" } } },
  { metadata: { labels: { team: "<=1h" } } },
  { metadata: { labels: { team: ">=1Ei" } } },
])("reports uncertain classic pattern features rather than claiming a verdict", (pattern) => {
  expect(check({ pattern })).toBe("error");
  expect(check({ anyPattern: [pattern, { metadata: { name: "sample" } }] })).toBe("pass");
  expect(check({ anyPattern: [pattern, { metadata: { name: "wrong" } }] })).toBe("error");
});

it.each([
  [">=2", "3", "pass"],
  [">=2", "1", "fail"],
  [">=100m", "50m", "fail"],
  [">=100m", "150m", "pass"],
  ["<=128Mi", "64Mi", "pass"],
  ["<=128Mi", "1Gi", "fail"],
  [">=2", "1e3", "error"],
] as const)("compares verified numeric quantities (%s vs %s) or reports unsupported operands", (pattern, actual, expected) => {
  expect(check({ pattern: { spec: { containers: [{ image: pattern }] } } }, [{ ...pods[0]!, image: actual }])).toBe(expected);
});

it("globally skips an unmatched simple container selector before checking sibling fields", () => {
  const containers = [{ "<(name)": "api", image: "demo:1" }];
  expect(check({ pattern: { spec: { restartPolicy: "Always", containers } } })).toBe("skipped");
  expect(check({ pattern: { spec: { restartPolicy: "Always", containers } } },
    [...pods, { name: "api", image: "demo:1" }])).toBe("fail");
  expect(check({ pattern: { spec: { containers } } },
    [...pods, { name: "api", image: "demo:1" }])).toBe("pass");
  expect(check({ pattern: { spec: { containers } } },
    [...pods, { name: "api", image: "other:1" }])).toBe("fail");
});


it("honors only the first map pattern, with and without a conditional anchor", () => {
  const checkContainers = (containers: object[]) => check({ pattern: { spec: { containers } } });
  expect(checkContainers([{ "(name)": "sidecar-*", image: "demo:1" }, { image: "!*:1" }])).toBe("skipped");
  expect(checkContainers([{ image: "demo:1" }, { image: "!*:1" }])).toBe("pass");
  expect(checkContainers([{ image: "!*:1" }, { image: "demo:1" }])).toBe("fail");
});
