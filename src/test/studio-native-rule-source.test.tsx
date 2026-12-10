import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Studio } from "@/components/studio/Studio";
import { findSavedNativeRuleSource } from "@/lib/native-rule-source";
import type { RevealLineRequest } from "@/components/studio/YamlEditor";

vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({
  default: ({
    value,
    onChange,
    revealLine,
  }: {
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

const nativePolicy = `apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicy
metadata: {name: native-source}
spec:
  matchConstraints:
    resourceRules:
      - {apiGroups: [""], apiVersions: ["v1"], resources: ["pods"], operations: ["CREATE"]}
  validations:
    - expression: "false"
      message: "Synthetic audit finding."`;
const binding = `apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata: {name: native-source-binding}
spec: {policyName: native-source, validationActions: [Audit]}`;
const existingPolicy = (name: string, rule = "unrelated-services", kind = "Service") => `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata: {name: ${name}}
spec:
  rules:
    - name: ${rule}
      match: {resources: {kinds: [${kind}]}}
      validate: {pattern: {metadata: {name: "*"}}}`;

const nativeResult = "native-source / native-source-binding";
const setup = async (
  existing = existingPolicy("other-policy"),
  content = nativePolicy + "\n---\n" + binding,
  expected = nativeResult,
) => {
  await act(async () => render(<Studio lang="en" onLang={() => {}} />));
  const editor = within(screen.getByRole("region", { name: "Edit YAML" }));
  const views = within(screen.getByRole("navigation", { name: "Studio view" }));
  const yaml = () => editor.findByRole<HTMLTextAreaElement>("textbox", { name: "YAML editor" });
  const edit = async (value: string) =>
    fireEvent.change(await yaml(), { target: { value } });
  const open = (name: RegExp) => fireEvent.click(editor.getByRole("tab", { name }));
  const showEditor = () => fireEvent.click(views.getByRole("button", { name: /^Edit YAML/ }));
  const results = () => views.getByRole("button", { name: /^Results/ });
  await edit(existing);
  fireEvent.click(editor.getByTestId("toggle-file-rail"));
  fireEvent.click(editor.getByRole("button", { name: "New file" }));
  await edit(content);
  fireEvent.click(editor.getByRole("button", { name: "Save & run" }));
  expect(screen.getAllByRole("button", { name: expected })[0]).toBeInTheDocument();
  return { yaml, edit, open, showEditor, results, editor };
};

it("opens the saved native validation instead of the unrelated active policy file", async () => {
  const { yaml, open, showEditor, results, editor } = await setup();
  showEditor();
  open(/^policy\.yaml/);
  expect(await yaml()).toHaveValue(existingPolicy("other-policy"));
  fireEvent.click(results());
  fireEvent.click(screen.getByRole("button", { name: "native-source / native-source-binding" }));
  expect(editor.getByRole("tab", { name: /^policy-2\.yaml/, selected: true })).toBeInTheDocument();
  expect(await yaml()).toHaveAttribute("data-source-line", "8");
  expect(await yaml()).toHaveAttribute("data-focus-request", "true");
  expect(screen.queryByTestId("stale-note")).not.toBeInTheDocument();
});

it.each(["changed", "ambiguous"] as const)(
  "keeps Results open with guidance when the saved native source is %s",
  async (problem) => {
    const { edit, showEditor, results, open } = await setup(
      problem === "ambiguous"
        ? existingPolicy("native-source", "native-source-binding", "Pod")
        : undefined,
    );
    if (problem === "changed") {
      showEditor();
      open(/^policy-2\.yaml/);
      await edit("# newer draft\n" + nativePolicy + "\n---\n" + binding);
      fireEvent.click(results());
    }
    const matching = screen.getAllByRole("button", { name: nativeResult });
    expect(matching).toHaveLength(problem === "ambiguous" ? 2 : 1);
    const rule = matching[0]!;
    rule.focus();
    fireEvent.click(rule);
    expect(results()).toHaveAttribute("aria-pressed", "true");
    expect(rule).toHaveFocus();
    const details = within(screen.getByRole("region", { name: "Results" }));
    expect(details.getByText(/Save & run.*source/i)).toBeVisible();
  },
);

it("keeps the classic rule link when its name is not any matching native binding", async () => {
  const { editor } = await setup(existingPolicy("native-source", "unrelated-services", "Pod"));
  fireEvent.click(screen.getByRole("button", { name: "native-source / unrelated-services" }));
  expect(editor.getByRole("tab", { name: /^policy\.yaml/, selected: true })).toBeInTheDocument();
});

it.each([
  ["a classic policy with a different rule", existingPolicy("native-source", "different-rule", "Pod")],
  ["an ignored ConfigMap", "apiVersion: v1\nkind: ConfigMap\nmetadata: {name: native-source}"],
])("opens the native source despite %s sharing the policy name", async (_description, old) => {
  const { yaml, editor } = await setup(old);
  fireEvent.click(screen.getByRole("button", { name: nativeResult }));
  expect(editor.getByRole("tab", { name: /^policy-2\.yaml/, selected: true })).toBeInTheDocument();
  expect(await yaml()).toHaveAttribute("data-source-line", "8");
});

it("keeps the classic editor fallback when the rule is inside a Kubernetes List", async () => {
  const classic = existingPolicy("classic-in-list", "listed-rule", "Pod");
  const list = "apiVersion: v1\nkind: List\nitems:\n  - " + String(classic).split("\n").join("\n    ");
  const label = "classic-in-list / listed-rule";
  const { results } = await setup(undefined, list, label);
  fireEvent.click(screen.getByRole("button", { name: label }));
  expect(results()).toHaveAttribute("aria-pressed", "false");
  expect(screen.queryByText(/Could not locate this rule/)).not.toBeInTheDocument();
});

it.each([
  ["missing metadata", ""],
  ["missing name", "metadata: {}"],
  ["empty name", 'metadata: {name: ""}'],
  ["non-string name", "metadata: {name: 42}"],
])("does not jump to a native source when classic %s uses the same fallback rule identity", async (_case, metadata) => {
  const classic = String(existingPolicy("placeholder", "exact-pair", "Pod"))
    .replace("metadata: {name: placeholder}", metadata);
  const native = [nativePolicy, binding].join("\n---\n")
    .replaceAll("native-source-binding", "exact-pair").replaceAll("native-source", "policy");
  const label = "policy / exact-pair";
  const { results } = await setup(classic, native, label);
  const matching = screen.getAllByRole("button", { name: label });
  expect(matching).toHaveLength(2);
  for (const rule of matching) {
    rule.focus();
    fireEvent.click(rule);
    expect(results()).toHaveAttribute("aria-pressed", "true");
    expect(rule).toHaveFocus();
    expect(screen.getByText(/Save & run.*source/i)).toBeVisible();
  }
});

it("uses the raw disabled-policy key, not the fallback displayed rule name", () => {
  const classic = String(existingPolicy("placeholder", "exact-pair", "Pod"))
    .replace("metadata: {name: placeholder}", "metadata: {}");
  const native = [nativePolicy, binding].join("\n---\n")
    .replaceAll("native-source-binding", "exact-pair").replaceAll("native-source", "policy");
  const saved = [
    { path: "classic.yaml", role: "policy", content: classic, enabled: true },
    { path: "native.yaml", role: "policy", content: native, enabled: true },
  ] as const;
  const result = { policy: "policy", rule: "exact-pair" };
  expect(findSavedNativeRuleSource(saved, saved, new Set(["ClusterPolicy/"]), result))
    .toEqual({ status: "exact", location: { path: "native.yaml", line: 8 } });
  expect(findSavedNativeRuleSource(saved, saved, new Set(["ClusterPolicy/policy"]), result))
    .toEqual({ status: "unavailable", location: null });
});

it("disables the top-level Policy List but never a List child or a Context binding", () => {
  const classic = String(existingPolicy("placeholder", "exact-pair", "Pod"))
    .replace("metadata: {name: placeholder}", "metadata: {}");
  const list = 'apiVersion: v1\nkind: List\nmetadata: {name: wrapper}\nitems:\n  - ' +
    String(classic).split("\n").join("\n    ");
  const saved = [
    { path: "list.yaml", role: "policy", content: list, enabled: true },
    { path: "native.yaml", role: "policy", content: String(nativePolicy).replaceAll("native-source", "policy"), enabled: true },
    { path: "binding.yaml", role: "context", content: String(binding)
      .replaceAll("native-source-binding", "exact-pair").replaceAll("native-source", "policy"), enabled: true },
  ] as const;
  const result = { policy: "policy", rule: "exact-pair" };
  expect(findSavedNativeRuleSource(saved, saved, new Set(["ClusterPolicy/"]), result))
    .toEqual({ status: "unavailable", location: null });
  expect(findSavedNativeRuleSource(saved, saved, new Set(["List/wrapper", "ValidatingAdmissionPolicyBinding/exact-pair"]), result))
    .toEqual({ status: "exact", location: { path: "native.yaml", line: 8 } });
});
