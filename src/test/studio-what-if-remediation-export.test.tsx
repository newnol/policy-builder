import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Studio } from "@/components/studio/Studio";
import { TEMPLATES } from "@/lib/kyverno/samples";
import type { Outcome, ResourceResult } from "@/lib/kyverno/types";
import type { ResourceDelta } from "@/lib/kyverno/what-if";

vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({
  default: ({ value, onChange }: { value: string; onChange: (text: string) => void }) => (
    <textarea aria-label="YAML editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const LABELS = {
  outcome: {
    blocked: "Blocked",
    audited: "Reported",
    warned: "Warned",
    passed: "Compliant",
    unknown: "Not evaluated",
    unmatched: "Out of scope",
  } satisfies Record<Outcome, string>,
  clusterScoped: "Cluster-scoped",
};

describe("Studio What-If, Remediation, and Export flows", () => {
  it("pins baseline, tracks What-If diff, filters changed-only, preserves 6 score breakdown buttons, and exports PR/CI artifacts", async () => {
    render(<Studio lang="en" onLang={() => {}} />);

    // Verify default blocked failing resource shows remediation hint + copy works
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const copySnippetButtons = screen.getAllByRole("button", { name: "Copy YAML" });
    expect(copySnippetButtons.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(copySnippetButtons[0]!);
    await screen.findByRole("button", { name: "Copied" });
    expect(writeText).toHaveBeenCalledTimes(1);

    // Pin baseline, append disallow-latest-tag, save, and verify What-If diff bar & list delta pills
    fireEvent.click(screen.getByRole("button", { name: "Pin baseline" }));
    expect(screen.getByTestId("what-if-bar")).toHaveTextContent("No changes compared to baseline.");

    const editor = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "YAML editor" });
    fireEvent.change(editor, {
      target: { value: `${editor.value.trimEnd()}\n---\n${TEMPLATES[1]!.yaml}` },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save & run" }));

    const bar = await screen.findByTestId("what-if-bar");
    expect(bar).toHaveTextContent(/\+2 newly blocked/i);

    // Keep #studio-score-breakdown at exactly 6 buttons (studio-focus-layout guard)
    fireEvent.click(screen.getByRole("button", { name: "Score details" }));
    const breakdown = document.getElementById("studio-score-breakdown");
    expect(breakdown).not.toBeNull();
    expect(within(breakdown!).getAllByRole("button")).toHaveLength(6);

    // Toggle Changed only filter
    const changedOnlyBtn = within(bar).getByRole("button", { name: "Changed only" });
    fireEvent.click(changedOnlyBtn);
    expect(changedOnlyBtn).toHaveAttribute("aria-pressed", "true");
    const listItems = within(screen.getByTestId("resource-list")).getAllByRole("button");
    expect(listItems.length).toBeLessThan(14);
    expect(screen.getAllByText("Newly blocked").length).toBeGreaterThanOrEqual(1);

    // Workspace menu export actions
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:studio-export");
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    try {
      fireEvent.keyDown(screen.getByTestId("workspace-menu"), { key: "ArrowDown" });
      const menu = await screen.findByRole("menu");
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Copy PR report (.md)" }));
      await expect(screen.findByTestId("export-status")).resolves.toHaveTextContent(
        "Copied Markdown PR report to clipboard.",
      );
      expect(writeText).toHaveBeenLastCalledWith(
        expect.stringContaining("# Kyverno Policy Simulation Report"),
      );

      fireEvent.keyDown(screen.getByTestId("workspace-menu"), { key: "ArrowDown" });
      const menu2 = await screen.findByRole("menu");
      fireEvent.click(within(menu2).getByRole("menuitem", { name: "Download kyverno-test.yaml" }));
      expect(clickSpy).toHaveBeenCalled();
      expect(screen.getByTestId("export-status")).toHaveTextContent("Exported file: kyverno-test.yaml");
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
    }

    fireEvent.click(screen.getByRole("button", { name: "Clear baseline" }));
    expect(screen.queryByTestId("what-if-bar")).not.toBeInTheDocument();
  }, 15_000);

  it("renders ClusterMap tile delta indicators and appends delta to accessible label", async () => {
    const { default: UnmockedClusterMap } = await vi.importActual<typeof import("@/components/scene/ClusterMap")>(
      "@/components/scene/ClusterMap",
    );

    const pod: ResourceResult = {
      id: "Pod/shop/api",
      kind: "Pod",
      name: "api",
      namespace: "shop",
      outcome: "blocked",
      knownOutcome: "blocked",
      unevaluated: 0,
      mutated: false,
      generated: [],
      results: [],
      images: [],
      viaTemplate: false,
      nodeMissing: false,
    };

    const deltaById = new Map<string, ResourceDelta>([
      [
        pod.id,
        {
          id: pod.id,
          kind: "Pod",
          name: "api",
          namespace: "shop",
          beforeOutcome: "passed",
          afterOutcome: "blocked",
          delta: "newly-blocked",
        },
      ],
    ]);

    render(
      <UnmockedClusterMap
        resources={[pod]}
        revision={1}
        selectedId={null}
        onSelect={() => {}}
        groupBy="namespace"
        focusRequest={0}
        fitRequest={0}
        onGroupSelect={() => {}}
        labels={LABELS}
        lang="en"
        deltaById={deltaById}
      />,
    );

    const tile = screen.getByRole("button", {
      name: /Pod api, namespace shop: Blocked, Newly blocked/i,
    });
    expect(tile).toHaveTextContent("+!");
  });
});
