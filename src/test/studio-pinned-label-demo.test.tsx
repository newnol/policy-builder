import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Studio } from "@/components/studio/Studio";
import type { PinnedRequireLabelsScenario } from "@/lib/kyverno/demos/pinned-require-labels";

const { evaluated } = vi.hoisted(() => ({ evaluated: vi.fn() }));

vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({
  default: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <textarea aria-label="YAML editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock("@/lib/kyverno/demos/pinned-require-labels", async (original) => {
  const { runPinnedRequireLabelsDemo } =
    await original<typeof import("@/lib/kyverno/demos/pinned-require-labels")>();
  return {
    runPinnedRequireLabelsDemo: (scenario: PinnedRequireLabelsScenario) => {
      evaluated(scenario);
      return runPinnedRequireLabelsDemo(scenario);
    },
  };
});
afterEach(() => {
  cleanup();
  evaluated.mockClear();
});

it("runs the pinned comparison only on request and never applies or edits the user workspace", async () => {
  await act(async () => {
    render(<Studio lang="en" onLang={() => {}} />);
  });
  const editorPanel = within(screen.getByRole("region", { name: "Edit YAML" }));
  const editor = await editorPanel.findByRole<HTMLTextAreaElement>("textbox", {
    name: "YAML editor",
  });
  const score = screen.getByTestId("score-value");
  const initialScore = score.textContent;
  const initialRows = screen.getByTestId("resource-list").textContent;
  const draft = "# keep this unrelated draft\n" + editor.value;
  fireEvent.change(editor, { target: { value: draft } });
  expect(evaluated).not.toHaveBeenCalled();

  const examples = screen.getByTestId("examples-menu");
  fireEvent.keyDown(examples, { key: "ArrowDown" });
  const menu = await screen.findByRole("menu");
  fireEvent.click(within(menu).getByRole("menuitem", { name: /^Compare sample exceptions:/ }));
  const demo = within(editorPanel.getByRole("region", { name: /^Compare sample exceptions:/ }));
  expect(
    demo.queryByRole("region", { name: "Sample exception comparison results" }),
  ).not.toBeInTheDocument();
  const status = demo.getByRole("status");
  expect(status.tagName).toBe("OUTPUT");
  expect(status).toBeEmptyDOMElement();
  expect(evaluated).not.toHaveBeenCalled();
  const run = demo.getByRole("button", { name: "Run demo comparison" });
  fireEvent.click(run);

  const results = within(
    await demo.findByRole("region", { name: "Sample exception comparison results" }),
  );
  expect(status).toHaveTextContent("Compared 3 scenarios.");
  expect(demo.getAllByRole("status")).toHaveLength(1);
  expect(demo.queryByRole("alert")).not.toBeInTheDocument();
  expect(evaluated.mock.calls).toEqual([["not-supplied"], ["none"], ["upstream-example"]]);
  const rows = results.getAllByRole("listitem");
  expect(rows).toHaveLength(3);
  expect(rows[0]).toHaveTextContent("test/exception-labelsNot simulatedtest/badpod01Not simulated");
  expect(rows[1]).toHaveTextContent(
    "test/exception-labelsReported (Audit)test/badpod01Reported (Audit)",
  );
  expect(rows[2]).toHaveTextContent(
    "test/exception-labelsPasses this ruleBecause of the sample exception; the label is still missing.",
  );
  expect(rows[2]).toHaveTextContent("test/badpod01Reported (Audit)");
  expect(
    results.getByText("Audit reports the violation without blocking the Pod."),
  ).toBeInTheDocument();
  expect(editor).toHaveValue(draft);
  expect(score.textContent).toBe(initialScore);
  expect(screen.getByTestId("resource-list").textContent).toBe(initialRows);
  expect(screen.getByTestId("stale-note")).toBeInTheDocument();

  fireEvent.click(demo.getByRole("button", { name: "Close demo" }));
  expect(examples).toHaveFocus();
  expect(
    editorPanel.queryByRole("region", { name: /^Compare sample exceptions:/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(editorPanel.getByRole("button", { name: "Save & run" }));
  expect(editor).toHaveValue(draft);
  expect(screen.queryByTestId("stale-note")).not.toBeInTheDocument();
  expect(screen.getByTestId("resource-list").textContent).toBe(initialRows);
  expect(evaluated).toHaveBeenCalledTimes(3);
});
