import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Studio } from "@/components/studio/Studio";
vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({
  default: ({value, onChange}: {value: string; onChange: (value:string)=>void}) =>
    <textarea aria-label="YAML editor" value={value} onChange={event=>onChange(event.target.value)} />,
}));
afterEach(cleanup);
const file = (name:string, text:()=>Promise<string>) => ({name, text, size: 10});
it("keeps only the latest folder review and never applies an incomplete selection", async () => {
  render(<Studio lang="en" onLang={() => {}} />);
  const input = document.querySelector<HTMLInputElement>("input[webkitdirectory]")!;
  const select = (f: ReturnType<typeof file>) => fireEvent.change(input, {target:{files:[f]}});
  const score = screen.getByTestId("score-value").textContent;
  let finish!: (text: string) => void;
  const slow = new Promise<string>(resolve => { finish = resolve; });
  select(file("old.yaml", () => slow));
  select(file("new.yaml", async () => "kind: Pod"));
  const review = within(await screen.findByTestId("import-review"));
  expect(review.getByRole("checkbox", {name:"new.yaml"})).toBeChecked();
  await act(async () => {finish("kind: Pod");});
  expect(review.queryByRole("checkbox", {name:"old.yaml"})).toBeNull();
  select(file("bad.yaml", async () => { throw Error("read"); }));
  expect(await screen.findByTestId("import-notice")).toHaveTextContent("Could not read this selection");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(review.getByRole("checkbox", {name:"new.yaml"})).toBeChecked();
  select(file("late.yaml", async () => { await new Promise(r => setTimeout(r, 30)); return "kind: Pod"; }));
  fireEvent.click(review.getByRole("button", {name:"Cancel"}));
  await act(async () => {await new Promise(r => setTimeout(r, 45));});
  expect(screen.queryByTestId("import-review")).toBeNull();
  expect(screen.getByTestId("score-value").textContent).toBe(score);
});

it("recovers focus only when the disappearing read control had focus", async () => {
  render(<Studio lang="en" onLang={() => {}} />);
  const input = document.querySelector<HTMLInputElement>("input[webkitdirectory]")!;
  const opener = screen.getByTestId("workspace-menu");
  const pick = (name:string) => {
    let finish!: (body:string) => void;
    const paused = new Promise<string>(r=>{finish=r;});
    fireEvent.change(input, {target:{files:[file(name,()=>paused)]}});
    const cancel = screen.getAllByRole("button",{name:"Cancel"})[0]!;
    return {finish, cancel};
  };
  const aborted = pick("cancel.yaml");
  aborted.cancel.focus();
  fireEvent.click(aborted.cancel);
  expect(opener).toHaveFocus();
  await act(async()=>aborted.finish("kind: Pod"));
  const done = pick("complete.yaml");
  done.cancel.focus();
  await act(async()=>done.finish("kind: Pod"));
  expect(screen.getByRole("checkbox",{name:"complete.yaml"})).toHaveFocus();
  const other = pick("other.yaml");
  opener.focus();
  await act(async()=>other.finish("kind: Pod"));
  expect(opener).toHaveFocus();
});

it("keeps pending feedback outside both pane panels and restores focus for a non-YAML selection", async () => {
  render(<Studio lang="en" onLang={() => {}} />);
  const input = document.querySelector<HTMLInputElement>("input[webkitdirectory]")!;
  fireEvent.change(input, {target:{files:[file("readme.txt", async () => "")]}});
  const cancel = screen.getByRole("button",{name:"Cancel"});
  expect(cancel.closest("main")).toBeNull();
  cancel.focus();
  expect(await screen.findByText("No YAML files were selected.")).toBeInTheDocument();
  expect(screen.getByTestId("workspace-menu")).toHaveFocus();
});

it("retains the existing saved-run failure across an unrelated import read failure", async () => {
  render(<Studio lang="en" onLang={() => {}} />);
  const editor = await screen.findByRole<HTMLTextAreaElement>("textbox",{name:"YAML editor"});
  fireEvent.change(editor, {target:{value:"manifest: [\n"+editor.value}});
  fireEvent.click(screen.getByRole("button",{name:"Save & run"}));
  const alert = screen.getByRole("alert");
  const details = alert.textContent;
  expect(details).toContain("Could not run");
  const input = document.querySelector<HTMLInputElement>("input[webkitdirectory]")!;
  fireEvent.change(input,{target:{files:[file("unreadable.yaml", async()=>{throw Error("read");})]}});
  expect(await screen.findByTestId("import-notice")).toHaveTextContent("Could not read");
  expect(screen.getByRole("alert").textContent).toBe(details);
});
