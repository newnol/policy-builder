import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { runEngine } from "@/lib/kyverno/engine";

const policy = `
apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: remove-old-entry
spec:
  rules:
    - name: clean
      match:
        any:
          - resources:
              kinds: [ConfigMap]
      mutate:
        patchStrategicMerge:
          data:
            old: null
`;

function run(data: string) {
  const result = runEngine({
    policy,
    context: "",
    resources: `apiVersion: v1
kind: ConfigMap
metadata:
  name: example
  namespace: default
data:
  keep: preserved
${data}`,
  });
  if (!result.ok) throw new Error("Expected valid simulation input");
  return result.evaluation.resources[0]!;
}

describe("classic strategic merge map deletion", () => {
  it("removes the entry instead of storing null, matching Kyverno CLI 1.19.1", () => {
    const resource = run("  old: existed\n");
    expect(resource.mutated).toBe(true);
    expect(parse(resource.afterYaml!).data).toEqual({ keep: "preserved" });
  });

  it("does not report a mutation when the entry is already absent", () => {
    const resource = run("");
    expect(resource.mutated).toBe(false);
    expect(resource.results[0]?.status).toBe("pass");
  });
});
