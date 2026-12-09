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
