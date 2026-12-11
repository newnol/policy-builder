import { expect, it } from "vitest";
import { stringify } from "yaml";
import { runEngine } from "../../lib/kyverno/engine";

export const pods = [{ name: "worker", image: "demo:1" }];
export const check = (validation: object, containers = pods, podSpec: object = {}) => {
  const result = runEngine({
    policy: stringify({ apiVersion: "kyverno.io/v1", kind: "ClusterPolicy", metadata: { name: "review" },
      spec: { validationFailureAction: "Enforce", rules: [{ name: "check", match: { any: [{ resources: { kinds: ["Pod"] } }] }, validate: validation }] } }),
    resources: stringify({ apiVersion: "v1", kind: "Pod", metadata: { name: "sample", labels: { team: "worker" } }, spec: { ...podSpec, containers } }),
    context: "",
  });
  return result.ok ? result.evaluation.resources[0]?.results[0]?.status : undefined;
};
