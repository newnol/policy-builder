import { parse, parseAllDocuments } from "yaml";
import { celEval } from "../cel";
import type { L } from "../types";
import policyYaml from "../packs/vendor/best-practices/require-labels.yaml?raw";
import exceptionYaml from "./require-labels/exceptions.yaml?raw";
import resourcesYaml from "./require-labels/resource.yaml?raw";

export type PinnedRequireLabelsScenario = "not-supplied" | "none" | "upstream-example";

export interface PinnedRequireLabelsRow {
  name: string;
  namespace: string;
  outcome: "passed" | "audited" | "unknown";
  matchingExceptionChangedOutcome: boolean;
  /** The untranslated upstream violation message, as with ordinary simulated policies. */
  message?: L;
}

interface PodFixture {
  metadata: { name: string; namespace?: string };
}

/**
 * Evaluates exactly the bundled upstream require-labels Audit example, never a
 * workspace policy or caller-supplied exception. All six fixture Pods are in
 * scope for this policy. The three scenarios represent missing exception data,
 * an explicit empty fixture set, and the one pinned, scoped upstream exception.
 */
export function runPinnedRequireLabelsDemo(
  scenario: PinnedRequireLabelsScenario,
): PinnedRequireLabelsRow[] {
  if (scenario !== "not-supplied" && scenario !== "none" && scenario !== "upstream-example")
    throw new RangeError("Unknown pinned require-labels scenario");

  // These imports are byte-pinned in tests; parse per invocation so a caller
  // cannot modify subsequent input through either a row or any runtime context.
  const { spec } = parse(policyYaml) as {
    spec: { validations: [{ expression: string; messageExpression: string }] };
  };
  const [validation] = spec.validations;
  const { spec: exception } = parse(exceptionYaml) as {
    spec: { allowedValues: string[]; matchConditions: [{ expression: string }] };
  };
  const [match] = exception.matchConditions;

  return parseAllDocuments(resourcesYaml).map((doc): PinnedRequireLabelsRow => {
    const object = doc.toJSON() as PodFixture;
    const row = {
      name: object.metadata.name,
      namespace: object.metadata.namespace ?? "default",
      matchingExceptionChangedOutcome: false,
    };
    try {
      const applies =
        scenario === "upstream-example" && celEval(match.expression, { object }) === true;
      const ctx =
        scenario === "not-supplied"
          ? { object }
          : { object, exceptions: { allowedValues: applies ? exception.allowedValues : [] } };
      const result = celEval(validation.expression, ctx);
      if (result === true) {
        const matchingExceptionChangedOutcome =
          applies &&
          celEval(validation.expression, { object, exceptions: { allowedValues: [] } }) === false;
        return { ...row, outcome: "passed", matchingExceptionChangedOutcome };
      }
      if (result === false) {
        const message = celEval(validation.messageExpression, ctx);
        return {
          ...row,
          outcome: "audited",
          ...(typeof message === "string" ? { message: { en: message, vi: message } } : {}),
        };
      }
    } catch {
      // Missing exception data changes some verdicts but need not prevent CEL
      // from settling the independently compliant rows.
    }
    return { ...row, outcome: "unknown" };
  });
}
