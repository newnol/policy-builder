import { bindingSpec, gvr, isNativePolicy, nativeMatch, nativeNamespace, resolveParams } from "./admission-attachments";
import { celError, celEval, isCelLiteralFalse, nativeCelInputError } from "./cel";
import { celChecks, celContext, evaluateKyvernoCel } from "./cel-evaluation";
import { resolveCelExceptions } from "./cel-exceptions";
import {
  dig,
  type Env,
  type FilterMatch,
  groupOf,
  invalidSelectorAt,
  kindOf,
  l,
  labelsOf,
  list,
  matchKyvernoNamespace,
  nameOf,
  plural,
  podView,
  type RunOut,
  same,
  str,
  strings,
  type Unit,
  unsupported,
} from "./engine-shared";
import { namespaceInputIndeterminate } from "./namespace-context";
import { invalidSelectorExpression, isObj, matchSelector } from "./pattern";
import { OfflineResourceList } from "./resource-list-context";
import type { Action, Obj } from "./types";

export const CEL_KINDS = ["ValidatingPolicy", "NamespacedValidatingPolicy"];

function resourceRuleMatches(rule: unknown, o: Obj, env: Env, exact: boolean): FilterMatch {
  if (!isObj(rule)) return false;
  const info = gvr(o["apiVersion"], o["kind"], env.paramDocs);
  const resources = strings(rule["resources"]);
  const mine = info?.[0] ?? plural(kindOf(o));
  // The simulated request is for the root resource, not pods/status or pods/*.
  if (resources.length && !resources.some((r) => r === "*" || r === "*/*" || r === mine)) return false;
  const ops = strings(rule["operations"]);
  if (ops.length && !ops.includes("*") && !ops.includes(env.admission.operation)) return false;
  const names = strings(rule["resourceNames"]);
  if (names.length && !names.includes(nameOf(o))) return false;
  const scope = rule["scope"];
  if (scope !== undefined && scope !== "*") {
    if (scope !== "Namespaced" && scope !== "Cluster") return "resourceRules.scope";
    if (info && scope !== (info[1] ? "Cluster" : "Namespaced")) return false;
  }
  const groups = strings(rule["apiGroups"]);
  const versions = strings(rule["apiVersions"]);
  const version = str(o["apiVersion"]).split("/").pop() ?? "";
  if ((groups.length && !groups.includes("*") && !groups.includes(groupOf(o))) ||
      (versions.length && !versions.includes("*") && !versions.includes(version))) {
    return exact ? false : "matchPolicy: Equivalent (API conversion)";
  }
  return !info && scope !== undefined && scope !== "*" ? "resourceRules.scope: resource discovery" : true;
}

function constraintsMatch(mc: unknown, o: Obj, ns: string, env: Env, ignoreInvalidSelectors = false): FilterMatch {
  if (!isObj(mc)) return true;
  const exact = mc["matchPolicy"] === "Exact";
  const rules = list(mc["resourceRules"]);
  const includes = rules.map((r) => resourceRuleMatches(r, o, env, exact));
  const excludes = list(mc["excludeResourceRules"]).map((r) => resourceRuleMatches(r, o, env, exact));
  const unknown = (x: FilterMatch): x is string => typeof x === "string";
  if ((rules.length && includes.every((match) => match === false)) || excludes.includes(true)) return false;
  const objectSelector = mc["objectSelector"];
  if (objectSelector !== undefined && !(ignoreInvalidSelectors && invalidSelectorExpression(objectSelector) !== null) &&
      !matchSelector(objectSelector, labelsOf(o)) &&
      !(env.admission.operation === "UPDATE" && matchSelector(objectSelector, labelsOf(env.admission.oldObject)))) return false;
  const namespaceSelector = mc["namespaceSelector"];
  const namespaceMatch = namespaceSelector === undefined ? true : matchKyvernoNamespace(namespaceSelector, o, ns, env, ignoreInvalidSelectors, true);
  if (namespaceMatch === false) return false;
  return (!includes.includes(true) ? includes.find(unknown) : undefined) ?? excludes.find(unknown) ?? namespaceMatch;
}

