import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  expect(popup.getByText("spec.rules")).toBeInTheDocument();
  expect(popup.getByLabelText("YAML preview").textContent).toContain("  rules:");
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

it("selects and clears only the active collection, shows mixed state, and skips existing drafts", () => {
  const addExamples = vi.fn();
  const starter = libraryGroups[0]!;
  const present = starter.items.find((sample) => sample.id === "pss-capabilities")!;
  render(
    <PolicyLibrary
      lang="en"
      files={[
        {
          path: "existing.yaml",
          content: present.yaml,
          enabled: false,
          role: "policy",
        },
      ]}
      addExamples={addExamples}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Policy library" }));
  const popup = within(screen.getByRole("dialog"));
  const selectAll = popup.getByRole("checkbox", { name: "Select all in collection" });
  const collection = popup.getByRole("combobox", { name: "Collection" });
  fireEvent.click(popup.getByRole("checkbox", { name: /Block :latest/ }));
  expect(selectAll).toBePartiallyChecked();
  fireEvent.click(selectAll);
  expect(selectAll).toBeChecked();
  expect(popup.getByRole("button", { name: "Add 6 policies" })).toBeEnabled();
  fireEvent.change(collection, { target: { value: "pss-baseline" } });
  expect(selectAll).not.toBeChecked();
  fireEvent.click(selectAll);
  expect(popup.getByRole("button", { name: "Add 18 policies" })).toBeEnabled();
  fireEvent.change(collection, { target: { value: "pss-restricted" } });
  expect(selectAll).toBePartiallyChecked();
  fireEvent.click(selectAll);
  expect(popup.getByRole("button", { name: "Add 25 policies" })).toBeEnabled();
  fireEvent.click(selectAll);
  expect(popup.getByRole("button", { name: "Add 6 policies" })).toBeEnabled();
  expect(addExamples).not.toHaveBeenCalled();
  fireEvent.click(popup.getByRole("button", { name: "Add 6 policies" }));
  expect(addExamples).toHaveBeenCalledExactlyOnceWith(
    starter.items.filter((sample) => sample !== present),
  );
});

it("shows a resource icon and one topic-specific Kubernetes link for the opened template", () => {
  render(<PolicyLibrary lang="en" files={[]} addExamples={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Policy library" }));
  const popup = within(screen.getByRole("dialog"));
  fireEvent.click(popup.getByRole("button", { name: /NetworkPolicy and quota per namespace/ }));
  expect(
    popup.getByRole("list", { name: "Scope, rule, action" }).querySelector("img"),
  ).toHaveAttribute("src", "/icons/kubernetes/ns.svg");
  expect(popup.getByRole("link", { name: /K8s Docs/ })).toHaveAttribute(
    "href",
    expect.stringMatching(/^https:\/\/kubernetes\.io\/docs\//),
  );
  expect(popup.getByText("Flow details").closest("details")).not.toHaveAttribute("open");
  expect(popup.getByRole("button", { name: "Add to draft" })).toBeDisabled();
});

it("updates the whole preview on mouse entry and keeps it available after leaving the row", () => {
  const addExamples = vi.fn();
  render(<PolicyLibrary lang="en" files={[]} addExamples={addExamples} />);
  fireEvent.click(screen.getByRole("button", { name: "Policy library" }));
  const popup = within(screen.getByRole("dialog"));
  fireEvent.change(popup.getByRole("combobox"), { target: { value: "pss-restricted" } });
  const row = popup.getByRole("button", { name: "restrict volume types" });
  const before = popup.getByRole("link", { name: /K8s Docs/ }).getAttribute("href");
  const pointer = Object.assign(new MouseEvent("pointerover", { bubbles: true }), {
    pointerType: "mouse",
  });
  fireEvent(row, pointer);
  expect(popup.getByRole("heading", { name: "restrict volume types" })).toBeInTheDocument();
  expect(popup.getByText("spec.validations")).toBeInTheDocument();
  expect(popup.getByLabelText("YAML preview").textContent).toMatch(/^ {2}validations:\n/);
  expect(popup.getByLabelText("YAML preview").textContent).toContain("message:");
  expect(popup.getByLabelText("YAML preview").textContent).toContain("expression:");
  expect(popup.getByRole("list", { name: "Scope, rule, action" })).toHaveTextContent("Storage");
  expect(popup.getByRole("link", { name: /K8s Docs/ })).not.toHaveAttribute("href", before);
  fireEvent.pointerOut(row, { relatedTarget: popup.getByRole("link", { name: /K8s Docs/ }) });
  expect(popup.getByRole("heading", { name: "restrict volume types" })).toBeInTheDocument();
  expect(popup.getByRole("checkbox", { name: "restrict volume types" })).not.toBeChecked();
  expect(popup.getByRole("button", { name: "Add to draft" })).toBeDisabled();
  expect(addExamples).not.toHaveBeenCalled();
});

it("lets keyboard activation enter a non-final template's preview without tabbing past other rows", async () => {
  render(<PolicyLibrary lang="en" files={[]} addExamples={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Policy library" }));
  const popup = within(screen.getByRole("dialog"));
  const template = popup.getByRole("button", { name: /Block :latest/ });
  template.focus();
  expect(template).toHaveFocus();
  fireEvent.click(template);
  await waitFor(() => expect(popup.getByRole("heading", { name: /Block :latest/ })).toHaveFocus());
  expect(popup.getByRole("button", { name: "Add to draft" })).toBeDisabled();
});

it("colors the actual host namespaces preview without changing visible YAML text", () => {
  render(<PolicyLibrary lang="en" files={[]} addExamples={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Policy library" }));
  const popup = within(screen.getByRole("dialog"));
  fireEvent.change(popup.getByRole("combobox"), { target: { value: "pss-baseline" } });
  fireEvent.focus(popup.getByRole("button", { name: "disallow host namespaces" }));
  const code = popup.getByLabelText("YAML preview");
  expect(code.textContent).toContain("(!variables.hostNetwork || 'control:hostNetwork' in");
  expect(
    Array.from(code.querySelectorAll("[data-syntax=operator]"), (node) => node.textContent),
  ).toContain("||");
  expect(
    Array.from(code.querySelectorAll("[data-syntax=string]"), (node) => node.textContent),
  ).toContain("'control:hostNetwork'");
});
