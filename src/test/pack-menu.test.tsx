import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Studio } from "@/components/studio/Studio";

vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({
  default: ({ value, onChange }: { value: string; onChange: (text: string) => void }) => (
    <textarea aria-label="YAML editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const menu = () => screen.getByTestId("examples-menu");
const notice = () => screen.getByTestId("template-notice");
const yamlEditor = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "YAML editor" });
const count = (n: number) =>
  expect(screen.getByTestId("toggle-file-rail")).toHaveTextContent(`(${n})`);
const expectStale = () => expect(screen.getByTestId("stale-note")).toBeVisible();
const undo = () => fireEvent.click(screen.getByRole("button", { name: /^Undo add:/ }));

const openMenu = async () => {
  fireEvent.keyDown(menu(), { key: "ArrowDown" });
  return screen.findByRole("menu");
};
const addPack = async () => {
  const popup = await openMenu();
  const pack = within(popup).getByRole("menuitem", { name: /^PSS Baseline|^PSS Cơ bản/ });
  fireEvent.click(pack);
};

describe("template menu draft workflow", () => {
  it("adds a pack to a clean workspace without changing evaluation until explicit save", async () => {
    render(<Studio lang="en" onLang={() => {}} />);
    const list = screen.getByTestId("resource-list");
    const priorList = list.textContent;
    const priorScore = screen.getByTestId("score-value").textContent;

    await addPack();
    expect(notice()).toHaveAttribute("role", "status");
    expect(notice()).toHaveTextContent(
      "Added 13 files to drafts. Choose Save & run to update results.",
    );
    expectStale();
    expect(list.textContent).toBe(priorList);
    expect(screen.getByTestId("score-value").textContent).toBe(priorScore);
    count(16);

    await addPack();
    count(16);
    expect(list.textContent).toBe(priorList);
    expectStale();
    expect(notice()).toHaveTextContent(/No files added/);

    fireEvent.click(screen.getByRole("button", { name: "Save & run" }));
    expect(screen.getByTestId("save-state")).toHaveTextContent("Applied");
    expect(screen.queryByTestId("stale-note")).not.toBeInTheDocument();
    expect(list).toHaveTextContent("disallow-host-probes-violating");
    expect(notice()).toBeEmptyDOMElement();
    expect(screen.queryByRole("button", { name: /^Undo add:/ })).not.toBeInTheDocument();

    await addPack();
    count(16);
    expect(notice()).toHaveTextContent(/No files added/);
    expect(notice()).not.toHaveTextContent("Save & run");
  });

  it("keeps an active unsaved YAML buffer selected through insertion, file toggling and undo", async () => {
    render(<Studio lang="en" onLang={() => {}} />);
    const editor = await yamlEditor();
    const draft = "# preserve my draft\n" + editor.value;
    fireEvent.change(editor, { target: { value: draft } });
    const before = screen.getByTestId("resource-list").textContent;

    await addPack();
    expect(await yamlEditor()).toBe(editor);
    expect(editor.value).toBe(draft);
    const include = screen.getByRole("checkbox", { name: "Include policy.yaml in run" });
    fireEvent.click(include);
    expectStale();
    expect(screen.getByTestId("resource-list").textContent).toBe(before);
    await addPack();
    undo();
    count(3);
    expect(await yamlEditor()).toHaveValue(draft);
    expect(screen.getByRole("checkbox", { name: "Include policy.yaml in run" })).not.toBeChecked();
    expect(notice()).toHaveTextContent(
      "Removed 13 newly added files. Choose Save & run to update results.",
    );
    expect(menu()).toHaveFocus();
    expectStale();
  });

  it("undo removes only untouched additions, preserving a customized file", async () => {
    render(<Studio lang="en" onLang={() => {}} />);
    await addPack();
    fireEvent.click(screen.getByRole("tab", { name: /disallow-capabilities.yaml/ }));
    const editor = await yamlEditor();
    const changed = "# keep this modification\n" + editor.value;
    fireEvent.change(editor, { target: { value: changed } });
    undo();
    count(4);
    expect(await yamlEditor()).toHaveValue(changed);
    expect(notice()).toHaveTextContent("Removed 12 newly added files.");
    expectStale();
  });

  it("undo can restore a clean state without running or changing evaluation", async () => {
    render(<Studio lang="en" onLang={() => {}} />);
    const before = screen.getByTestId("resource-list").textContent;
    await addPack();
    undo();
    count(3);
    expect(screen.queryByTestId("stale-note")).not.toBeInTheDocument();
    expect(screen.getByTestId("resource-list").textContent).toBe(before);
    expect(notice()).toHaveTextContent("Removed 13 newly added files.");
    expect(notice()).not.toHaveTextContent("Save & run");
  });

  it("single-template selections have the same draft-only behavior and preserve disabled duplicates", async () => {
    render(<Studio lang="en" onLang={() => {}} />);
    const before = screen.getByTestId("resource-list").textContent;
    const select = async () => {
      const popup = await openMenu();
      fireEvent.click(
        within(popup).getByRole("menuitem", { name: "Block :latest images (Enforce)" }),
      );
    };

    await select();
    count(4);
    expect(notice()).toHaveTextContent("Added 1 file to drafts.");
    expectStale();
    expect(screen.getByTestId("resource-list").textContent).toBe(before);
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Include examples/disallow-latest.yaml in run" }),
    );
    await select();
    count(4);
    expect(
      screen.getByRole("checkbox", { name: "Include examples/disallow-latest.yaml in run" }),
    ).not.toBeChecked();
    expect(notice()).toHaveTextContent(/No files added/);
    expectStale();
  });

  it("passive role, delete and applied-policy controls cannot sweep a pack into the results", async () => {
    render(<Studio lang="en" onLang={() => {}} />);
    const popup = await openMenu();
    fireEvent.click(
      within(popup).getByRole("menuitem", { name: "Block :latest images (Enforce)" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save & run" }));
    const list = screen.getByTestId("resource-list");
    const before = list.textContent;

    await addPack();
    // Move the base policy into the Resources drafts, then delete the saved
    // resource fixture from drafts. Neither file control should replace the last run.
    fireEvent.click(screen.getByRole("button", { name: /^Switch file:/ }));
    fireEvent.click(screen.getByText("File settings"));
    fireEvent.change(screen.getByRole("combobox", { name: "File type" }), {
      target: { value: "resources" },
    });
    expect(list.textContent).toBe(before);
    expectStale();
    fireEvent.click(screen.getByRole("button", { name: "Delete file: resources.yaml" }));
    expect(list.textContent).toBe(before);
    expectStale();
    expect(screen.queryByRole("tab", { name: /^resources.yaml$/ })).not.toBeInTheDocument();

    // Toggling an already-applied policy affects the last applied snapshot only.
    const visiblePolicy = screen.getByRole("checkbox", {
      name: "ClusterPolicy/disallow-latest-tag toggle in simulation",
    });
    fireEvent.click(visiblePolicy);
    expect(visiblePolicy).not.toBeChecked();
    expectStale();
    expect(list).toHaveTextContent("net-debug");
    expect(list).not.toHaveTextContent("disallow-host-probes-violating");
    expect(notice()).toHaveTextContent("Choose Save & run");
  });

  it("leaves synchronized reset behavior intact and announces Vietnamese draft instructions", async () => {
    render(<Studio lang="vi" onLang={() => {}} />);
    await addPack();
    expect(notice()).toHaveTextContent(
      "Đã thêm 13 tệp vào bản nháp. Chọn Lưu & chạy để cập nhật kết quả.",
    );
    const reset = async () => {
      fireEvent.keyDown(screen.getByTestId("workspace-menu"), { key: "Enter" });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Đặt lại mặc định" }));
    };
    const confirm = vi
      .spyOn(window, "confirm")
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    await reset();
    count(16);
    await reset();
    count(3);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(notice()).toBeEmptyDOMElement();
    expect(screen.queryByTestId("stale-note")).not.toBeInTheDocument();
  });
});
