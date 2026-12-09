import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Studio } from "@/components/studio/Studio";

// Studio owns the tested navigation and evaluation. The real editors, map,
// layout and keyboard/touch interactions are exercised by the Chromium smoke.
vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({ default: () => null }));

afterEach(cleanup);

describe("Studio sample-to-run workflow", () => {
  it("makes sample results discoverable and keeps editing and results available without reloading", async () => {
    await act(async () => {
      render(<Studio lang="en" onLang={() => {}} />);
    });
    const navigation = within(screen.getByRole("navigation", { name: "Studio view" }));
    const editYaml = navigation.getByRole("button", { name: /^Edit YAML/ });
    const results = navigation.getByRole("button", { name: /^Results/ });
    const editor = within(screen.getByRole("region", { name: "Edit YAML" }));
    const save = editor.getByRole("button", { name: "Save & run" });

    expect(editor.getByText("Sample workspace.")).toBeInTheDocument();
    expect(editYaml).toHaveAttribute("aria-pressed", "true");
    expect(results).toHaveTextContent("2 blocked");
    fireEvent.click(results);
    expect(results).toHaveAttribute("aria-pressed", "true");
    expect(results).toHaveAttribute("aria-controls", "studio-results");
    fireEvent.click(editYaml);
    expect(editYaml).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(save);
    expect(results).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Results updated. 2 of 14 resources blocked.")).toHaveAttribute(
      "role",
      "status",
    );
    const details = within(screen.getByTestId("details"));
    fireEvent.click(details.getByRole("button", { name: "pss-capabilities" }));
    expect(editYaml).toHaveAttribute("aria-pressed", "true");
  });
});
