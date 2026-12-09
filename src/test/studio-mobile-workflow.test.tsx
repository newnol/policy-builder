import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Studio } from "@/components/studio/Studio";

afterEach(cleanup);

const views = (which: "editor" | "results") =>
  screen.getByRole("button", { name: which === "editor" ? /^Edit YAML/ : /^Results/ });

describe("Studio sample-to-run workflow", () => {
  it("makes sample results discoverable and keeps editing and results available without reloading", () => {
    render(<Studio lang="en" onLang={() => {}} />);
    expect(screen.getByText("Sample workspace.")).toBeInTheDocument();
    expect(views("editor")).toHaveAttribute("aria-pressed", "true");
    expect(views("results")).toHaveTextContent("2 blocked");
    fireEvent.click(views("results"));
    expect(views("results")).toHaveAttribute("aria-pressed", "true");
    expect(views("results")).toHaveAttribute("aria-controls", "studio-results");
    fireEvent.click(views("editor"));
    expect(views("editor")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Save & run" }));
    expect(views("results")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Results updated. 2 of 14 resources blocked.")).toHaveAttribute(
      "role",
      "status",
    );
    fireEvent.click(screen.getByRole("button", { name: "pss-capabilities" }));
    expect(views("editor")).toHaveAttribute("aria-pressed", "true");
  });
});
