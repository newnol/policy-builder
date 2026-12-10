import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Studio } from "@/components/studio/Studio";

vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const wouldWarn = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

it("warns only with unapplied drafts and clears the guard after Save & run and accepted reset", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  await act(async () => {
    render(<Studio lang="en" onLang={() => {}} />);
  });
  const panel = within(screen.getByRole("region", { name: "Edit YAML" }));
  const add = () => {
    const files = panel.getByTestId("toggle-file-rail");
    if (files.getAttribute("aria-expanded") === "false") fireEvent.click(files);
    fireEvent.click(panel.getByRole("button", { name: "New file" }));
  };
  const reset = () => {
    fireEvent.keyDown(screen.getByTestId("workspace-menu"), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Reset to defaults" }));
  };
  expect(wouldWarn()).toBe(false);
  reset();
  expect(confirm).not.toHaveBeenCalled();
  add();
  expect(wouldWarn()).toBe(true);
  reset();
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(wouldWarn()).toBe(true);
  await act(async () => {
    fireEvent.click(panel.getByRole("button", { name: "Save & run" }));
  });
  expect(wouldWarn()).toBe(false);
  add();
  expect(wouldWarn()).toBe(true);
  confirm.mockReturnValue(true);
  reset();
  expect(wouldWarn()).toBe(false);
  expect(confirm).toHaveBeenCalledTimes(2);
});
