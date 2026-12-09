import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ClusterMap from "@/components/scene/ClusterMap";
import { runEngine } from "@/lib/kyverno/engine";
import {
  compileWorkspace,
  createDefaultWorkspace,
  findSavedResourceLocation,
  type WorkspaceEntry,
} from "@/lib/workspace";

afterEach(cleanup);

const policy = `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: require-team
spec:
  validationFailureAction: Enforce
  rules:
  - name: require-marker
    match:
      resources:
        kinds: [Pod]
    validate:
      pattern:
        metadata:
          labels:
            team: good
`;
const pod = (team: string, ns = "shop") => `kind: Pod
apiVersion: v1
metadata:
  name: sample
  namespace: ${ns}
  labels:
    team: ${team}
`;
const allowed = pod("good");
const rejected = pod("different");
const duplicates = `${rejected}---\n${allowed}`;
const files = (resources: string) => createDefaultWorkspace({ policy, resources, context: "" });
function simulate(input: WorkspaceEntry[]) {
  const output = runEngine(compileWorkspace(input).input);
  if (!output.ok) throw new Error("Fixture must evaluate successfully");
  return output.evaluation;
}

describe("input instance identity", () => {
  it("keeps same-name input rows independent, with different verdicts and distinct ids", () => {
    const result = simulate(files(`${duplicates}---\n${pod("good", "other")}`));
    expect(result.resources.map((row) => row.outcome)).toEqual(["blocked", "passed", "passed"]);
    expect(new Set(result.resources.map((row) => row.id)).size).toBe(3);
    expect(result.resources.map((row) => row.inputOccurrence)).toEqual([
      { index: 1, total: 2 },
      { index: 2, total: 2 },
      undefined,
    ]);
    expect(result.resources[2]?.id).toBe("Pod/other/sample");
    expect(result.warnings[0]?.en).toContain("simulated separately");
  });

  it("locates both rows in the applied YAML, including separate files, then declines a changed draft", () => {
    const a = `# left\n${rejected}`;
    const b = `# right\napiVersion: v1\nkind: List\nitems:\n  - ignored\n  - ${allowed.trimEnd().split("\n").join("\n    ")}\n`;
    const saved = [
      files("")[0]!,
      { path: "disabled.yaml", role: "resources", enabled: false, content: allowed },
      { path: "left.yaml", role: "resources", enabled: true, content: a },
      { path: "right.yaml", role: "resources", enabled: true, content: b },
    ] satisfies WorkspaceEntry[];
    const result = simulate(saved);
    const [one, two] = result.resources;
    expect(findSavedResourceLocation(saved, saved, one!)).toEqual({ path: "left.yaml", line: 2 });
    expect(findSavedResourceLocation(saved, saved, two!)).toEqual({ path: "right.yaml", line: 6 });
    const draft = saved.map((row) =>
      row.path === "right.yaml" ? { ...row, content: `# unsaved edit\n${row.content}` } : row,
    );
    expect(findSavedResourceLocation(saved, draft, two!)).toBeNull();
  });

  it("clicking either colliding tile selects its own unique result rather than the last or first row", () => {
    const evaluation = simulate(files(duplicates));
    const onSelect = vi.fn();
    function Harness() {
      const [selected, select] = useState<string | null>(null);
      return (
        <ClusterMap
          resources={evaluation.resources}
          revision={0}
          selectedId={selected}
          onSelect={(id) => {
            onSelect(id);
            select(id);
          }}
          groupBy="namespace"
          focusRequest={0}
          fitRequest={0}
          onGroupSelect={vi.fn()}
          lang="en"
          labels={{
            clusterScoped: "Cluster",
            outcome: {
              blocked: "Blocked",
              passed: "Compliant",
              unknown: "Not evaluated",
              unmatched: "Out of scope",
              audited: "Reported",
              warned: "Warned",
            },
          }}
        />
      );
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /sample.*input 1\/2.*blocked/i }));
    expect(screen.getByRole("dialog", { name: /sample, input 1/i })).toHaveTextContent("Blocked");
    fireEvent.click(screen.getByRole("button", { name: /sample.*input 2\/2.*compliant/i }));
    expect(screen.getByRole("dialog", { name: /sample, input 2/i })).toHaveTextContent("Compliant");
    expect(onSelect.mock.calls).toEqual(evaluation.resources.map((r) => [r.id]));
    expect(onSelect.mock.calls[0]?.[0]).not.toBe(onSelect.mock.calls[1]?.[0]);
  });
});
