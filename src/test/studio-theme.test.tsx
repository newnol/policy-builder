import {
  customStorageKey,
  defaultCustomColors,
  readCustomColors,
  readableCustomColor,
} from "@/lib/custom-theme";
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

it("previews, cancels and applies custom colors without changing another palette", () => {
  render(<ThemePicker lang="en" />);
  open();
  fireEvent.click(screen.getByRole("menuitemradio", { name: "GitHub Dark" }));
  open();
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Customize colors…" }));
  fireEvent.change(screen.getByLabelText("Function"), { target: { value: "#ffcc66" } });
  expect(document.documentElement.dataset["theme"]).toBe("github-dark");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(localStorage.getItem(customStorageKey)).toBeNull();
  open();
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Customize colors…" }));
  expect(screen.getByLabelText("Function")).toHaveValue(defaultCustomColors.call);
  fireEvent.change(screen.getByLabelText("Function"), { target: { value: "#101010" } });
  expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Function"), { target: { value: "#ffcc66" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(document.documentElement.dataset["theme"]).toBe("custom");
  expect(document.documentElement.style.getPropertyValue("--studio-custom-call")).toBe("#ffcc66");
  expect(readCustomColors(localStorage.getItem(customStorageKey)).call).toBe("#ffcc66");
  open();
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Customize colors…" }));
  fireEvent.click(screen.getByRole("button", { name: "Reset colors" }));
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(readCustomColors(localStorage.getItem(customStorageKey))).toEqual(defaultCustomColors);
});

it("allows only readable hex colors and known role keys when restoring saved preferences", () => {
  expect(Object.values(defaultCustomColors).every(readableCustomColor)).toBe(true);
  const colors = readCustomColors(
    JSON.stringify({
      call: "#aabbcc",
      operator: "url(//bad)",
      key: "#000000",
      primary: "#abc",
      arbitrary: "#ffffff",
    }),
  );
  expect(colors).toEqual({ ...defaultCustomColors, call: "#aabbcc" });
  expect(readCustomColors("{")).toEqual(defaultCustomColors);
  expect(readCustomColors("x".repeat(2048))).toEqual(defaultCustomColors);
  expect(readableCustomColor("#ffffff\n")).toBe(false);
});
