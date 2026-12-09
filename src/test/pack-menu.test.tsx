import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Studio } from "@/components/studio/Studio";

vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({ default: () => null }));
afterEach(cleanup);

describe("policy pack menu", () => {
  it("opens a pack in the workspace and a second selection adds no duplicate files", async () => {
    render(<Studio lang="en" onLang={() => {}} />);
    const menu = screen.getByTestId("examples-menu");
    const select = async () => {
      fireEvent.keyDown(menu, { key: "ArrowDown" });
      expect(await screen.findByText("Policy packs")).toBeVisible();
      expect(screen.getByText(/exception data and show Not simulated/)).toBeVisible();
      fireEvent.click(screen.getByTestId("pack-pss-baseline"));
    };
    await select();
    expect(screen.getByTestId("toggle-file-rail")).toHaveTextContent("(16)");
    expect(screen.getAllByRole("tab")).toHaveLength(13);
    await select();
    expect(screen.getByTestId("toggle-file-rail")).toHaveTextContent("(16)");
  });
});
