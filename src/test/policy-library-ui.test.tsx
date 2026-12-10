import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PolicyLibrary } from "@/components/studio/PolicyLibrary";
afterEach(cleanup);
it("keeps focus previews separate from graph selection; only Add stages", () => {
  const addExample = vi.fn(),
    addPack = vi.fn();
  render(<PolicyLibrary lang="en" files={[]} addExample={addExample} addPack={addPack} />);
  fireEvent.click(screen.getByRole("button", { name: "Policy library" }));
  const popup = within(screen.getByRole("dialog"));
  const item = popup.getByRole("button", { name: /Block :latest/ });
  fireEvent.focus(item);
  expect(popup.getByRole("heading", { name: /restrict capabilities/ })).toBeInTheDocument();
  expect(popup.getByText(/last two lines · Block :latest/)).toBeInTheDocument();
  fireEvent.click(item);
  expect(popup.getByRole("heading", { name: /Block :latest/ })).toBeInTheDocument();
  expect(addExample).not.toHaveBeenCalled();
  fireEvent.click(popup.getByRole("button", { name: "Add policy to draft" }));
  expect(addExample).toHaveBeenCalledWith(expect.objectContaining({ id: "disallow-latest" }));
  expect(addPack).not.toHaveBeenCalled();
});

it("only runs the pinned example after explicitly trying sample Pods", async () => {
  const addExample = vi.fn(),
    addPack = vi.fn();
  render(<PolicyLibrary lang="en" files={[]} addExample={addExample} addPack={addPack} />);
  fireEvent.click(screen.getByRole("button", { name: "Policy library" }));
  const popup = within(screen.getByRole("dialog"));
  expect(popup.queryByRole("button", { name: "Try sample Pods" })).toBeNull();
  fireEvent.click(popup.getByRole("button", { name: /Best Practices/ }));
  fireEvent.click(popup.getByRole("button", { name: "require labels" }));
  expect(popup.queryByText("Pass via exception")).toBeNull();
  const trigger = popup.getByRole("button", { name: "Try sample Pods" });
  trigger.focus();
  fireEvent.click(trigger);
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-disabled", "true");
  expect(trigger).toBeEnabled();
  expect(popup.getByText("Running sample Pods…")).toBeInTheDocument();
  fireEvent.click(trigger);
  expect(await popup.findByText("Pass via exception")).toBeInTheDocument();
  expect(popup.getAllByText("Audit")).toHaveLength(2);
  expect(popup.getByText("Pass")).toBeInTheDocument();
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-disabled", "false");
  expect(addExample).not.toHaveBeenCalled();
  expect(addPack).not.toHaveBeenCalled();
});
