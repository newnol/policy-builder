import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Studio } from "@/components/studio/Studio";

// Studio owns the tested navigation and evaluation. The real editors, map,
// layout and keyboard/touch interactions are exercised by the Chromium smoke.
vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({ default: () => null }));

afterEach(cleanup);

describe("Results filter feedback", () => {
  it.each([
    ["en", "Search resources", "Resources shown: 14 of 14.", "Resources shown: 0 of 14."],
    ["vi", "Tìm tài nguyên", "Hiển thị 14 trong số 14 tài nguyên.", "Hiển thị 0 trong số 14 tài nguyên."],
  ] as const)("keeps a single, atomic count across a keyboard filter in %s", async (lang, name, initial, empty) => {
    await act(async () => { render(<Studio lang={lang} onLang={() => {}} />); });
    const search = screen.getByRole("textbox", { name });
    const status = screen.getByText(initial).closest("output")!;
    expect(status).toHaveAttribute("aria-atomic", "true");
    expect(within(status).getByText("14/14")).toHaveAttribute("aria-hidden", "true");
    search.focus();
    fireEvent.change(search, {target: {value: "no-such-synthetic-name"}});
    expect(search).toHaveFocus();
    expect(screen.getByText(empty).closest("output")).toBe(status);
    expect(within(status).getByText("0/14")).toHaveAttribute("aria-hidden", "true");
  });
});
