import { describe, expect, it } from "vitest";
import { runEngine } from "@/lib/kyverno/engine";
import type { Obj } from "@/lib/kyverno/types";

const spec = { hostPID: true, containers: [{ name: "web", image: "nginx:1" }] };
const template = { metadata: { labels: { app: "demo" }, annotations: { team: "demo" } }, spec };
const deployment = { apiVersion: "apps/v1", kind: "Deployment", metadata: { name: "demo" }, spec: { template } };
const pod = { apiVersion: "v1", kind: "Pod", metadata: { name: "demo", ...template.metadata }, spec };
const cron = { apiVersion: "batch/v1", kind: "CronJob", metadata: { name: "demo" }, spec: { jobTemplate: { spec: { template } } } };
const pss = { podSecurity: { level: "baseline", version: "latest" } };
const pattern = { pattern: { spec: { hostPID: false } } };

function evaluate(resource: Obj, filters: Obj = {}, annotation?: string, validate = pss as Obj, extra: Obj[] = []) {
  const policy = { apiVersion: "kyverno.io/v1", kind: "ClusterPolicy",
    metadata: { name: "demo", ...(annotation === undefined ? {} : { annotations: { "pod-policies.kyverno.io/autogen-controllers": annotation } }) },
    spec: { validationFailureAction: "Enforce", rules: [
      { name: "demo", match: { any: [{ resources: { kinds: ["Pod"], ...filters } }] }, validate }, ...extra,
    ] } };
  const result = runEngine({ policy: JSON.stringify(policy), resources: JSON.stringify(resource), context: "" });
  if (!result.ok) throw Error(JSON.stringify(result.errors));
  return result.evaluation.resources[0]!.outcome;
}

describe("classic policy autogen eligibility (Kyverno 1.19.1)", () => {
  it.each([{ names: ["demo"] }, { selector: {} }, { annotations: { team: "demo" } }])(
    "does not autogenerate Pod rules with resource filters: %o", (filter) => {
      expect(evaluate(deployment, filter)).toBe("unmatched");
      expect(evaluate(pod, filter)).toBe("blocked");
    });
  it("disables autogen policy-wide but preserves original direct rules", () => {
    const extra = [{ name: "other", match: { all: [{ resources: { kinds: ["Pod"], names: ["unrelated"] } }] }, validate: pss }];
    expect(evaluate(deployment, {}, "Deployment", pss, extra)).toBe("unmatched");
    expect(evaluate(pod, {}, "Deployment", pss, extra)).toBe("blocked");
  });
  it("does not autogenerate qualified Pod-only or mixed-kind rules", () => {
    expect(evaluate(deployment, { kinds: ["v1/Pod"] })).toBe("unmatched");
    expect(evaluate(deployment, { kinds: ["Pod", "Job"] })).toBe("unmatched");
  });
  it("respects the exact whitelist and preserves the default", () => {
    expect(evaluate(deployment)).toBe("blocked");
    expect(evaluate(deployment, {}, "Deployment")).toBe("blocked");
    expect(evaluate(deployment, {}, "Job")).toBe("unmatched");
    expect(evaluate(deployment, {}, "Job, Deployment")).toBe("unmatched");
    expect(evaluate(deployment, {}, "all")).toBe("unknown");
    expect(evaluate(cron, {}, "CronJob,Deployment")).toBe("blocked");
    expect(evaluate(deployment, {}, "none")).toBe("unmatched");
    expect(evaluate(deployment, {}, "Deployment", pattern)).toBe("blocked");
    expect(evaluate(deployment, {}, "Job", pattern)).toBe("unmatched");
  });
});
