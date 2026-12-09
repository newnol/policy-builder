import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Studio } from "@/components/studio/Studio";
import type { RevealLineRequest } from "@/components/studio/YamlEditor";

const { callbacks } = vi.hoisted(() => ({ callbacks: [] as Array<() => void> }));

vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({
  default: ({
    value,
    onChange,
    revealLine,
    onRevealFocus,
  }: {
    value: string;
    onChange: (value: string) => void;
    revealLine?: RevealLineRequest | null;
    onRevealFocus?: (request: RevealLineRequest) => void;
  }) => {
    if (revealLine?.focus) callbacks.push(() => onRevealFocus?.(revealLine));
    return (
      <textarea
        aria-label="YAML editor"
        data-error-line={revealLine?.line}
        data-error-focus={revealLine?.focus}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  },
}));
afterEach(() => {
  cleanup();
  callbacks.length = 0;
});

it("reports a failed Save beside the action, keeps the editing draft and previous results, and recovers", async () => {
  await act(async () => {
    render(<Studio lang="en" onLang={() => {}} />);
  });
  const editorPanel = within(screen.getByRole("region", { name: "Edit YAML" }));
  const save = editorPanel.getByRole("button", { name: "Save & run" });
  const editor = await editorPanel.findByRole<HTMLTextAreaElement>("textbox", {
    name: "YAML editor",
  });
  const before = screen.getByTestId("resource-list").textContent;
  const valid = editor.value;
  const invalid = "x-studio-check: [\n" + valid;

  fireEvent.change(editor, { target: { value: invalid } });
  fireEvent.click(save);
  const alert = editorPanel.getByRole("alert");
  expect(alert).toHaveTextContent("Could not run. Results still show the last successful run.");
  expect(alert.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(editor).toHaveValue(invalid);
  expect(screen.getByTestId("resource-list").textContent).toBe(before);
  expect(screen.getByTestId("stale-note")).toBeInTheDocument();

  const goToError = within(alert).getByRole("button", { name: /policy\.yaml \(line \d\)/ });
  const readEditor = () =>
    editorPanel.getByRole<HTMLTextAreaElement>("textbox", { name: "YAML editor" });
  const visitOtherTab = () => {
    const resources = editorPanel.getByRole("button", { name: "Resources" });
    const policy = editorPanel.getByRole("button", { name: "Policy" });
    resources.focus();
    fireEvent.click(resources);
    policy.focus();
    fireEvent.click(policy);
    expect(policy).toHaveFocus();
  };

  fireEvent.click(goToError);
  expect(editor).toHaveAttribute("data-error-line", "2");
  expect(editor).toHaveAttribute("data-error-focus", "true");
  const firstCompletion = callbacks.at(-1)!;
  fireEvent.click(goToError);
  const currentCompletion = callbacks.at(-1)!;
  act(firstCompletion);
  expect(editor).toHaveAttribute("data-error-focus", "true");
  act(currentCompletion);
  expect(editor).not.toHaveAttribute("data-error-focus");
  visitOtherTab();
  expect(readEditor()).not.toHaveAttribute("data-error-focus");

  // A click is still allowed to make a new request. If the user navigates
  // before the lazy view finishes that request, it must not replay later.
  fireEvent.click(goToError);
  expect(readEditor()).toHaveAttribute("data-error-focus", "true");
  visitOtherTab();
  expect(readEditor()).not.toHaveAttribute("data-error-focus");
  expect(readEditor()).toHaveValue(invalid);
  fireEvent.change(readEditor(), { target: { value: "# repaired draft\n" + valid } });
  fireEvent.click(save);
  expect(editorPanel.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByTestId("stale-note")).not.toBeInTheDocument();
  const nav = within(screen.getByRole("navigation", { name: "Studio view" }));
  expect(nav.getByRole("button", { name: /^Results/ })).toHaveAttribute("aria-pressed", "true");
});
