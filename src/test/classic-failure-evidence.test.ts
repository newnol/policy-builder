import { expect, it } from "vitest";
import { stringify } from "yaml";
import { runEngine } from "@/lib/kyverno/engine";
import type { Obj } from "@/lib/kyverno/types";

function run(validate: Obj) {
  const result = runEngine({
    policy: stringify({
      apiVersion: "kyverno.io/v1", kind: "ClusterPolicy", metadata: { name: "example" },
      spec: { validationFailureAction: "Enforce", rules: [
        { name: "check", match: { resources: { kinds: ["Pod"] } }, validate },
      ] },
    }),
    resources: stringify({
      apiVersion: "v1", kind: "Pod", metadata: { name: "demo", labels: { env: "dev", team: "dev" } },
      spec: { hostNetwork: true, containers: [{ name: "app", image: "example.com/demo:v1" }] },
    }),
    context: "",
  });
  if (!result.ok) throw Error(JSON.stringify(result.errors));
  return result.evaluation.resources[0]?.results[0];
}

it("preserves each failed anyPattern alternative but no failed evidence on pass", () => {
  const prod = { metadata: { labels: { env: "prod" } } };
  const team = { metadata: { labels: { team: "ops" } } };
  const result = run({ anyPattern: [prod, team] });
  expect(result?.status).toBe("fail");
  expect(result?.evidence).toMatchObject({ kind: "anyPattern", failures: [
    { index: 0, path: expect.stringContaining("env") },
    { index: 1, path: expect.stringContaining("team") },
  ] });
  expect(run({ pattern: prod })?.evidence?.kind).toBe("pattern");
  expect(run({ anyPattern: [prod, { metadata: { labels: { team: "dev" } } }] })?.evidence).toBeUndefined();
});

it("reports only messages from true deny conditions after resolving input", () => {
  const result = run({ deny: { conditions: { any: [
    { key: "{{ request.object.metadata.labels.env }}", operator: "Equals", value: "dev", message: "Dev" },
    { key: "dev", operator: "Equals", value: "prod", message: "Prod" },
  ] } } });
  expect(result?.status).toBe("fail");
  expect(result?.evidence).toEqual({ kind: "deny", messages: ["Dev"] });
});

it("reports post-exemption PSS controls and fields without input values", () => {
  expect(run({ podSecurity: { level: "baseline", version: "latest" } })?.evidence).toMatchObject({
    kind: "podSecurity", findings: [expect.objectContaining({ field: expect.stringContaining("hostNetwork") })],
  });
});
