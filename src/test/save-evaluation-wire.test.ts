import { describe, expect, it } from "vitest";
import { evaluateWithEngine } from "@/lib/engines";
import { MAX_INPUT_CHARS } from "@/lib/run-coordinator";
import { SAVE_WORKER_MIN_CHARS, shouldUseWorkerForSave } from "@/lib/save-evaluation";
import { isSaveEvaluationOutput, isSaveEvaluationRequest } from "@/lib/save-evaluation-wire";
import { MATRIX } from "./fixtures/kyverno-matrix";
import { PACK_MATRIX } from "./fixtures/pack-matrix";

const input = {
  policy: `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata: {name: test}
spec:
  rules:
    - name: matching
      match: {resources: {kinds: [Pod]}}
      validate: {pattern: {metadata: {name: audit}}}
`,
  resources: "apiVersion: v1\nkind: Pod\nmetadata: {name: audit}\n",
  context: "",
};

describe("Save worker wire shape", () => {
  it("accepts all existing support-matrix results without rebuilding or altering them", () => {
    for (const fixture of [...MATRIX, ...PACK_MATRIX]) {
      const out = structuredClone(
        evaluateWithEngine({
          policy: fixture.policy,
          resources: fixture.resources,
          context: fixture.context ?? "",
        }),
      );
      expect(isSaveEvaluationOutput(out), fixture.name).toBe(true);
    }
    expect(
      isSaveEvaluationOutput(
        structuredClone(evaluateWithEngine({ ...input, resources: "kind: [" })),
      ),
    ).toBe(true);
  });
  it("preserves the skipped-resource count in a worker-sized cloned evaluation", () => {
    const bigInput = {
      ...input,
      resources: input.resources + '---\n"skipped fixture"\n#' + " ".repeat(SAVE_WORKER_MIN_CHARS),
    };
    expect(shouldUseWorkerForSave(bigInput)).toBe(true);
    const output = structuredClone(evaluateWithEngine(bigInput));
    expect(isSaveEvaluationOutput(output)).toBe(true);
    if (!output.ok) throw new Error("invalid fixture");
    expect(output.evaluation.skippedResourceInputs).toBe(1);
    expect(output.evaluation.complete).toBe(false);
    expect(output.evaluation.score.total).toBe(1);
    const { evaluation } = output;
    expect(
      isSaveEvaluationOutput({ ...output, evaluation: { ...evaluation, complete: true } }),
    ).toBe(false);
    for (const malformed of [undefined, -1, 1.5, Infinity, "1"]) {
      expect(
        isSaveEvaluationOutput({
          ...output,
          evaluation: { ...evaluation, skippedResourceInputs: malformed },
        }),
      ).toBe(false);
    }
  });
  it("limits request size and confirms each source and disabled policy ID", () => {
    expect(isSaveEvaluationRequest({ input, disabledPolicies: ["ClusterPolicy/test"] })).toBe(true);
    expect(
      isSaveEvaluationRequest({
        input: { policy: "#".repeat(MAX_INPUT_CHARS), resources: "", context: "" },
        disabledPolicies: [],
      }),
    ).toBe(true);
    expect(
      isSaveEvaluationRequest({
        input: { ...input, resources: "#".repeat(MAX_INPUT_CHARS) },
        disabledPolicies: [],
      }),
    ).toBe(false);
    expect(
      isSaveEvaluationRequest({ input: { ...input, context: null }, disabledPolicies: [] }),
    ).toBe(false);
    expect(isSaveEvaluationRequest({ input, disabledPolicies: [null] })).toBe(false);
    expect(
      isSaveEvaluationRequest({ input, disabledPolicies: ["x".repeat(MAX_INPUT_CHARS)] }),
    ).toBe(false);
  });
  it("rejects malformed nested rows, enum values, counts, and parse errors", () => {
    const out = evaluateWithEngine(input);
    if (!out.ok) throw new Error("invalid fixture");
    const e = out.evaluation;
    const r = e.resources[0]!;
    const leaf = r.results[0]!;
    expect(isSaveEvaluationOutput(out)).toBe(true);
    const sparse: unknown[] = [];
    sparse.length = 1;
    const malformed = [
      null,
      { ok: false, errors: [] },
      { ok: false, errors: [null] },
      { ok: false, errors: [{ source: "unknown", message: { vi: "a", en: "b" }, line: 2 }] },
      { ok: false, errors: [{ source: "policy", message: { vi: "a", en: 1 }, line: 2 }] },
      { ok: false, errors: [{ source: "policy", message: { vi: "a", en: "b" }, line: 0 }] },
      { ok: true, evaluation: { ...e, operation: "DELETE" } },
      { ok: true, evaluation: { ...e, resources: [null] } },
      { ok: true, evaluation: { ...e, resources: sparse } },
      { ok: true, evaluation: { ...e, resources: [{ ...r, results: [null] }] } },
      {
        ok: true,
        evaluation: { ...e, resources: [{ ...r, results: [{ ...leaf, action: "Skip" }] }] },
      },
      { ok: true, evaluation: { ...e, resources: [{ ...r, outcome: "success" }] } },
      {
        ok: true,
        evaluation: { ...e, resources: [{ ...r, inputOccurrence: { index: 3, total: 2 } }] },
      },
      { ok: true, evaluation: { ...e, warnings: [{ vi: "a" }] } },
      { ok: true, evaluation: { ...e, policies: [{ ...e.policies[0], rules: -1 }] } },
      { ok: true, evaluation: { ...e, policies: [{ ...e.policies[0], types: ["scan"] }] } },
      { ok: true, evaluation: { ...e, score: { ...e.score, passed: 2 } } },
      { ok: true, evaluation: { ...e, score: { ...e.score, value: NaN } } },
      { ok: true, evaluation: { ...e, unevaluatedRules: 1 } },
    ];
    for (const data of malformed) expect(isSaveEvaluationOutput(data)).toBe(false);
  });
});
