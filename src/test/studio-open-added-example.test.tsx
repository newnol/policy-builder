import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Studio } from "@/components/studio/Studio";
import type { RevealLineRequest } from "@/components/studio/YamlEditor";

vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({
  default: ({
    value,
    onChange,
    revealLine,
  }: {
    value: string;
    onChange: (value: string) => void;
    revealLine?: RevealLineRequest | null;
  }) => (
    <textarea
      aria-label="YAML editor"
      data-reveal-focus={revealLine?.focus}
      data-reveal-path={revealLine?.path}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const latestName = "Block :latest images (Enforce)";
const reportName = "Report Pods missing the team label (Audit)";
const setup = async () => {
  await act(async () => render(<Studio lang="en" onLang={() => {}} />));
  const panel = within(screen.getByRole("region", { name: "Edit YAML" }));
  const examples = screen.getByTestId("examples-menu");
  const choose = async (name: string | RegExp, trigger = examples) => {
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const popup = await screen.findByRole("menu");
    fireEvent.click(within(popup).getByRole("menuitem", { name }));
  };
  const editor = () => panel.findByRole<HTMLTextAreaElement>("textbox", { name: "YAML editor" });
  const offer = () => panel.queryByRole("button", { name: "Open added example" });
  return { panel, examples, choose, editor, offer };
};

it("opens the exact added draft only on request without replacing the user's text or running", async () => {
  const { panel, examples, choose, editor, offer } = await setup();
  const original = await editor();
  const draft = "# keep this draft\n" + original.value;
  const rows = screen.getByTestId("resource-list").textContent;
  fireEvent.change(original, { target: { value: draft } });
  await choose(latestName);
  expect(await editor()).toBe(original);
  expect(original).toHaveValue(draft);
  await waitFor(() => expect(examples).toHaveFocus());
  expect(offer()).toBeVisible();
  expect(original).not.toHaveAttribute("data-reveal-focus");

  fireEvent.click(offer()!);
  const added = await editor();
  expect(added.value).toContain("name: disallow-latest-tag");
  expect(added).toHaveAttribute("data-reveal-path", "examples/disallow-latest.yaml");
  expect(added).toHaveAttribute("data-reveal-focus", "true");
  expect(screen.getByTestId("resource-list").textContent).toBe(rows);
  expect(screen.getByTestId("stale-note")).toBeInTheDocument();

  fireEvent.click(panel.getByRole("tab", { name: /^policy.yaml/ }));
  expect(await editor()).toHaveValue(draft);
});

it("does not keep an Open added example offer after a duplicate, pack or comparison", async () => {
  const { panel, choose, offer } = await setup();
  await choose(latestName);
  expect(offer()).toBeInTheDocument();
  await choose(latestName);
  expect(offer()).not.toBeInTheDocument();

  await choose(reportName);
  expect(offer()).toBeInTheDocument();
  await choose(/^PSS Baseline/);
  expect(offer()).not.toBeInTheDocument();
  await choose("Run only signed images (VerifyImages)");
  expect(offer()).toBeInTheDocument();

  await choose(/^Compare sample exceptions:/);
  const demo = within(panel.getByRole("region", { name: /^Compare sample exceptions:/ }));
  expect(offer()).not.toBeInTheDocument();
  fireEvent.click(demo.getByRole("button", { name: "Close demo" }));
  expect(offer()).not.toBeInTheDocument();
});

it("drops the offer if that exact draft is removed, changed or reset", async () => {
  const { panel, choose, editor, offer } = await setup();
  await choose(latestName);
  expect(offer()).toBeInTheDocument();
  fireEvent.click(
    panel.getByRole("button", { name: "Delete file: examples/disallow-latest.yaml" }),
  );
  const deletion = within(panel.getByRole("alertdialog"));
  fireEvent.click(deletion.getByRole("button", { name: "Delete file" }));
  expect(offer()).not.toBeInTheDocument();

  await choose(latestName);
  fireEvent.click(offer()!);
  const added = await editor();
  fireEvent.change(added, { target: { value: "# custom version\n" + added.value } });
  expect(offer()).not.toBeInTheDocument();

  // The existing custom file occupies the canonical path. Opening the next
  // added sample must use its numbered path, not the user's first version.
  await choose(latestName);
  fireEvent.click(offer()!);
  expect(await editor()).toHaveAttribute("data-reveal-path", "examples/disallow-latest-2.yaml");
  fireEvent.click(panel.getByRole("tab", { name: /^disallow-latest.yaml/ }));
  expect((await editor()).value).toContain("# custom version");

  await choose(reportName);
  expect(offer()).toBeInTheDocument();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await choose("Reset to defaults", screen.getByTestId("workspace-menu"));
  expect(offer()).not.toBeInTheDocument();
  expect(screen.queryByTestId("stale-note")).not.toBeInTheDocument();
});
