import { celError, celEval, kyvernoCelInputError, usesCelIdentifier } from "./cel";
import { isObj } from "./pattern";

const str = (value: unknown, fallback = "") => typeof value === "string" ? value : fallback;

const versions = new Set(["policies.kyverno.io/v1", "policies.kyverno.io/v1beta1", "policies.kyverno.io/v1alpha1"]);
type Obj = Record<string, unknown>;
const fields = new Set(["policyRefs", "images", "allowedValues", "matchConditions", "reportResult", "properties"]);

export const isCelException = (o: Obj): boolean =>
  o["kind"] === "PolicyException" && str(o["apiVersion"]).startsWith("policies.kyverno.io/");

export function resolveCelExceptions(
  exceptions: Obj[], policyKind: string, policyName: string, ctx: Obj, namespaceUnverified: boolean,
): { allowedValues: string[]; allowedImages: string[]; skip?: string; asPass?: boolean; issue?: string } {
  const values = new Set<string>();
  const images = new Set<string>();
  const matched = new Set<string>();
  let bypass = false;
  let reportAsPass = true;
  let issue: string | undefined;
  for (const exception of exceptions) {
    const spec = isObj(exception["spec"]) ? exception["spec"] : {};
    const refs = spec["policyRefs"];
    const meta = isObj(exception["metadata"]) ? exception["metadata"] : {};
    const id = `${str(meta["namespace"], "default")}/${str(meta["name"])}`;
    const uncertain = (reason: string) => { issue ??= `CEL PolicyException ${id}: ${reason}`; };
    if (!Array.isArray(refs) || !refs.length || !refs.every(ref =>
      isObj(ref) && typeof ref["kind"] === "string" && !!ref["kind"] && typeof ref["name"] === "string" && !!ref["name"])) {
      uncertain("invalid policyRefs");
      continue;
    }
    if (!refs.some(ref => ref["kind"] === policyKind && ref["name"] === policyName)) continue;
    if (!versions.has(str(exception["apiVersion"])) || id.endsWith("/") ||
        refs.some(ref => Object.keys(ref).some(key => key !== "kind" && key !== "name"))) {
      uncertain("unsupported API version, metadata or policy reference");
      continue;
    }
    const conditions = spec["matchConditions"] === undefined ? [] : spec["matchConditions"];
    if (!Array.isArray(conditions) || !conditions.every(c => isObj(c) && typeof c["name"] === "string" &&
        !!c["name"] && typeof c["expression"] === "string" && !!c["expression"] &&
        Object.keys(c).every(key => key === "name" || key === "expression"))) {
      uncertain("invalid matchConditions");
      continue;
    }
    let matches = true;
    let conditionError: string | undefined;
    for (const c of conditions) {
      try {
        if (namespaceUnverified && usesCelIdentifier(c["expression"], "namespaceObject")) {
          conditionError ??= "missing or ambiguous Namespace snapshot";
          continue;
        }
        const caller = isObj(ctx["request"]) && ctx["request"]["userInfo"] !== undefined;
        const missingInput = kyvernoCelInputError(c["expression"], caller, "namespaceObject" in ctx);
        if (missingInput) { conditionError ??= missingInput; continue; }
        const result = celEval(c["expression"], ctx, true);
        if (result === false) { matches = false; break; }
        if (result !== true) conditionError ??= "non-boolean match condition";
      } catch (error) { conditionError ??= celError(error); }
    }
    if (!matches) continue;
    if (conditionError) { uncertain(conditionError); continue; }
    if (Object.keys(spec).some(field => !fields.has(field)) ||
        (spec["reportResult"] !== undefined && spec["reportResult"] !== "skip" && spec["reportResult"] !== "pass")) {
      uncertain("unsupported spec or reportResult");
      continue;
    }
    const allowedValues = spec["allowedValues"] === undefined ? [] : spec["allowedValues"];
    const allowedImages = spec["images"] === undefined ? [] : spec["images"];
    if (!Array.isArray(allowedValues) || !Array.isArray(allowedImages) ||
      ![...allowedValues, ...allowedImages].every(value => typeof value === "string" && !!value)) {
      uncertain("invalid allowedValues or images");
      continue;
    }
    if (matched.has(id)) {
      uncertain("duplicate exception identity");
      continue;
    }
    matched.add(id);
    bypass ||= !allowedValues.length && !allowedImages.length;
    reportAsPass &&= spec["reportResult"] === "pass";
    for (const value of allowedValues) values.add(value);
    for (const image of allowedImages) images.add(image);
  }
  return { allowedValues: [...values], allowedImages: [...images], ...(bypass ? { skip: [...matched].sort().join(", "), asPass: reportAsPass } : {}), ...(issue === undefined ? {} : { issue }) };
}
