import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EditorFileChooser } from "@/components/studio/EditorFileChooser";

afterEach(cleanup);
const files = Array.from({ length: 20 }, (_, i) => ({ path: "policy/" + i + ".yaml" }));
function setup() {
  const select = vi.fn();
  render(
    <>
      <button>Outside</button>
      <EditorFileChooser path="policy/3.yaml" files={files} vi={false} select={select}>
        <select aria-label="File type" />
      </EditorFileChooser>
    </>,
  );
  return {
    select,
    trigger: screen.getByRole("button", { name: "Switch file: policy/3.yaml" }),
    outside: screen.getByText("Outside"),
  };
}
it("previews the list without moving focus or selecting; only clicking selects a file", () => {
  const { trigger, outside, select } = setup();
  outside.focus();
  fireEvent.mouseEnter(trigger);
  const list = screen.getByRole("group", { name: "Files in this tab" });
  expect(outside).toHaveFocus();
  expect(within(list).getAllByRole("button")).toHaveLength(20);
  expect(within(list).getByText("policy/3.yaml").closest("button")).toHaveAttribute(
    "aria-current",
    "true",
  );
  expect(select).not.toHaveBeenCalled();
  fireEvent.mouseLeave(trigger.parentElement!);
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  fireEvent.mouseEnter(trigger);
  fireEvent.click(screen.getByRole("button", { name: "policy/19.yaml" }));
  expect(select).toHaveBeenCalledWith("policy/19.yaml");
  expect(trigger).toHaveFocus();
});
it("supports keyboard navigation, Escape, touch-style clicks and outside dismissal", () => {
  const { trigger, outside, select } = setup();
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const current = screen.getByRole("button", { name: "policy/3.yaml" });
  expect(current).toHaveFocus();
  fireEvent.keyDown(current, { key: "End" });
  expect(screen.getByRole("button", { name: "policy/19.yaml" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(trigger);
  fireEvent.mouseLeave(trigger.parentElement!);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  fireEvent.pointerDown(outside);
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(select).not.toHaveBeenCalled();
});
