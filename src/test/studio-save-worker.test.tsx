import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Studio } from "@/components/studio/Studio";
import { evaluateWithEngine } from "@/lib/engines";
import { filterPolicyDocs } from "@/lib/kyverno/engine";
import type { SaveEvaluationRequest } from "@/lib/save-evaluation-wire";

vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({
  default: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <textarea
      aria-label="YAML editor"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

class TestWorker extends EventTarget {
  static readonly instances: TestWorker[] = [];
  sent: SaveEvaluationRequest | null = null;
  terminate = vi.fn();
  constructor() {
    super();
    TestWorker.instances.push(this);
  }
  postMessage(request: SaveEvaluationRequest) {
    this.sent = structuredClone(request);
  }
  complete() {
    const { input, disabledPolicies } = this.sent!;
    const output = evaluateWithEngine({
      ...input,
      policy: filterPolicyDocs(input.policy, new Set(disabledPolicies)),
    });
    this.dispatchEvent(new MessageEvent("message", { data: structuredClone(output) }));
  }
}

const policy = (name: string) =>
  "# " +
  "a".repeat(65_536) +
  `\napiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: ${name}
spec:
  rules:
    - name: allow-list
      match:
        resources:
          kinds: [Pod]
      validate:
        pattern:
          metadata:
            name: '*'
`;

beforeEach(() => {
  TestWorker.instances.length = 0;
  vi.stubGlobal("Worker", TestWorker);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const studio = async () => {
  await act(async () => {
    render(<Studio lang="en" onLang={() => {}} />);
  });
  const panel = within(screen.getByRole("region", { name: "Edit YAML" }));
  const editor = await panel.findByRole<HTMLTextAreaElement>("textbox", { name: "YAML editor" });
  const save = panel.getByRole("button", { name: "Save & run" });
  const rows = () => screen.getByTestId("resource-list").textContent;
  const stage = (v: string) => fireEvent.change(editor, { target: { value: v } });
  return { panel, editor, save, rows, stage };
};

it("publishes only the latest large Save and preserves typing after its snapshot", async () => {
  const { editor, save, rows, stage } = await studio();
  const prior = rows();
  stage(policy("first"));
  fireEvent.click(save);
  expect(screen.getByTestId("save-state")).toHaveTextContent("Running");
  expect(rows()).toBe(prior);
  expect(TestWorker.instances[0]?.sent?.input.policy).toContain("name: first");

  stage(policy("second"));
  fireEvent.click(save);
  expect(TestWorker.instances).toHaveLength(2);
  expect(TestWorker.instances[0]?.terminate).toHaveBeenCalledOnce();
  await act(async () => {
    TestWorker.instances[0]?.complete();
  });
  expect(TestWorker.instances[0]?.terminate).toHaveBeenCalledOnce();
  expect(rows()).toBe(prior);
  expect(screen.getByTestId("save-state")).toHaveTextContent("Running");

  const typed = policy("still-editing");
  stage(typed);
  await act(async () => {
    TestWorker.instances[1]?.complete();
  });
  expect(editor).toHaveValue(typed);
  expect(screen.getByTestId("stale-note")).toBeInTheDocument();
  expect(screen.getByTestId("save-state")).toHaveTextContent("Unsaved changes");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(TestWorker.instances[1]?.terminate).toHaveBeenCalledOnce();
});

it("reports a worker failure without sync evaluation or discarding the draft/result", async () => {
  const { panel, editor, save, rows, stage } = await studio();
  const prior = rows();
  const draft = policy("will-fail");
  stage(draft);
  fireEvent.click(save);
  const event = new Event("error", { cancelable: true });
  await act(async () => {
    TestWorker.instances[0]?.dispatchEvent(event);
  });
  expect(event.defaultPrevented).toBe(true);
  expect(panel.getByRole("alert")).toHaveTextContent("Your drafts were kept");
  expect(screen.getByTestId("save-state")).toHaveTextContent("Unsaved changes");
  expect(rows()).toBe(prior);
  expect(editor).toHaveValue(draft);
  expect(TestWorker.instances[0]?.terminate).toHaveBeenCalledOnce();
});

it("keeps the existing cap before dispatch and cancels a pending evaluation at unmount", async () => {
  const { panel, save, stage } = await studio();
  stage("# ".repeat(500_001));
  fireEvent.click(save);
  expect(panel.getByRole("alert")).toHaveTextContent("1,000,000");
  expect(TestWorker.instances).toHaveLength(0);

  stage(policy("cancelled"));
  fireEvent.click(save);
  expect(TestWorker.instances).toHaveLength(1);
  cleanup();
  expect(TestWorker.instances[0]?.terminate).toHaveBeenCalledOnce();
});

it("never applies an invalid peer result and clears the previous error during a fresh attempt", async () => {
  const { panel, editor, save, rows, stage } = await studio();
  const prior = rows();
  const draft = policy("untrusted-result");
  stage(draft);
  fireEvent.click(save);
  const value = evaluateWithEngine(TestWorker.instances[0]!.sent!.input);
  if (!value.ok) throw new Error("expected valid fixture");
  await act(async () => {
    TestWorker.instances[0]?.dispatchEvent(
      new MessageEvent("message", {
        data: {
          ok: true,
          evaluation: { ...value.evaluation, resources: [null] },
        },
      }),
    );
  });
  expect(panel.getByRole("alert")).toHaveTextContent("Your drafts were kept");
  expect(editor).toHaveValue(draft);
  expect(rows()).toBe(prior);
  expect(screen.getByTestId("stale-note")).toBeInTheDocument();
  fireEvent.click(save);
  expect(panel.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByTestId("save-state")).toHaveTextContent("Running");
  expect(rows()).toBe(prior);
  await act(async () => {
    TestWorker.instances[1]?.complete();
  });
  expect(screen.getByTestId("save-state")).toHaveTextContent("Applied");
  expect(panel.queryByRole("alert")).not.toBeInTheDocument();
});

const smallPolicy = (name: string) => policy(name).slice(65_539);
const pod = (name: string) => `apiVersion: v1
kind: Pod
metadata:
  name: ${name}
  namespace: review
spec:
  containers:
    - {name: nginx, image: nginx:1.27}
`;

async function reviewFolder(picked: Record<string, string>) {
  const input = document.querySelector<HTMLInputElement>("input[webkitdirectory]");
  if (!input) throw new Error("folder input missing");
  const files = Object.entries(picked).map(([path, content]) => {
    const file = new File([content], path.split("/").at(-1) ?? path, { type: "application/yaml" });
    Object.defineProperties(file, {
      webkitRelativePath: { value: path },
      text: { value: async () => content },
    });
    return file;
  });
  fireEvent.change(input, { target: { files } });
  return within(await screen.findByTestId("import-review"));
}

const editPane = () => screen.getByRole("button", { name: /^Edit YAML/ });
const currentEditor = () =>
  screen.getByRole<HTMLTextAreaElement>("textbox", { name: "YAML editor" });

it("Add to drafts never evaluates, and small Add & run keeps the import editor open", async () => {
  await studio();
  const review = await reviewFolder({
    "lab/policy.yaml": smallPolicy("small"),
    "lab/pod.yaml": pod("only-small"),
  });
  const rows = screen.getByTestId("resource-list");
  const before = rows.textContent;
  fireEvent.click(review.getByRole("button", { name: "Add to drafts" }));
  expect(rows.textContent).toBe(before);
  expect(screen.getByTestId("stale-note")).toBeInTheDocument();
  expect(TestWorker.instances).toHaveLength(0);

  const smallerReview = await reviewFolder({
    "lab/policy.yaml": smallPolicy("small"),
    "lab/pod.yaml": pod("applied-small"),
  });
  fireEvent.click(smallerReview.getByRole("button", { name: "Add & run" }));
  expect(rows).toHaveTextContent("applied-small");
  expect(screen.getByTestId("save-state")).toHaveTextContent("Applied");
  expect(screen.queryByTestId("stale-note")).not.toBeInTheDocument();
  expect(currentEditor()).toHaveValue(smallPolicy("small"));
  expect(editPane()).toHaveAttribute("aria-pressed", "true");
  expect(TestWorker.instances).toHaveLength(0);
});

it("runs exactly confirmed large files and disabled policies, keeps focus and later draft edits", async () => {
  const { editor: initialEditor, save, stage } = await studio();
  stage(initialEditor.value.trimEnd() + "\n---\n" + smallPolicy("remaining-active"));
  fireEvent.click(save);
  const toggle = screen.getByRole("checkbox", {
    name: "ValidatingPolicy/pss-capabilities toggle in simulation",
  });
  fireEvent.click(toggle);
  expect(toggle).not.toBeChecked();

  const review = await reviewFolder({
    "lab/policy.yaml": policy("from-reviewed-folder"),
    "lab/selected.yaml": pod("from-selected-file"),
    "lab/unchecked.yaml": pod("never-imported"),
  });
  fireEvent.click(review.getByRole("checkbox", { name: "lab/unchecked.yaml" }));
  const rows = screen.getByTestId("resource-list");
  const before = rows.textContent;
  fireEvent.click(review.getByRole("button", { name: "Add & run" }));
  expect(screen.queryByTestId("import-review")).not.toBeInTheDocument();
  expect(screen.getByTestId("save-state")).toHaveTextContent("Running");
  expect(rows.textContent).toBe(before);
  expect(currentEditor()).toHaveValue(policy("from-reviewed-folder"));
  expect(editPane()).toHaveAttribute("aria-pressed", "true");
  expect(TestWorker.instances).toHaveLength(1);

  const worker = TestWorker.instances[0]!;
  expect(worker.sent?.disabledPolicies).toEqual(["ValidatingPolicy/pss-capabilities"]);
  expect(worker.sent?.input.policy).toContain("from-reviewed-folder");
  expect(worker.sent?.input.resources).toContain("from-selected-file");
  expect(worker.sent?.input.resources).not.toContain("never-imported");
  const editor = currentEditor();
  editor.focus();
  fireEvent.change(editor, { target: { value: policy("new-typing") } });
  await act(async () => {
    worker.complete();
  });
  expect(editor).toHaveFocus();
  expect(editor).toHaveValue(policy("new-typing"));
  expect(screen.getByTestId("save-state")).toHaveTextContent("Unsaved changes");
  expect(screen.getByTestId("stale-note")).toBeInTheDocument();
  expect(rows).toHaveTextContent("from-selected-file");
  expect(rows).not.toHaveTextContent("never-imported");
  expect(editPane()).toHaveAttribute("aria-pressed", "true");
});

it("leaves previous results and links a large imported syntax error to its exact path and line", async () => {
  await studio();
  const review = await reviewFolder({
    "lab/policy.yaml": policy("good-big-policy"),
    "lab/invalid.yaml": "kind: Pod\nmetadata: [\n",
  });
  const rows = screen.getByTestId("resource-list");
  const before = rows.textContent;
  fireEvent.click(review.getByRole("button", { name: "Add & run" }));
  expect(TestWorker.instances).toHaveLength(1);
  await act(async () => {
    TestWorker.instances[0]?.complete();
  });
  expect(screen.getByRole("alert")).toHaveTextContent("Results still show the last successful run");
  const link = within(screen.getByRole("alert")).getByRole("button", {
    name: /lab\/invalid\.yaml \(line 3\)/,
  });
  fireEvent.click(link);
  expect(currentEditor()).toHaveValue("kind: Pod\nmetadata: [\n");
  expect(rows.textContent).toBe(before);
  expect(screen.getByTestId("stale-note")).toBeInTheDocument();
  expect(editPane()).toHaveAttribute("aria-pressed", "true");
});

it("prevents a superseded large Add & run from replacing a newer small Save or reset", async () => {
  const { save } = await studio();
  const startLarge = async (name: string) => {
    const review = await reviewFolder({ "lab/work.yaml": policy(name) });
    fireEvent.click(review.getByRole("button", { name: "Add & run" }));
    expect(screen.getByTestId("save-state")).toHaveTextContent("Running");
    return TestWorker.instances.at(-1)!;
  };
  const first = await startLarge("older-async");
  fireEvent.change(currentEditor(), { target: { value: smallPolicy("newer-sync") } });
  fireEvent.click(save);
  expect(first.terminate).toHaveBeenCalledOnce();
  expect(screen.getByTestId("save-state")).toHaveTextContent("Applied");
  await act(async () => {
    first.complete();
  });
  expect(
    screen.getByRole("checkbox", { name: "ClusterPolicy/newer-sync toggle in simulation" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("checkbox", { name: "ClusterPolicy/older-async toggle in simulation" }),
  ).not.toBeInTheDocument();

  const second = await startLarge("before-reset");
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    fireEvent.keyDown(screen.getByTestId("workspace-menu"), { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Reset to defaults/ }));
    expect(second.terminate).toHaveBeenCalledOnce();
    await act(async () => {
      second.complete();
    });
    expect(
      screen.getByRole("checkbox", {
        name: "ValidatingPolicy/pss-capabilities toggle in simulation",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", { name: "ClusterPolicy/before-reset toggle in simulation" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("save-state")).toHaveTextContent("Applied");
  } finally {
    confirm.mockRestore();
  }
});
