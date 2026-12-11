import type {
  Action,
  EngineError,
  EngineInput,
  EngineOutput,
  Evaluation,
  GenItem,
  L,
  Obj,
  Outcome,
  PolicyInfo,
  ResourceResult,
  RuleResult,
  RuleStatus,
  Source,
  RuleType,
} from "./kyverno/types";
import { MAX_INPUT_CHARS } from "./run-coordinator";

export type SaveEvaluationRequest = { input: EngineInput; disabledPolicies: string[] };

const SOURCES = new Set<Source>(["policy", "resources", "context"]);
const ACTIONS = new Set<Action>(["Enforce", "Audit", "Warn"]);
const RULE_TYPES = new Set<RuleType>(["validate", "mutate", "generate", "verifyImages"]);
const RULE_STATUSES = new Set<RuleStatus>([
  "pass",
  "fail",
  "mutated",
  "generated",
  "skipped",
  "error",
]);
const OUTCOMES = new Set<Outcome>([
  "blocked",
  "audited",
  "warned",
  "passed",
  "unknown",
  "unmatched",
]);

const isRecord = (v: unknown): v is Obj => {
  if (typeof v !== "object" || v === null) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const isString = (v: unknown): v is string => typeof v === "string";
const isCount = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isPositive = (v: unknown): v is number => isCount(v) && v > 0;
const isOption = (allowed: ReadonlySet<string>, v: unknown): boolean =>
  isString(v) && allowed.has(v);
const isAction = (v: unknown) => isOption(ACTIONS, v);
const isRuleType = (v: unknown) => isOption(RULE_TYPES, v);

function listOf<T>(value: unknown, guard: (item: unknown) => item is T): value is T[];
function listOf(value: unknown, guard: (item: unknown) => boolean): value is unknown[];
function listOf(value: unknown, guard: (item: unknown) => boolean): boolean {
  if (!Array.isArray(value)) return false;
  // Iteration also rejects sparse slots, unlike Array.every().
  for (const item of value) if (!guard(item)) return false;
  return true;
}

export function isSaveEvaluationRequest(value: unknown): value is SaveEvaluationRequest {
  if (!isRecord(value)) return false;
  const input = value["input"];
  const disabledPolicies = value["disabledPolicies"];
  if (
    !isRecord(input) ||
    !isString(input["policy"]) ||
    !isString(input["resources"]) ||
    !isString(input["context"])
  )
    return false;
  if (
    input["policy"].length + input["resources"].length + input["context"].length >
    MAX_INPUT_CHARS
  )
    return false;
  if (!Array.isArray(disabledPolicies) || disabledPolicies.length > MAX_INPUT_CHARS) return false;
  let disabledChars = 0;
  for (const id of disabledPolicies) {
    if (!isString(id)) return false;
    disabledChars += String(id).length + 1;
    if (disabledChars > MAX_INPUT_CHARS) return false;
  }
  return true;
}

function isMessage(value: unknown): value is L {
  return isRecord(value) && isString(value["vi"]) && isString(value["en"]);
}
function isEngineError(value: unknown): value is EngineError {
  return (
    isRecord(value) &&
    isOption(SOURCES, value["source"]) &&
    isMessage(value["message"]) &&
    (value["line"] === undefined || isPositive(value["line"]))
  );
}
function isNamedKind(value: unknown): value is GenItem {
  return isRecord(value) && isString(value["kind"]) && isString(value["name"]);
}
function isRule(value: unknown): value is RuleResult {
  return (
    isRecord(value) &&
    isString(value["policy"]) &&
    isString(value["rule"]) &&
    isRuleType(value["type"]) &&
    (value["action"] === null || isAction(value["action"])) &&
    isOption(RULE_STATUSES, value["status"]) &&
    isMessage(value["message"]) &&
    listOf(value["changes"], isString)
  );
}
function isStringRecord(value: unknown): value is Record<string, string> {
  if (!isRecord(value)) return false;
  for (const key in value) if (Object.hasOwn(value, key) && !isString(value[key])) return false;
  return true;
}
function isOccurrence(value: unknown): boolean {
  return (
    isRecord(value) &&
    isPositive(value["index"]) &&
    isPositive(value["total"]) &&
    value["total"] > 1 &&
    value["index"] <= value["total"]
  );
}
function isResource(value: unknown): value is ResourceResult {
  if (
    !isRecord(value) ||
    !isString(value["id"]) ||
    !isString(value["kind"]) ||
    !isString(value["name"]) ||
    !isString(value["namespace"])
  )
    return false;
  if (
    !isOption(OUTCOMES, value["outcome"]) ||
    !isOption(OUTCOMES, value["knownOutcome"]) ||
    !isCount(value["unevaluated"]) ||
    !listOf(value["results"], isRule)
  )
    return false;
  let errors = 0;
  for (const rule of value["results"]) if (rule.status === "error") errors += 1;
  if (
    value["unevaluated"] !== errors ||
    !listOf(value["generated"], isNamedKind) ||
    !listOf(value["images"], isString)
  )
    return false;
  if (
    typeof value["mutated"] !== "boolean" ||
    typeof value["viaTemplate"] !== "boolean" ||
    typeof value["nodeMissing"] !== "boolean"
  )
    return false;
  return (
    (value["inputOccurrence"] === undefined || isOccurrence(value["inputOccurrence"])) &&
    (value["sourceLine"] === undefined || isPositive(value["sourceLine"])) &&
    (value["labels"] === undefined || isStringRecord(value["labels"])) &&
    (value["owners"] === undefined || listOf(value["owners"], isNamedKind)) &&
    (value["nodeName"] === undefined || isString(value["nodeName"])) &&
    (value["beforeYaml"] === undefined || isString(value["beforeYaml"])) &&
    (value["afterYaml"] === undefined || isString(value["afterYaml"]))
  );
}
function isPolicy(value: unknown): value is PolicyInfo {
  return (
    isRecord(value) &&
    isString(value["name"]) &&
    isString(value["kind"]) &&
    isCount(value["rules"]) &&
    listOf(value["actions"], isAction) &&
    listOf(value["types"], isRuleType)
  );
}

function scoreMatches(evaluation: Obj, resources: ResourceResult[]): boolean {
  const score = evaluation["score"];
  if (!isRecord(score)) return false;
  const count: Record<Outcome, number> = {
    blocked: 0,
    audited: 0,
    warned: 0,
    passed: 0,
    unknown: 0,
    unmatched: 0,
  };
  let unevaluated = 0;
  for (const resource of resources) {
    count[resource.outcome] += 1;
    unevaluated += resource.unevaluated;
  }
  if (
    evaluation["unevaluatedRules"] !== unevaluated ||
    (evaluation["complete"] === true && unevaluated > 0)
  )
    return false;
  const judged = count.passed + count.blocked + count.audited + count.warned;
  const value = judged ? Math.round((100 * count.passed) / judged) : null;
  return (
    score["total"] === resources.length &&
    score["inScope"] === judged + count.unknown &&
    score["passed"] === count.passed &&
    score["blocked"] === count.blocked &&
    score["audited"] === count.audited &&
    score["warned"] === count.warned &&
    score["unknown"] === count.unknown &&
    score["value"] === value
  );
}
function isEvaluation(value: unknown): value is Evaluation {
  if (
    !isRecord(value) ||
    (value["operation"] !== "CREATE" && value["operation"] !== "UPDATE") ||
    typeof value["complete"] !== "boolean" ||
    !isCount(value["skippedResourceInputs"]) ||
    (value["complete"] && value["skippedResourceInputs"] > 0) ||
    !listOf(value["resources"], isResource) ||
    !listOf(value["policies"], isPolicy) ||
    !listOf(value["warnings"], isMessage)
  )
    return false;
  return scoreMatches(value, value["resources"]);
}

/** Verify the cloned wire data in place before publishing any editor or results state. */
export function isSaveEvaluationOutput(value: unknown): value is EngineOutput {
  if (!isRecord(value)) return false;
  if (value["ok"] === true) return isEvaluation(value["evaluation"]);
  return (
    value["ok"] === false && listOf(value["errors"], isEngineError) && value["errors"].length > 0
  );
}