/** Only settle unknown Namespace inputs with a condition independent of all CEL data. */
function hasLiteralFalseCondition(conditions: unknown): boolean {
  return list(conditions).some((condition) =>
    isObj(condition) && typeof condition["expression"] === "string" &&
    isCelLiteralFalse(condition["expression"]));
}

function nativeCelValidationError(spec: Obj): string | null | undefined {
  return [...list(spec["matchConditions"]), ...list(spec["variables"]), ...list(spec["validations"])]
    .map((node) => {
      if (!isObj(node) || typeof node["expression"] !== "string") return "native CEL expression";
      const error = nativeCelInputError(node["expression"]);
      if (error || node["messageExpression"] === undefined) return error;
      return typeof node["messageExpression"] === "string"
        ? nativeCelInputError(node["messageExpression"])
        : "native CEL messageExpression";
    })
    .find((error) => error !== null);
}

function runNativePolicy(
  spec: Obj,
  binding: Obj,
  action: Action | null,
  nativeInputError: string | null | undefined,
  obj: Obj,
  ns: string,
  env: Env,
): RunOut | null {
  const constraints = spec["matchConstraints"];
  const bs = bindingSpec(binding);
  const requestNamespace = nativeNamespace(obj, env.paramDocs);
  const policyScope = nativeMatch(constraints, obj, ns, env.nsLabels, env.paramDocs);
  const bindingScope = nativeMatch(bs["matchResources"], obj, ns, env.nsLabels, env.paramDocs);
  if (policyScope === false || bindingScope === false) return null;
  if (typeof policyScope === "string" || typeof bindingScope === "string") {
    if (action && [policyScope, bindingScope].every((scope) => scope === true || namespaceInputIndeterminate(scope)) &&
        hasLiteralFalseCondition(spec["matchConditions"])) return null;
    if (typeof policyScope === "string") return unsupported(`matchConstraints.${policyScope}`);
    if (typeof bindingScope === "string") return unsupported(`binding.matchResources.${bindingScope}`);
  }
  if (!isObj(constraints) || !Array.isArray(constraints["resourceRules"]) || !constraints["resourceRules"].length ||
      !nameOf(binding) || !Array.isArray(spec["validations"]) || !spec["validations"].length ||
      spec["validations"].some((v) => !isObj(v) || typeof v["expression"] !== "string")) return unsupported("ValidatingAdmissionPolicy / Binding spec");
  if (!action) return unsupported("binding.validationActions");
  if (requestNamespace === null) return unsupported("request.namespace: resource discovery");
  if (["variables", "matchConditions"].some((k) => spec[k] !== undefined && !Array.isArray(spec[k]))) return unsupported("native CEL lists");
  if (nativeInputError) return unsupported(nativeInputError);
  const params = resolveParams(spec["paramKind"], bs["paramRef"], requestNamespace, env.paramDocs);
  if (typeof params === "string") return unsupported(params);
  const checks: RunOut[] = [];
  for (const param of params) {
    const ctx = celContext(obj, requestNamespace, env);
    // Do not manufacture identity/namespace data even for indirect (e.g. bracket) CEL access.
    const request = ctx["request"] as Obj;
    delete request["userInfo"];
    delete ctx["namespaceObject"];
    if (spec["paramKind"] !== undefined) ctx["params"] = param;
    let conditionError: string | undefined;
    let skipped = false;
    for (const condition of list(spec["matchConditions"]).filter(isObj)) {
      try {
        const match = celEval(str(condition["expression"]), ctx);
        // A definitive false skips the policy even if another condition errored.
        if (match === false) {
          skipped = true;
          break;
        }
        if (match !== true) conditionError ??= "expected boolean";
      } catch (e) {
        conditionError ??= celError(e);
      }
    }
    if (skipped) continue;
    if (conditionError !== undefined) return unsupported(`matchConditions: ${conditionError}`);
    checks.push(celChecks(list(spec["validations"]), list(spec["variables"]), ctx, ""));
  }
  return checks.find((r) => r.status === "error") ?? checks.find((r) => r.status === "fail") ?? checks[0] ?? null;
}

