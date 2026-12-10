import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Studio } from "@/components/studio/Studio";

vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({ default: () => null }));
afterEach(cleanup);

it("opens with secondary controls collapsed, then reveals them without re-running", () => {
  render(<Studio lang="en" onLang={() => {}} />);
  const files = screen.getByTestId("toggle-file-rail");
  const score = screen.getByTestId("score-value").textContent;
  const filters = screen.getByRole("button", { name: "Filters" });
  const breakdown = screen.getByRole("button", { name: "Score details" });

  expect(files).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByTestId("file-explorer")).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Search resources" })).toBeVisible();
  expect(screen.queryByRole("combobox", { name: "Filter outcome" })).not.toBeInTheDocument();
  expect(filters).toHaveAttribute("aria-expanded", "false");
  expect(breakdown).toHaveAttribute("aria-expanded", "false");

  fireEvent.click(files);
  expect(screen.getByTestId("file-explorer")).toBeVisible();
  fireEvent.click(files);
  expect(screen.queryByTestId("file-explorer")).not.toBeInTheDocument();

  fireEvent.click(filters);
  expect(filters).toHaveAttribute("aria-expanded", "true");
  const outcome = screen.getByRole("combobox", { name: "Filter outcome" });
  fireEvent.change(outcome, { target: { value: "blocked" } });
  expect(screen.getByRole("button", { name: "Filters (1)" })).toBeInTheDocument();
  fireEvent.click(filters);
  expect(screen.queryByRole("combobox", { name: "Filter outcome" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Clear" })).toBeVisible();

  fireEvent.click(breakdown);
  expect(breakdown).toHaveAttribute("aria-expanded", "true");
  const counts = document.getElementById("studio-score-breakdown")!;
  expect(within(counts).getAllByRole("button")).toHaveLength(6);
  expect(screen.getByTestId("score-value").textContent).toBe(score);
});
