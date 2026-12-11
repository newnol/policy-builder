import { celError, celEval, kyvernoCelInputError } from "./cel";
import { isObj } from "./pattern";

const str = (value: unknown, fallback = "") => typeof value === "string" ? value : fallback;

const versions = new Set(["policies.kyverno.io/v1", "policies.kyverno.io/v1beta1", "policies.kyverno.io/v1alpha1"]);
type Obj = Record<string, unknown>;
const fields = new Set(["policyRefs", "images", "allowedValues", "matchConditions", "reportResult", "properties"]);

export const isCelException = (o: Obj): boolean =>
  o["kind"] === "PolicyException" && str(o["apiVersion"]).startsWith("policies.kyverno.io/");

type ApplicableException = { id: string; allowedValues: string[]; allowedImages: string[]; asPass: boolean };
type ExceptionProblem = { issue: string };

const isNonEmptyString = (value: unknown): value is string => typeof value === "string" && !!value;
const isReference = (ref: unknown): ref is Obj =>
  isObj(ref) && isNonEmptyString(ref["kind"]) && isNonEmptyString(ref["name"]);
const isCondition = (condition: unknown): condition is { name: string; expression: string } =>
  isObj(condition) && isNonEmptyString(condition["name"]) && isNonEmptyString(condition["expression"]) &&
  Object.keys(condition).every(key => key === "name" || key === "expression");
const listInput = (value: unknown): unknown => value === undefined ? [] : value;

function conditionValue(expression: string, ctx: Obj, namespaceUnverified: boolean): unknown {
  const caller = isObj(ctx["request"]) && ctx["request"]["userInfo"] !== undefined;
  const missingInput = kyvernoCelInputError(expression, caller, !namespaceUnverified && "namespaceObject" in ctx);
  if (missingInput) {
    const reason = namespaceUnverified && missingInput.startsWith("namespaceObject:")
      ? "missing or ambiguous Namespace snapshot"
      : missingInput;
    throw new Error(reason);
  }
  return celEval(expression, ctx, true);
}

function checkConditions(input: unknown, ctx: Obj, namespaceUnverified: boolean): boolean | string {
  const conditions = listInput(input);
  if (!Array.isArray(conditions) || !conditions.every(isCondition)) return "invalid matchConditions";
  let issue: string | undefined;
  for (const { expression } of conditions) {
    try {
      const value = conditionValue(expression, ctx, namespaceUnverified);
      if (value === false) return false;
      if (value !== true) issue ??= "non-boolean match condition";
    } catch (error) { issue ??= celError(error); }
  }
  return issue ?? true;
}

function readGrant(spec: Obj, id: string): ApplicableException | string {
  const report = spec["reportResult"];
  if (Object.keys(spec).some(field => !fields.has(field)) ||
      (report !== undefined && report !== "skip" && report !== "pass")) return "unsupported spec or reportResult";
  const allowedValues = listInput(spec["allowedValues"]);
  const allowedImages = listInput(spec["images"]);
  if (!Array.isArray(allowedValues) || !Array.isArray(allowedImages) ||
      !allowedValues.every(isNonEmptyString) || !allowedImages.every(isNonEmptyString))
    return "invalid allowedValues or images";
  return { id, allowedValues, allowedImages, asPass: report === "pass" };
}

function matchException(
  exception: Obj, policyKind: string, policyName: string, ctx: Obj, namespaceUnverified: boolean,
): ApplicableException | ExceptionProblem | null {
  const spec = isObj(exception["spec"]) ? exception["spec"] : {};
  const meta = isObj(exception["metadata"]) ? exception["metadata"] : {};
  const id = `${str(meta["namespace"], "default")}/${str(meta["name"])}`;
  const uncertainty = (reason: string): ExceptionProblem => ({ issue: `CEL PolicyException ${id}: ${reason}` });
  const refs = spec["policyRefs"];
  if (!Array.isArray(refs) || !refs.length || !refs.every(isReference)) return uncertainty("invalid policyRefs");
  if (!refs.some(ref => ref["kind"] === policyKind && ref["name"] === policyName)) return null;
  if (!versions.has(str(exception["apiVersion"])) || id.endsWith("/") ||
      refs.some(ref => Object.keys(ref).some(key => key !== "kind" && key !== "name")))
    return uncertainty("unsupported API version, metadata or policy reference");
  const condition = checkConditions(spec["matchConditions"], ctx, namespaceUnverified);
  if (condition === false) return null;
  if (typeof condition === "string") return uncertainty(condition);
  const grant = readGrant(spec, id);
  return typeof grant === "string" ? uncertainty(grant) : grant;
}

export function resolveCelExceptions(
  exceptions: Obj[], policyKind: string, policyName: string, ctx: Obj, namespaceUnverified: boolean,
): { allowedValues: string[]; allowedImages: string[]; skip?: string; asPass?: boolean; issue?: string } {
  const matched = new Map<string, ApplicableException>();
  let issue: string | undefined;
  for (const exception of exceptions) {
    const grant = matchException(exception, policyKind, policyName, ctx, namespaceUnverified);
    if (!grant) continue;
    if ("issue" in grant) issue ??= grant.issue;
    else if (matched.has(grant.id)) issue ??= `CEL PolicyException ${grant.id}: duplicate exception identity`;
    else matched.set(grant.id, grant);
  }
  const grants = [...matched.values()];
  const bypass = grants.some(grant => !grant.allowedValues.length && !grant.allowedImages.length);
  return {
    allowedValues: [...new Set(grants.flatMap(grant => grant.allowedValues))],
    allowedImages: [...new Set(grants.flatMap(grant => grant.allowedImages))],
    ...(bypass ? {
      skip: [...matched.keys()].sort((a, b) => a.localeCompare(b)).join(", "),
      asPass: grants.every(grant => grant.asPass),
    } : {}),
    ...(issue === undefined ? {} : { issue }),
  };
}
