import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ThemePicker } from "@/components/studio/ThemePicker";
import { parseTheme, themeStorageKey } from "@/lib/studio-theme";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  delete document.documentElement.dataset["theme"];
});

function open() {
  fireEvent.keyDown(screen.getByRole("button", { name: "Appearance" }), { key: "Enter" });
}

it("initializes from local preference, switches in place, and returns control to the OS", () => {
  localStorage.setItem(themeStorageKey, "midnight");
  render(<ThemePicker lang="en" />);
  expect(document.documentElement.dataset["theme"]).toBe("midnight");
  open();
  expect(screen.getByRole("menuitemradio", { name: /Midnight/ })).toBeChecked();
  fireEvent.click(screen.getByRole("menuitemradio", { name: /Graphite/ }));
  expect(localStorage.getItem(themeStorageKey)).toBe("graphite");
  expect(document.documentElement.dataset["theme"]).toBe("graphite");
  open();
  fireEvent.click(screen.getByRole("menuitemradio", { name: "System" }));
  expect(document.documentElement).not.toHaveAttribute("data-theme");
  expect(localStorage.getItem(themeStorageKey)).toBeNull();
});

it("updates the current tab even when storage is blocked", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  render(<ThemePicker lang="en" />);
  open();
  fireEvent.click(screen.getByRole("menuitemradio", { name: /High Contrast/ }));
  expect(document.documentElement.dataset["theme"]).toBe("high-contrast");
});

it("syncs valid preferences from another tab and rejects unknown values", () => {
  expect(parseTheme("not-a-theme")).toBe("system");
  render(<ThemePicker lang="vi" />);
  fireEvent(window, new StorageEvent("storage", { key: themeStorageKey, newValue: "slate" }));
  expect(screen.getByRole("button", { name: "Giao diện" })).toHaveAttribute(
    "title",
    "Giao diện: Slate · sáng",
  );
  fireEvent(window, new StorageEvent("storage", { key: null }));
  expect(document.documentElement).not.toHaveAttribute("data-theme");
});
