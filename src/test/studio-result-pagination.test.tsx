import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Studio } from "@/components/studio/Studio";

// Studio owns the tested navigation and evaluation. The real editors, map,
// layout and keyboard/touch interactions are exercised by the Chromium smoke.
vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({ default: () => null }));

afterEach(cleanup);

describe("Dense Results pagination", () => {
  it.each([0, 1])("moves focus after the last activation only for non-pointer click detail %s", async (detail) => {
    const { container } = await act(async () => render(<Studio lang="en" onLang={() => {}} />));
    const resources = Array.from({length: 101}, (_, i) =>
      `apiVersion: v1\nkind: Pod\nmetadata: {name: paging-test-${i}}\nspec: {containers: [{name: app, image: "registry.k8s.io/pause:3.10"}]}\n`).join("---\n");
    const fixture = JSON.stringify({
      version: 1, kind: "policy-builder-workspace", disabledPolicies: [],
      drafts: { policy: "", resources: "", context: "" },
      files: [
        { path: "pods.yaml", role: "resources", content: resources, enabled: true },
        { path: "policy.yaml", role: "policy", enabled: true, content: `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata: {name: audit-label}
spec:
  validationFailureAction: Audit
  rules:
    - name: check-label
      match: {resources: {kinds: [Pod]}}
      validate: {pattern: {metadata: {labels: {team: required}}}}
` },
      ],
    });
    const fileInput = container.querySelector('input[accept*="application/json"]')!;
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [{ text: async () => fixture }] } });
    });
    const rows = screen.getByTestId("resource-list");
    // The first extra row is enough to remove the paging control. Larger
    // intermediate pages are covered in the real browser workflow.
    expect(rows.children).toHaveLength(100);
    const more = rows.nextElementSibling as HTMLButtonElement;
    expect(more).toHaveAccessibleName("Show more (100/101)");
    more.focus();
    fireEvent.click(more, { detail });
    const all = rows.querySelectorAll("button");
    expect(all).toHaveLength(101);
    expect(more).not.toBeInTheDocument();
    if (detail === 0) expect(all[100]).toHaveFocus();
    else expect(all[100]).not.toHaveFocus();
  });
});