function runKyvernoCelPolicy(
  doc: Obj,
  spec: Obj,
  policy: string,
  autogen: string[],
  selectorIssue: string | null,
  obj: Obj,
  ns: string,
  env: Env,
): RunOut | null {
  const constraints = spec["matchConstraints"];
  const ignoreInvalidSelectors = selectorIssue !== null;
  let o = obj;
  let matched = constraintsMatch(constraints, obj, ns, env, ignoreInvalidSelectors);
  if (matched === false && autogen.includes(plural(kindOf(obj)))) {
    if (env.admission.operation === "UPDATE") return unsupported("Kyverno CEL controller autogen for UPDATE");
    const view = podView(obj);
    if (view) {
      o = view;
      matched = constraintsMatch(constraints, o, ns, env, ignoreInvalidSelectors);
    }
  }
  if (matched === false) return null;
  if (selectorIssue) return unsupported(`matchConstraints.${selectorIssue}`);
  if (typeof matched === "string")
    return namespaceInputIndeterminate(matched) && hasLiteralFalseCondition(spec["matchConditions"])
      ? null : unsupported(`matchConstraints.${matched}`);

  const ctx = celContext(o, ns, env);
  if (env.admission.operation === "CREATE" && kindOf(doc) === "ValidatingPolicy") ctx["resource"] = new OfflineResourceList(env.resourceLists, ns);
  let conditionError: string | undefined;
  for (const c of list(spec["matchConditions"])) {
    if (!isObj(c)) continue;
    try {
      const match = evaluateKyvernoCel(str(c["expression"]), ctx);
      // A false condition skips the policy even if an earlier condition errored.
      if (match === false) return null;
      if (match !== true) conditionError ??= "expected boolean";
    } catch (e) {
      conditionError ??= celError(e);
    }
  }
  if (conditionError !== undefined) return {
    status: "error",
    message: l(`matchConditions lỗi: ${conditionError}`, `matchConditions failed: ${conditionError}`),
  };
  const exceptions = resolveCelExceptions(env.celExceptions, kindOf(doc), policy, ctx,
    !!ns && kindOf(o) !== "Namespace" && env.nsLabels.get(ns)?.size !== 1);
  if (exceptions.issue) return unsupported(exceptions.issue);
  if (exceptions.skip) return {
    status: exceptions.asPass ? "pass" : "skipped",
    message: same(`Skipped by CEL PolicyException ${exceptions.skip}.`),
  };
  ctx["exceptions"] = { allowedValues: exceptions.allowedValues, allowedImages: exceptions.allowedImages };
  return celChecks(list(spec["validations"]), list(spec["variables"]), ctx, "", true, evaluateKyvernoCel);
}

export function unitFromCelPolicy(doc: Obj, binding?: Obj, boundAction?: Action): Unit {
  const policy = nameOf(doc) || "policy";
  const spec = isObj(doc["spec"]) ? doc["spec"] : {};
  const native = isNativePolicy(doc);
  const nativeInputError = native && binding ? nativeCelValidationError(spec) : null;
  const actions = strings(spec["validationActions"]).map((a) => a.toLowerCase());
  const action: Action | null = native ? boundAction ?? null :
    !actions.length || actions.includes("deny") ? "Enforce" : actions.includes("audit") ? "Audit" : "Warn";
  const home = kindOf(doc).startsWith("Namespaced") ? str(dig(doc, "metadata", "namespace"), "default") : null;
  const autogen = strings(dig(spec, "autogen", "podControllers", "controllers"));
  const selectorIssue = invalidSelectorAt(spec["matchConstraints"], ["namespaceSelector", "objectSelector"]);
  return {
    supportsUpdate: kindOf(doc) === "ValidatingPolicy" || kindOf(doc) === "NamespacedValidatingPolicy",
    policy,
    rule: binding ? nameOf(binding) || "?" : policy,
    type: "validate",
    action,
    run: (obj, ns, env) => {
      if (home !== null && ns !== home) return null;
      if (native && binding) return runNativePolicy(spec, binding, action, nativeInputError, obj, ns, env);
      return runKyvernoCelPolicy(doc, spec, policy, autogen, selectorIssue, obj, ns, env);
    },
  };
}
