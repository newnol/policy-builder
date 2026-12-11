import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Studio } from "@/components/studio/Studio";
import type { RevealLineRequest } from "@/components/studio/YamlEditor";
import { findSavedEvidenceRuleSource } from "@/lib/native-rule-source";
import { TEMPLATES } from "@/lib/kyverno/samples";

vi.mock("@/components/studio/YamlEditor", () => ({
  default: ({ value, onChange, revealLine }: {
    value: string;
    onChange: (value: string) => void;
    revealLine?: RevealLineRequest | null;
  }) => (
    <textarea
      aria-label="YAML editor"
      data-source-line={revealLine?.line}
      data-focus-request={revealLine?.focus}
      onChange={(event) => onChange(event.target.value)}
      value={value}
    />
  ),
}));
afterEach(cleanup);

const cel = TEMPLATES.find(({ id }) => id === "pss-capabilities")!.yaml;
const evidence = { policy: "pss-capabilities", rule: "pss-capabilities", status: "fail", type: "validate" } as const;
const file = (content: string, path = "policy.yaml") => ({ content, path, role: "policy", enabled: true } as const);

it("locates the exact expression but neither a stale, duplicate, nor multi-expression source", () => {
  const saved = [file(cel)];
  expect(findSavedEvidenceRuleSource(saved, saved, new Set(), evidence))
    .toEqual({ path: "policy.yaml", line: cel.split("\n").findIndex((line) => line.includes("variables.allContainers.all")) + 1 });
  expect(findSavedEvidenceRuleSource(saved, [file(cel + "# edited\n")], new Set(), evidence)).toBeNull();
  expect(findSavedEvidenceRuleSource(saved, [], new Set(), evidence)).toBeNull();
  const duplicate = [...saved, file(cel, "duplicate.yaml")];
  expect(findSavedEvidenceRuleSource(duplicate, duplicate, new Set(), evidence)).toBeNull();
  const multi = [file(cel.trimEnd() + "\n    - expression: 'true'\n")];
  expect(findSavedEvidenceRuleSource(multi, multi, new Set(), evidence)).toBeNull();
  expect(findSavedEvidenceRuleSource(saved, saved, new Set(), { ...evidence, status: "error" })).toBeNull();
});

it("targets a native VAP expression only with a unique unchanged binding", () => {
  const policy = `apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicy
metadata: {name: native}
spec:
  validations:
    - expression: 'true'
`;
  const binding = `apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata: {name: bound}
spec: {policyName: native, validationActions: [Deny]}
`;
  const applied = [file(policy), file(binding, "binding.yaml")];
  const native = { ...evidence, policy: "native", rule: "bound" };
  expect(findSavedEvidenceRuleSource(applied, applied, new Set(), native))
    .toEqual({ path: "policy.yaml", line: 6 });
  expect(findSavedEvidenceRuleSource(applied, [file(policy), file(binding + "# edit", "binding.yaml")], new Set(), native)).toBeNull();
  const multi = [file(policy + "    - expression: 'false'\n"), applied[1]!];
  expect(findSavedEvidenceRuleSource(multi, multi, new Set(), native)).toBeNull();
  const indexed = { ...native, evidence: { kind: "cel", validationIndex: 1, expression: "false" } } as const;
  expect(findSavedEvidenceRuleSource(multi, multi, new Set(), indexed))
    .toEqual({ path: "policy.yaml", line: 7 });
  expect(findSavedEvidenceRuleSource(multi, applied, new Set(), indexed)).toBeNull();
});

it("opens default net-debug evidence at the exact validation, asks the editor to focus, and refuses a changed draft", async () => {
  // Preload the real lazy modules before the result interaction; assertions still exercise the real map.
  await import("@/components/scene/ClusterMap");
  await import("@/components/studio/YamlEditor");
  await act(async () => render(<Studio lang="en" onLang={() => {}} />));
  const nav = within(screen.getByRole("navigation", { name: "Studio view" }));
  const results = nav.getByRole("button", { name: /^Results/ });
  const editorTab = nav.getByRole("button", { name: /^Edit YAML/ });
  const editor = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "YAML editor" });
  const explanation = () => within(screen.getByRole("region", { name: "Explain result" }));
  const openPod = async () => {
    fireEvent.click(results);
    fireEvent.click(await screen.findByRole("button", { name: /^Pod net-debug/ }, { timeout: 4000 }));
  };
  await openPod();
  fireEvent.click(explanation().getByRole("button", { name: "View YAML" }));
  expect(editorTab).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("dialog", { name: "net-debug" })).not.toBeInTheDocument();
  const code = editor();
  const line = Number(code.getAttribute("data-source-line"));
  expect(code.value.split("\n")[line - 1]).toMatch(/^\s*expression: "variables\.allContainers\.all/);
  expect(code).toHaveAttribute("data-focus-request", "true");
  fireEvent.change(code, { target: { value: code.value + "\n# keep unsaved draft" } });
  await openPod();
  fireEvent.click(explanation().getByRole("button", { name: "View YAML" }));
  expect(explanation().getByText("Exact YAML line unavailable for this run.")).toBeInTheDocument();
  expect(results).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(editorTab);
  fireEvent.click(screen.getByRole("button", { name: /^Policy$/ }));
  expect(editor().value).toContain("# keep unsaved draft");
}, 15_000);
