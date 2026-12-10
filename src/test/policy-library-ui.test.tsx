import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PolicyLibrary } from "@/components/studio/PolicyLibrary";
import { libraryGroups } from "@/lib/kyverno/library";
afterEach(cleanup);
it("keeps preview independent and adds selected templates across collections in one batch", () => {
  const addExamples = vi.fn();
  render(<PolicyLibrary lang="en" files={[]} addExamples={addExamples} />);
  fireEvent.click(screen.getByRole("button", { name: "Policy library" }));
  const popup = within(screen.getByRole("dialog"));
  const first = popup.getByRole("checkbox", { name: /Block :latest/ });
  const preview = popup.getByRole("button", { name: /Block :latest/ });
  fireEvent.focus(preview);
  expect(popup.getByRole("heading", { name: /restrict capabilities/ })).toBeInTheDocument();
  expect(popup.getByText(/Last two lines · Block :latest/)).toBeInTheDocument();
  fireEvent.click(preview);
  expect(popup.getByRole("heading", { name: /Block :latest/ })).toBeInTheDocument();
  expect(first).not.toBeChecked();
  fireEvent.click(first);
  fireEvent.change(popup.getByRole("combobox"), { target: { value: "best-practices" } });
  fireEvent.click(popup.getByRole("button", { name: "require labels" }));
  const second = popup.getByRole("checkbox", { name: "require labels" });
  expect(second).not.toBeChecked();
  expect(popup.getByRole("button", { name: "Add 1 policy" })).toBeEnabled();
  fireEvent.click(second);
  expect(addExamples).not.toHaveBeenCalled();
  fireEvent.click(popup.getByRole("button", { name: "Add 2 policies" }));
  expect(addExamples).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ id: "disallow-latest" }),
    expect.objectContaining({ id: "require-labels" }),
  ]);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("marks a disabled existing draft as already present and discards uncommitted picks on close", () => {
  const addExamples = vi.fn();
  const existing = libraryGroups[0]!.items.find((item) => item.id === "disallow-latest")!;
  render(
    <PolicyLibrary
      lang="en"
      files={[
        {
          path: "custom.yaml",
          content: existing.yaml,
          enabled: false,
          role: "policy",
        },
      ]}
      addExamples={addExamples}
    />,
  );
  const launch = screen.getByRole("button", { name: "Policy library" });
  fireEvent.click(launch);
  const popup = within(screen.getByRole("dialog"));
  expect(popup.getByRole("checkbox", { name: /Block :latest/ })).toBeDisabled();
  expect(popup.getByText("In draft")).toBeInTheDocument();
  fireEvent.click(popup.getByRole("checkbox", { name: /restrict capabilities/i }));
  fireEvent.click(popup.getByRole("button", { name: "Close" }));
  fireEvent.click(launch);
  expect(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Add to draft" }),
  ).toBeDisabled();
  expect(addExamples).not.toHaveBeenCalled();
});

it("only runs the pinned example after explicitly trying sample Pods", async () => {
  const addExamples = vi.fn();
  render(<PolicyLibrary lang="en" files={[]} addExamples={addExamples} />);
  fireEvent.click(screen.getByRole("button", { name: "Policy library" }));
  const popup = within(screen.getByRole("dialog"));
  expect(popup.queryByRole("button", { name: "Try sample Pods" })).toBeNull();
  fireEvent.change(popup.getByRole("combobox"), { target: { value: "best-practices" } });
  fireEvent.click(popup.getByRole("button", { name: "require labels" }));
  expect(popup.queryByText("Pass via exception")).toBeNull();
  const sample = within(popup.getByRole("region", { name: "Sample Pods" }));
  const trigger = sample.getByRole("button", { name: "Try sample Pods" });
  trigger.focus();
  fireEvent.click(trigger);
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-disabled", "true");
  expect(trigger).toBeEnabled();
  expect(popup.getByText("Running sample Pods…")).toBeInTheDocument();
  fireEvent.click(trigger);
  expect(await sample.findByText("Pass via exception")).toBeInTheDocument();
  expect(sample.getAllByText("Audit")).toHaveLength(2);
  expect(sample.getByText("Pass")).toBeInTheDocument();
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-disabled", "false");
  expect(addExamples).not.toHaveBeenCalled();
});
