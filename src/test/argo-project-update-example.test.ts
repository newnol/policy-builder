import { describe, expect, it } from "vitest";
import { runEngine } from "../lib/kyverno/engine";
import policy from "../../docs/examples/argo-project-update/policy.yaml?raw";
import context from "../../docs/examples/argo-project-update/context.yaml?raw";
import changed from "../../docs/examples/argo-project-update/resources-changed.yaml?raw";
import unchanged from "../../docs/examples/argo-project-update/resources-unchanged.yaml?raw";

describe("pinned Argo project UPDATE walkthrough", () => {
  it.each([
    ["changed project", changed, context, "audited"],
    ["unchanged project", unchanged, context, "passed"],
    ["CREATE is out of scope", changed, "", "unmatched"],
  ] as const)("%s", (_label, resources, inputContext, outcome) => {
    const result = runEngine({ policy, resources, context: inputContext });
    if (!result.ok) throw Error(JSON.stringify(result.errors));
    expect(result.evaluation.operation).toBe(inputContext ? "UPDATE" : "CREATE");
    const row = result.evaluation.resources[0];
    expect(row?.outcome).toBe(outcome);
    if (outcome === "audited") {
      expect(row?.results[0]?.evidence).toMatchObject({
        kind: "cel",
        validationIndex: 0,
        expression: "object.spec.project == oldObject.spec.project",
      });
    }
  });
});
