import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoverageNote } from "@/components/studio/CoverageNote";
import { makeT, scoreScopeLabel } from "@/lib/i18n";
import { runEngine } from "@/lib/kyverno/engine";
import { MATRIX } from "./fixtures/kyverno-matrix";

const policy = `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata: {name: require-release-label}
spec:
  validationFailureAction: Audit
  rules:
    - name: require-team
      match: {any: [{resources: {kinds: [Pod]}}]}
      validate: {pattern: {metadata: {labels: {team: "?*"}}}}
`;
const pod = `apiVersion: v1
kind: Pod
metadata: {name: synthetic-green, namespace: sandbox, labels: {team: example}}
spec: {containers: [{name: app, image: "nginx:1.25"}]}
`;
const scalar = '---\n"synthetic-skipped-release-check"\n';
const unsupported = MATRIX.find((f) => f.name === "validate-cel-preconditions-is-not-simulated")!;
function evaluate(policyYaml: string, resources: string) {
  const out = runEngine({ policy: policyYaml, resources, context: "" });
  if (!out.ok) throw new Error("Coverage fixture did not run");
  return out.evaluation;
}
const note = () => within(screen.getByRole("complementary", { name: "Coverage is incomplete." }));

afterEach(cleanup);

describe("score coverage note", () => {
  it("does not add a coverage note to a complete score", () => {
    const evaluation = evaluate(policy, pod);
    render(<CoverageNote evaluation={evaluation} t={makeT("en")} onViewNotes={vi.fn()} />);
    expect(evaluation.skippedResourceInputs).toBe(0);
    expect(screen.queryByTestId("incomplete-note")).not.toBeInTheDocument();
  });

  it("explains a skipped scalar input without blaming rule checks or changing the subset score", () => {
    const evaluation = evaluate(policy, pod + scalar);
    const onViewNotes = vi.fn();
    render(<CoverageNote evaluation={evaluation} t={makeT("en")} onViewNotes={onViewNotes} />);
    expect(evaluation.complete).toBe(false);
    expect(evaluation.skippedResourceInputs).toBe(1);
    expect(evaluation.unevaluatedRules).toBe(0);
    expect(evaluation.score).toEqual(evaluate(policy, pod).score);
    expect(
      note().getByText("Skipped 1 resource input; it is excluded from the score."),
    ).toBeVisible();
    expect(note().queryByText(/rule check/)).not.toBeInTheDocument();
    fireEvent.click(note().getByRole("button", { name: "View notes" }));
    expect(onViewNotes).toHaveBeenCalledOnce();
    expect(evaluation.warnings[0]?.en).toContain("not YAML objects");
  });

  it("keeps the genuinely out-of-scope score label when no rules match", () => {
    const outOfScope = evaluate(policy.replace("[Pod]", "[Service]"), pod);
    expect(outOfScope.complete).toBe(true);
    expect(scoreScopeLabel(makeT("en"), outOfScope.score)).toBe(
      "No resource is in the policy's scope.",
    );
    expect(scoreScopeLabel(makeT("vi"), outOfScope.score)).toBe(
      "Không tài nguyên nào nằm trong phạm vi policy.",
    );
  });

  it("only shows the rule-check cause when an unsupported rule runs with valid input", () => {
    const evaluation = evaluate(unsupported.policy, unsupported.resources);
    render(<CoverageNote evaluation={evaluation} t={makeT("en")} onViewNotes={vi.fn()} />);
    expect(evaluation.skippedResourceInputs).toBe(0);
    expect(evaluation.unevaluatedRules).toBe(1);
    expect(evaluation.resources[0]?.outcome).toBe("unknown");
    expect(evaluation.score.inScope).toBe(1);
    expect(evaluation.score.value).toBeNull();
    expect(scoreScopeLabel(makeT("en"), evaluation.score)).toBe("No resource has a scored result.");
    expect(scoreScopeLabel(makeT("vi"), evaluation.score)).toBe(
      "Chưa có tài nguyên đủ kết quả để tính điểm.",
    );
    expect(note().getByText("1 rule check could not be simulated.")).toBeVisible();
    expect(note().queryByText(/Skipped/)).not.toBeInTheDocument();
    expect(note().queryByRole("button", { name: "View notes" })).not.toBeInTheDocument();
  });

  it("distinguishes both causes in Vietnamese, including an object with no name", () => {
    const badObject = "---\napiVersion: v1\nkind: Pod\n";
    const evaluation = evaluate(unsupported.policy, unsupported.resources + scalar + badObject);
    render(<CoverageNote evaluation={evaluation} t={makeT("vi")} onViewNotes={vi.fn()} />);
    expect(evaluation.skippedResourceInputs).toBe(2);
    expect(screen.getByText("Bỏ qua 2 đầu vào tài nguyên, không tính vào điểm.")).toBeVisible();
    expect(screen.getByText("Chưa mô phỏng 1 lượt kiểm tra rule.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Xem lưu ý" })).toBeVisible();
  });
});
