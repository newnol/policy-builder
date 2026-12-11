import { readAdmissionInput, type AdmissionInput } from "./admission-input";
import { OfflineResourceList, parseResourceLists } from "./resource-list-context";
import { isMap, isScalar, isSeq, LineCounter, parseAllDocuments, stringify } from "yaml";
import { attachmentProblem, gvr, nativeNamespace, bindingActions, bindingSpec, exceptionFor, isBinding, isException, isNativePolicy, nativeMatch, resolveParams, selectorProblem } from "./admission-attachments";
import { celError, celEval, isCelLiteralFalse, nativeCelInputError, kyvernoCelInputError, usesCelIdentifier } from "./cel";
import { isCelException, resolveCelExceptions } from "./cel-exceptions";
import { NAMESPACE_NAME, namespaceInputIndeterminate, namespaceLabelMatch, rememberNamespace, type NamespaceSnapshots } from "./namespace-context";
import { evaluateLiteralConditions, matchedDenyMessages } from "./deny-conditions";
import { prepareStaticRule, staticInputs, substituteStatic, UNRESOLVED, type StaticInputs } from "./static-context";
import { evaluatePodSecurity } from "./pod-security";
import { classicContainerGlobal, glob, invalidSelectorExpression, isObj, matchPattern, matchSelector, unsupportedValidationPattern, strategicMerge, type MergeChange } from "./pattern";
import type {
  Action,
  EngineError,
  EngineInput,
  EngineOutput,
  GenItem,
  L,
  Obj,
  Outcome,
  PolicyInfo,
  ResourceResult,
  RuleResult,
  RuleStatus,
  RuleType,
  Score,
  Source,
} from "./types";

const l = (vi: string, en: string): L => ({ vi, en });
const same = (text: string): L => ({ vi: text, en: text });
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const hasNonemptyField = (v: unknown): boolean => v !== undefined && (!Array.isArray(v) || v.length > 0);

function dig(o: unknown, ...keys: string[]): unknown {
  let cur = o;
  for (const k of keys) {
    if (!isObj(cur)) return undefined;
    cur = cur[k];
  }
  return cur;
}
const str = (v: unknown, fallback = ""): string => (typeof v === "string" && v !== "" ? v : fallback);

/** Kyverno's admission order: mutate, verifyImages, validate, then generate once admitted. */
export const STAGE_ORDER: RuleType[] = ["mutate", "verifyImages", "validate", "generate"];

const CLUSTER_SCOPED = new Set([
  "Namespace",
  "Node",
  "ClusterRole",
  "ClusterRoleBinding",
  "PersistentVolume",
  "StorageClass",
  "CustomResourceDefinition",
]);
const CONTROLLERS = ["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job", "ReplicationController"];
const PLURALS: Record<string, string> = { Ingress: "ingresses", NetworkPolicy: "networkpolicies", Endpoints: "endpoints" };

export function plural(kind: string): string {
  const known = PLURALS[kind];
  if (known) return known;
  const k = kind.toLowerCase();
  if (k.endsWith("s")) return `${k}es`;
  if (/[^aeiou]y$/.test(k)) return `${k.slice(0, -1)}ies`;
  return `${k}s`;
}

const labelsOf = (o: Obj): Record<string, string> => {
  const out: Record<string, string> = {};
  const raw = dig(o, "metadata", "labels");
  if (isObj(raw)) for (const [k, v] of Object.entries(raw)) out[k] = String(v);
  return out;
};
const kindOf = (o: Obj) => str(o["kind"]);
const nameOf = (o: Obj) => str(dig(o, "metadata", "name"));
const groupOf = (o: Obj) => {
  const v = str(o["apiVersion"], "v1");
  return v.includes("/") ? (v.split("/")[0] ?? "") : "";
};

/** A controller's pod template as a Pod, so Pod rules can be applied the way Kyverno autogen does. */
function podView(o: Obj): Obj | null {
  const kind = kindOf(o);
  const tpl = CONTROLLERS.includes(kind)
    ? dig(o, "spec", "template")
    : kind === "CronJob"
      ? dig(o, "spec", "jobTemplate", "spec", "template")
      : null;
  if (!isObj(tpl)) return null;
  const meta = isObj(tpl["metadata"]) ? tpl["metadata"] : {};
  return {
    apiVersion: "v1",
    kind: "Pod",
    metadata: { ...meta, name: nameOf(o), namespace: dig(o, "metadata", "namespace") },
    spec: tpl["spec"],
  };
}

function imagesOf(o: Obj): string[] {
  const pod = kindOf(o) === "Pod" ? o : podView(o);
  if (!pod) return [];
  return ["containers", "initContainers", "ephemeralContainers"].flatMap((key) =>
    list(dig(pod, "spec", key)).flatMap((c) => (isObj(c) && typeof c["image"] === "string" ? [c["image"]] : [])),
  );
}

interface Env {
  admission: AdmissionInput;
  staticInputs: StaticInputs;
  nsLabels: NamespaceSnapshots;
  signed: string[];
  exceptions: Obj[];
  celExceptions: Obj[];
  paramDocs: Obj[];
  resourceLists: ReturnType<typeof parseResourceLists>;
}

interface RunOut {
  status: RuleStatus;
  message: L;
  changes?: MergeChange[];
  evidence?: RuleResult["evidence"];
  obj?: Obj;
  generated?: GenItem[];
}

interface Unit {
  supportsUpdate?: boolean;
  policy: string;
  rule: string;
  type: RuleType;
  action: Action | null;
  /** Null when the rule does not apply to this resource. */
  run: (obj: Obj, ns: string, env: Env) => RunOut | null;
}

function matchKyvernoNamespace(selector: unknown, o: Obj, ns: string, env: Env, ignoreInvalid: boolean, clusterMatch: boolean): FilterMatch {
  const invalid = selectorProblem(selector, true);
  if (invalid || !isObj(selector)) return ignoreInvalid ? true : `namespaceSelector.${invalid ?? "labelSelector"}`;
  if (kindOf(o) === "Namespace")
    return matchSelector(selector, { ...labelsOf(o), [NAMESPACE_NAME]: nameOf(o) });
  if (!ns) return clusterMatch;
  const result = namespaceLabelMatch(selector, ns, env.nsLabels.get(ns));
  return typeof result === "string" ? `namespaceSelector: ${result}` : result;
}

// ---------- kyverno.io ClusterPolicy / Policy ----------

function kindMatches(spec: string, o: Obj): boolean {
  const parts = spec.split("/");
  if (parts.length === 1) return glob(spec, kindOf(o));
  const version = str(o["apiVersion"]).split("/").pop() ?? "";
  const isVersion = (part: string) => /^v\d/.test(part) || part === "*";
  const [a = "", b = "", c = ""] = parts;
  if (parts.length === 2) return isVersion(a) && glob(a, version) && glob(b, kindOf(o));
  if (parts.length === 3) return isVersion(b) && glob(a, groupOf(o)) && glob(b, version) && glob(c, kindOf(o));
  return false;
}

function matchesResourceIdentity(r: Obj, o: Obj, ns: string): boolean {
  const kinds = strings(r["kinds"]);
  if (kinds.length && !kinds.some((k) => kindMatches(k, o))) return false;
  const names = [...strings(r["names"]), ...(typeof r["name"] === "string" ? [r["name"]] : [])];
  if (names.length && !names.some((n) => glob(n, nameOf(o)))) return false;
  const where = kindOf(o) === "Namespace" ? nameOf(o) : ns;
  const namespaces = strings(r["namespaces"]);
  if (namespaces.length && !namespaces.some((n) => glob(n, where))) return false;
  const ops = strings(r["operations"]);
  return !ops.length || ops.includes("CREATE");
}

function matchesAnnotations(expected: unknown, actual: unknown): boolean {
  if (!isObj(expected)) return true;
  return Object.entries(expected).every(([key, pattern]) => {
    const value = isObj(actual) ? actual[key] : undefined;
    return value !== undefined && glob(String(pattern), String(value));
  });
}

function filterMatches(filter: unknown, o: Obj, ns: string, env: Env, forExclude: boolean, ignoreInvalidSelectors = false): FilterMatch {
  if (!isObj(filter)) return false;
  const resources = filter["resources"];
  if (!isObj(resources)) return !forExclude || userFilterField(filter) !== undefined;
  if (!matchesResourceIdentity(resources, o, ns)) return false;
  const selector = resources["selector"];
  const skipInvalid = ignoreInvalidSelectors && invalidSelectorExpression(selector) !== null;
  if (selector !== undefined && !skipInvalid && !matchSelector(selector, labelsOf(o))) return false;
  if (!matchesAnnotations(resources["annotations"], dig(o, "metadata", "annotations"))) return false;

  const namespaceSelector = resources["namespaceSelector"];
  return namespaceSelector === undefined ? true : matchKyvernoNamespace(namespaceSelector, o, ns, env, ignoreInvalidSelectors, false);
}

const USER_FILTER_FIELDS = ["subjects", "roles", "clusterRoles"] as const;

function userFilterField(filter: Obj): string | undefined {
  return USER_FILTER_FIELDS.find((field) => hasNonemptyField(filter[field]));
}

/** An input resource can be in scope, out of scope, or depend on an unknown caller. */
type FilterMatch = boolean | string;

function blockMatch(
  block: unknown,
  o: Obj,
  ns: string,
  env: Env,
  forExclude: boolean,
  ignoreInvalidSelectors = false,
): FilterMatch {
  if (!isObj(block)) return !forExclude;
  const matches = (filter: unknown): FilterMatch => {
    if (!isObj(filter)) return false;
    const result = filterMatches(filter, o, ns, env, forExclude, ignoreInvalidSelectors);
    return result === true ? (userFilterField(filter) ?? true) : result;
  };
  const any = Array.isArray(block["any"]) ? block["any"] : null;
  const all = Array.isArray(block["all"]) ? block["all"] : null;
  const filters = any ?? all;
  if (filters) {
    // Any can be settled by one definite match, all by one definite non-match.
    const decisive = any !== null;
    let uncertain: string | undefined;
    for (const filter of filters) {
      const result = matches(filter);
      if (result === decisive) return decisive;
      if (typeof result === "string") uncertain ??= result;
    }
    return uncertain ?? !decisive;
  }
  return matches(block);
}

function invalidSelectorAt(container: unknown, keys: string[]): string | null {
  for (const key of keys) {
    const issue = invalidSelectorExpression(dig(container, key));
    if (issue) return `${key}.${issue}`;
  }
  return null;
}

function invalidBlockSelector(block: unknown): string | null {
  if (!isObj(block)) return null;
  let filters: unknown[] = [block];
  if (Array.isArray(block["any"])) filters = block["any"];
  else if (Array.isArray(block["all"])) filters = block["all"];
  for (const filter of filters) {
    const issue = invalidSelectorAt(dig(filter, "resources"), ["selector", "namespaceSelector"]);
    if (issue) return issue;
  }
  return null;
}

const toAction = (v: unknown): Action => {
  const s = String(v).toLowerCase();
  return s === "enforce" ? "Enforce" : s === "warn" ? "Warn" : "Audit";
};

const SECRET_FIELDS = new Set(["data", "stringData"]);
const redactSecrets = (o: Obj, secret: boolean): Obj => {
  if (!secret) return o;
  const copy = { ...o };
  for (const key of SECRET_FIELDS) delete copy[key];
  return copy;
};

/** Keep a single, paths-only indicator for each changed Secret payload field. */
function describeChanges(changes: MergeChange[], secret: boolean): string[] {
  const redacted = new Set<string>();
  return changes.flatMap(({ path, rootKey, value }) => {
    if (secret && rootKey !== undefined && SECRET_FIELDS.has(rootKey)) {
      if (redacted.has(rootKey)) return [];
      redacted.add(rootKey);
      return [rootKey];
    }
    return [`${path}: ${JSON.stringify(value)}`];
  });
}
const unsupported = (what: string): RunOut => ({
  status: "error",
  message: l(`Chưa mô phỏng được: ${what}.`, `Not simulated yet: ${what}.`),
});
const PASS = l("Đạt.", "Passed.");

function setCelVariables(
  variables: unknown[], ctx: Obj, lazyVariables: boolean, evaluateExpression: typeof celEval,
): void {
  const vars: Obj = {};
  ctx["variables"] = vars;
  let evaluating = variables.length;
  for (const [index, v] of variables.entries()) {
    if (!isObj(v)) continue;
    const name = str(v["name"]);
    const evaluate = () => evaluateExpression(str(v["expression"]), ctx);
    if (!lazyVariables) {
      vars[name] = evaluate();
      continue;
    }
    // Kyverno resolves variables only when referenced, using declarations above them.
    let cached: { value: unknown } | undefined;
    Object.defineProperty(vars, name, {
      enumerable: true,
      get() {
        if (index >= evaluating) throw new Error(`Variable referenced before declaration: ${name}`);
        if (cached) return cached.value;
        const previous = evaluating;
        evaluating = index;
        try {
          cached = { value: evaluate() };
          return cached.value;
        } finally {
          evaluating = previous;
        }
      },
    });
  }
}

function celDiagnostic(
  v: Obj, expr: string, fallback: string, ctx: Obj, evaluateExpression: typeof celEval,
): string {
  let message = str(v["message"], fallback || `failed expression: ${expr}`);
  if (typeof v["messageExpression"] === "string") {
    try {
      const dynamic = evaluateExpression(v["messageExpression"], ctx);
      if (typeof dynamic === "string" && dynamic.trim() && !/[\r\n]/.test(dynamic)) message = dynamic;
    } catch {
      // A broken diagnostic must not alter the validation verdict.
    }
  }
  return message;
}

function celChecks(
  validations: unknown[],
  variables: unknown[],
  ctx: Record<string, unknown>,
  fallback: string,
  lazyVariables = false,
  evaluateExpression = celEval,
): RunOut {
  try {
    setCelVariables(variables, ctx, lazyVariables, evaluateExpression);
    for (const [validationIndex, v] of validations.entries()) {
      if (!isObj(v)) continue;
      const expr = str(v["expression"]);
      const verdict = evaluateExpression(expr, ctx);
      if (typeof verdict !== "boolean") throw new Error("Expected a boolean CEL validation result");
      if (verdict) continue;
      const message = celDiagnostic(v, expr, fallback, ctx, evaluateExpression);
      const paramName = isObj(ctx["params"]) ? nameOf(ctx["params"]) : "";
      return {
        status: "fail",
        message: same(message),
        evidence: { kind: "cel", validationIndex, expression: expr, ...(paramName && { paramName }) },
      };
    }
    return { status: "pass", message: PASS };
  } catch (e) {
    return {
      status: "error",
      message: l(`Không đánh giá được biểu thức CEL: ${celError(e)}`, `Could not evaluate the CEL expression: ${celError(e)}`),
    };
  }
}

const celContext = (o: Obj, ns: string, env: Env): Record<string, unknown> => {
  const snapshots = env.paramDocs.filter(d => d["apiVersion"] === "v1" && kindOf(d) === "Namespace" && nameOf(d) === ns);
  const unique = new Set(snapshots.map(d => JSON.stringify(d)));
  const snapshot = unique.size === 1 ? snapshots[0] : undefined;
  const namespaceObject = !ns || kindOf(o) === "Namespace" ? null : snapshot;
  return {
    object: o,
    oldObject: env.admission.operation === "UPDATE" ? env.admission.oldObject : null,
    request: {
      operation: env.admission.operation,
      name: nameOf(o),
      namespace: ns,
      dryRun: false,
      kind: { group: groupOf(o), version: str(o["apiVersion"], "v1").split("/").pop(), kind: kindOf(o) },
      ...(env.staticInputs.userInfo ? { userInfo: env.staticInputs.userInfo } : {}),
    },
    ...(namespaceObject !== undefined ? { namespaceObject } : {}),
  };
};

function evaluateKyvernoCel(expression: string, ctx: Record<string, unknown>, allowOfflineHelpers = true): unknown {
  const issue = kyvernoCelInputError(expression, (ctx["request"] as Obj)["userInfo"] !== undefined, "namespaceObject" in ctx);
  if (issue) throw new Error(issue);
  return celEval(expression, ctx, allowOfflineHelpers);
}

function invalidRuleSelector(rule: Obj): string | null {
  for (const key of ["match", "exclude"]) {
    const issue = invalidBlockSelector(rule[key]);
    if (issue) return `${key}.${issue}`;
  }
  return null;
}

// Kyverno v1.19.1 computes classic autogen eligibility over the whole policy,
// not independently per rule. Namespace selectors do not disable autogen.
function classicAutogenEligible(rules: unknown[]): boolean {
  let needed = false;
  for (const rule of rules) {
    if (!isObj(rule)) continue;
    const mutate = rule["mutate"];
    if (isObj(rule["generate"]) ||
        (isObj(mutate) && (str(mutate["patchesJson6902"]) !== "" ||
          list(mutate["foreach"]).some((item) => isObj(item) && str(item["patchesJson6902"]) !== "")))) return false;
    for (const key of ["match", "exclude"]) {
      const block = rule[key];
      if (!isObj(block)) continue;
      for (const filter of [block, ...list(block["any"]), ...list(block["all"])]) {
        if (!isObj(filter) || !isObj(filter["resources"])) continue;
        const resources = filter["resources"];
        const kinds = strings(resources["kinds"]);
        if (str(resources["name"]) !== "" || list(resources["names"]).length > 0 ||
            resources["selector"] != null || resources["annotations"] != null ||
            (kinds.length > 1 && kinds.includes("Pod"))) return false;
        if (kinds.some((kind) => kind === "Pod" || kind === "CronJob" || CONTROLLERS.includes(kind))) needed = true;
      }
    }
  }
  return needed;
}

function unitsFromKyvernoV1(doc: Obj): Unit[] {
  const policy = nameOf(doc) || "policy";
  const spec = isObj(doc["spec"]) ? doc["spec"] : {};
  const home = kindOf(doc) === "Policy" ? str(dig(doc, "metadata", "namespace"), "default") : null;
  const controllers = dig(doc, "metadata", "annotations", "pod-policies.kyverno.io/autogen-controllers");
  const selected = typeof controllers === "string" ? controllers.split(",") : [];
  const annotationError = controllers !== undefined &&
    (typeof controllers !== "string" || selected.includes("all"));
  const autogen = !selected.includes("none") && classicAutogenEligible(list(spec["rules"]));
  const units: Unit[] = [];
  const policyActionOverride = hasNonemptyField(spec["validationFailureActionOverrides"])
    ? "spec.validationFailureActionOverrides"
    : undefined;

  for (const [i, raw] of list(spec["rules"]).entries()) {
    if (!isObj(raw)) continue;
    const rule = raw;
    const selectorIssue = invalidRuleSelector(rule);
    const selectorError = selectorIssue ? unsupported(selectorIssue) : null;
    const name = str(rule["name"], `rule-${i + 1}`);
    const scoped = (o: Obj, ns: string, env: Env) => {
      const match = blockMatch(rule["match"], o, ns, env, false, selectorError !== null);
      if (match === false) return null;
      if (selectorError) return { o, scopeError: selectorError };
      const exclude = blockMatch(rule["exclude"], o, ns, env, true);
      if (exclude === true) return null;
      const unsupportedFilter =
        typeof match === "string" ? `match.${match}` : typeof exclude === "string" ? `exclude.${exclude}` : null;
      return { o, scopeError: unsupportedFilter ? unsupported(unsupportedFilter) : null };
    };
    const target = (o: Obj, ns: string, env: Env, pods: boolean) => {
      if (home !== null && (ns !== home || kindOf(o) === "Namespace")) return null;
      const direct = scoped(o, ns, env);
      const canAutogen = autogen && (controllers === undefined || annotationError || selected.includes(kindOf(o)));
      const view = !direct && pods && canAutogen ? podView(o) : null;
      const matched = direct ?? (view ? scoped(view, ns, env) : null);
      if (!matched) return null;
      const unresolved = () => UNRESOLVED as unknown;
      if (annotationError) return { ...matched, scopeError: unsupported("metadata.annotations: autogen-controllers"), resolve: unresolved };
      if (matched.scopeError) return { ...matched, resolve: unresolved };
      if (env.exceptions.length) {
        const effectiveRule = direct ? name : `${kindOf(o) === "CronJob" ? "autogen-cronjob" : "autogen"}-${name}`;
        const e = exceptionFor(env.exceptions, home ? `${home}/${policy}` : policy, effectiveRule,
          (block, exclude) => blockMatch(block, o, ns, env, exclude));
        if (e?.error) return { ...matched, scopeError: unsupported(e.error), resolve: unresolved };
        if (e?.skip) return { ...matched, resolve: unresolved, scopeError: { status: "skipped" as const,
          message: l(`Bỏ qua theo PolicyException ${e.skip}.`, `Skipped by PolicyException ${e.skip}.`) } };
      }
      const prep = prepareStaticRule(rule, matched.o, ns, env.staticInputs);
      if ("skip" in prep) return null;
      if ("error" in prep) return { ...matched, scopeError: unsupported(prep.error), resolve: unresolved };
      return { ...matched, autogenned: !direct, resolve: (value: unknown, message = false) => substituteStatic(value, prep.scope, message) };
    };
    const blocked = (scopeError: RunOut | null, actionOverride?: string): RunOut | null => {
      if (scopeError) return scopeError;
      if (rule["celPreconditions"] !== undefined) return unsupported("celPreconditions");
      if (spec["applyRules"] === "One") return unsupported("spec.applyRules: One");
      if (actionOverride) return unsupported(actionOverride);
      return null;
    };

    const validate = rule["validate"];
    if (isObj(validate)) {
      const actionOverride = hasNonemptyField(validate["failureActionOverrides"])
        ? "validate.failureActionOverrides"
        : policyActionOverride;
      units.push({
        policy,
        rule: name,
        type: "validate",
        action: actionOverride ? null : toAction(validate["failureAction"] ?? spec["validationFailureAction"]),
        run: (obj, ns, env) => {
          const match = target(obj, ns, env, true);
          if (!match) return null;
          const { o, scopeError } = match;
          const stop = blocked(scopeError, actionOverride);
          if (stop) return stop;
          if (validate["podSecurity"] !== undefined) {
            const other = ["cel", "pattern", "anyPattern", "deny", "foreach", "manifests", "assert"].find((k) => validate[k] !== undefined);
            if (other) return unsupported("validate.podSecurity + validate." + other);
            if (kindOf(obj) !== "Pod") {
              const kind = kindOf(obj);
              const api = kind === "Job" || kind === "CronJob" ? "batch/v1" : kind === "ReplicationController" ? "v1" : "apps/v1";
              const view = podView(obj);
              if (!view || obj["apiVersion"] !== api) return unsupported("validate.podSecurity: Pod template");
              return evaluatePodSecurity(validate["podSecurity"], view);
            }
            return evaluatePodSecurity(validate["podSecurity"], o);
          }
          const message = str(match.resolve(str(validate["message"]), true));
          if ("deny" in validate) {
            const deny = validate["deny"];
            const otherForms = ["cel", "pattern", "anyPattern", "foreach", "podSecurity", "manifests", "assert"];
            if (!isObj(deny) || Object.keys(deny).some((k) => k !== "conditions") || otherForms.some((k) => k in validate)) {
              return unsupported("validate.deny");
            }
            const resolvedConditions = match.resolve(deny["conditions"]);
            const hit = evaluateLiteralConditions(resolvedConditions);
            if (hit === undefined) return unsupported("validate.deny.conditions");
            if (!hit) return { status: "pass", message: PASS };
            return {
              status: "fail",
              evidence: { kind: "deny", messages: matchedDenyMessages(resolvedConditions) },
              message: message ? same(message) : l("Điều kiện từ chối đã khớp.", "The deny conditions matched."),
            };
          }
          if (isObj(validate["cel"])) {
            const cel = validate["cel"];
            const ctx = celContext(o, ns, env);
            return celChecks(list(cel["expressions"]), list(cel["variables"]), ctx, message, false, (expression, context) => evaluateKyvernoCel(expression, context, false));
          }
          const patterns =
            validate["pattern"] !== undefined
              ? [validate["pattern"]]
              : Array.isArray(validate["anyPattern"])
                ? validate["anyPattern"]
                : null;
          if (!patterns) {
            const kind = ["foreach", "podSecurity", "manifests", "assert"].find((k) => validate[k] !== undefined);
            return unsupported(`validate.${kind ?? "?"}`);
          }
          const resolvedPatterns = match.resolve(patterns);
          if (!Array.isArray(resolvedPatterns)) return unsupported("{{ variables }}");
          let where: string | null = null;
          let skipped = 0;
          const failures: { index: number; path: string | null }[] = [];
          let unsupportedPattern: string | undefined;
          for (const [index, p] of resolvedPatterns.entries()) {
            const reason = unsupportedValidationPattern(p, classicContainerGlobal(p)?.entry);
            if (reason) {
              unsupportedPattern ??= reason;
              continue;
            }
            const r = matchPattern(o, p, true);
            if (r.status === "unsupported") {
              unsupportedPattern ??= "ordered comparison operand";
              continue;
            }
            if (r.status === "pass") return { status: "pass", message: PASS };
            if (r.status === "skip") skipped++;
            if (r.status === "fail") failures.push({ index, path: r.path });
            where ??= r.path;
          }
          if (unsupportedPattern) return unsupported(`validate.pattern (${unsupportedPattern})`);
          if (skipped > 0 && skipped === resolvedPatterns.length) {
            return { status: "skipped", message: l("Điều kiện anchor không khớp.", "Anchor condition did not match.") };
          }
          const at = where ? ` (${where})` : "";
          return {
            status: "fail",
            evidence: { kind: validate["pattern"] !== undefined ? "pattern" : "anyPattern", failures },
            message: message
              ? same(`${message}${at}`)
              : l(`Tài nguyên không khớp pattern${at}.`, `The resource does not match the pattern${at}.`),
          };
        },
      });
    }

    const mutate = rule["mutate"];
    if (isObj(mutate)) {
      units.push({
        policy,
        rule: name,
        type: "mutate",
        action: "Audit",
        run: (obj, ns, env) => {
          const match = target(obj, ns, env, true);
          if (!match) return null;
          const { o, scopeError } = match;
          const stop = blocked(scopeError);
          if (stop) return stop;
          if ("autogenned" in match && match.autogenned) return unsupported("mutate: autogen controller patch");
          const patch = mutate["patchStrategicMerge"];
          if (patch === undefined) {
            const kind = ["patchesJson6902", "foreach", "targets"].find((k) => mutate[k] !== undefined);
            return unsupported(`mutate.${kind ?? "?"}`);
          }
          const resolvedPatch = match.resolve(patch);
          if (resolvedPatch === UNRESOLVED) return unsupported("{{ variables }}");
          const changes: MergeChange[] = [];
          const next = strategicMerge(o, resolvedPatch, "", changes);
          if (!changes.length || !isObj(next))
            return { status: "pass", message: l("Không cần sửa gì.", "Nothing to change.") };
          return {
            status: "mutated",
            message: l("Kyverno sửa tài nguyên trước khi lưu.", "Kyverno edits the resource before it is stored."),
            changes,
            obj: next,
          };
        },
      });
    }

    const generate = rule["generate"];
    if (isObj(generate)) {
      const { name: generateName, namespace, ...otherFields } = generate;
      let templateError: string | undefined;
      try {
        if ([generateName, namespace].some((value) => value !== undefined && typeof value !== "string"))
          templateError = "generate target fields";
        else if (JSON.stringify(otherFields).includes("{{")) templateError = "generate {{ variables }}";
      } catch {
        templateError = "generate YAML values";
      }
      units.push({
        policy,
        rule: name,
        type: "generate",
        action: "Audit",
        run: (obj, ns, env) => {
          const match = target(obj, ns, env, false);
          if (!match) return null;
          const { o, scopeError } = match;
          const stop = blocked(scopeError);
          if (stop) return stop;
          // Generate only models target identity. Do not claim success if the
          // rule needs substitutions anywhere outside the supported target fields.
          if (templateError) return unsupported(templateError);
          const subst = (text: string) =>
            text.replace(
              /(?<![\\{])\{\{\s*request\.(object\.metadata\.name|(?:object\.metadata\.)?namespace)\s*\}\}(?!\})/g,
              (_, field: string) => field === "object.metadata.name" ? nameOf(o) : ns,
            );
          const targetName = subst(str(generateName, name));
          const into = subst(str(namespace, ns));
          if ([targetName, into].some((value) => value.includes("{{")))
            return unsupported("generate {{ variables }}");
          const item = { kind: str(generate["kind"], "Resource"), name: targetName };
          return {
            status: "generated",
            message: l(
              `Tạo ${item.kind} "${item.name}"${into ? ` trong namespace ${into}` : ""}.`,
              `Creates ${item.kind} "${item.name}"${into ? ` in namespace ${into}` : ""}.`,
            ),
            generated: [item],
          };
        },
      });
    }

    const verify = list(rule["verifyImages"]).filter(isObj);
    if (verify.length) {
      const actions = new Set(verify.map((entry) => toAction(entry["failureAction"] ?? spec["validationFailureAction"])));
      const mixedActions = actions.size > 1;
      units.push({
        policy,
        rule: name,
        type: "verifyImages",
        action: policyActionOverride || mixedActions ? null : toAction(verify[0]?.["failureAction"] ?? spec["validationFailureAction"]),
        run: (obj, ns, env) => {
          const match = target(obj, ns, env, true);
          if (!match) return null;
          const { o, scopeError } = match;
          const stop = blocked(scopeError, policyActionOverride);
          if (stop) return stop;
          const refs = verify.flatMap((v) => [
            ...strings(v["imageReferences"]),
            ...(typeof v["image"] === "string" ? [v["image"]] : []),
          ]);
          const checked = imagesOf(o).filter((img) => refs.some((r) => glob(r, img)));
          if (!checked.length) return null;
          if (mixedActions) return unsupported("verifyImages mixed failureActions");
          const crypto = ["attestors", "attestations", "verifyDigest", "mutateDigest", "required", "skipImageReferences", "type", "key", "keyless", "roots", "repository"].find(key =>
            verify.some(entry => entry[key] !== undefined));
          if (crypto) return unsupported(`verifyImages.${crypto}: registry and cryptographic verification`);
          const unsigned = checked.filter((img) => !env.signed.some((s) => glob(s, img)));
          if (!unsigned.length)
            return { status: "pass", message: l("Giả định image đã ký theo dữ liệu mẫu; chưa xác minh chữ ký.", "Assumed signed from fixture data; no signature was verified.") };
          return {
            status: "fail",
            message: l(
              `Dữ liệu mẫu chưa đánh dấu đã ký (không xác minh chữ ký): ${unsigned.join(", ")}`,
              `Fixture does not mark these images as signed (no signature was verified): ${unsigned.join(", ")}`,
            ),
          };
        },
      });
    }
  }
  return units;
}

// ---------- CEL policies: ValidatingPolicy, NamespacedValidatingPolicy, ValidatingAdmissionPolicy ----------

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

function unitFromCelPolicy(doc: Obj, binding?: Obj, boundAction?: Action): Unit {
  const policy = nameOf(doc) || "policy";
  const spec = isObj(doc["spec"]) ? doc["spec"] : {};
  const native = isNativePolicy(doc);
  const nativeInputError = native && binding
    ? [...list(spec["matchConditions"]), ...list(spec["variables"]), ...list(spec["validations"])]
        .map((node) => {
          if (!isObj(node) || typeof node["expression"] !== "string") return "native CEL expression";
          const error = nativeCelInputError(node["expression"]);
          if (error || node["messageExpression"] === undefined) return error;
          return typeof node["messageExpression"] === "string"
            ? nativeCelInputError(node["messageExpression"])
            : "native CEL messageExpression";
        })
        .find((error) => error !== null)
    : null;
  const actions = strings(spec["validationActions"]).map((a) => a.toLowerCase());
  const action: Action | null = native ? boundAction ?? null :
    !actions.length || actions.includes("deny") ? "Enforce" : actions.includes("audit") ? "Audit" : "Warn";
  const home = kindOf(doc).startsWith("Namespaced") ? str(dig(doc, "metadata", "namespace"), "default") : null;
  const autogen = strings(dig(spec, "autogen", "podControllers", "controllers"));
  const constraints = spec["matchConstraints"];
  const selectorIssue = invalidSelectorAt(constraints, ["namespaceSelector", "objectSelector"]);
  return {
    supportsUpdate: kindOf(doc) === "ValidatingPolicy" || kindOf(doc) === "NamespacedValidatingPolicy",
    policy,
    rule: binding ? nameOf(binding) || "?" : policy,
    type: "validate",
    action,
    run: (obj, ns, env) => {
      if (home !== null && ns !== home) return null;
      if (native && binding) {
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
            spec["validations"].some(v => !isObj(v) || typeof v["expression"] !== "string")) return unsupported("ValidatingAdmissionPolicy / Binding spec");
        if (!action) return unsupported("binding.validationActions");
        if (requestNamespace === null) return unsupported("request.namespace: resource discovery");
        if (["variables", "matchConditions"].some(k => spec[k] !== undefined && !Array.isArray(spec[k]))) return unsupported("native CEL lists");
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
        return checks.find(r => r.status === "error") ?? checks.find(r => r.status === "fail") ?? checks[0] ?? null;
      }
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
    },
  };
}

// ---------- parsing ----------

function parseDocs(text: string, source: Source): {
  docs: Obj[]; sourceLines: (number | undefined)[]; errors: EngineError[]; skipped: number;
} {
  const docs: Obj[] = [];
  const sourceLines: (number | undefined)[] = [];
  const errors: EngineError[] = [];
  const lineCounter = source === "resources" ? new LineCounter() : undefined;
  let skipped = 0;
  for (const doc of parseAllDocuments(text, lineCounter ? { lineCounter } : undefined)) {
    const first = doc.errors[0];
    if (first) {
      const line = first.linePos?.[0].line;
      errors.push({ source, message: same(first.message.split("\n")[0] ?? first.message), ...(line ? { line } : {}) });
      continue;
    }
    const contents = doc.contents;
    if (contents === null) continue;
    // An unadorned empty document is a YAML separator, not a missing policy.
    // Explicit nulls, empty quoted strings and non-object List items still count.
    if (source === "policy" && isScalar(contents) && contents.value === null &&
        contents.source === "" && !contents.tag && !contents.anchor) continue;
    const js: unknown = doc.toJS();
    const isList = isObj(js) && kindOf(js) === "List";
    const entries = isList ? list(js["items"]) : [js];
    const items = isList && isMap(doc.contents) ? doc.contents.get("items", true) : null;
    for (const [index, entry] of entries.entries()) {
      if (!isObj(entry)) {
        skipped += 1;
        continue;
      }
      docs.push(entry);
      const node = isSeq(items) ? items.items[index] : isList ? null : doc.contents;
      const start = typeof node === "object" && node !== null && "range" in node && Array.isArray(node.range)
        ? node.range[0] as number | undefined : undefined;
      sourceLines.push(start !== undefined ? lineCounter?.linePos(start).line : undefined);
    }
  }
  return { docs, sourceLines, errors, skipped };
}

const CEL_KINDS = ["ValidatingPolicy", "NamespacedValidatingPolicy"];

export function computeScore(resources: Pick<ResourceResult, "outcome">[]): Score {
  const count = (o: Outcome) => resources.filter((r) => r.outcome === o).length;
  const passed = count("passed");
  const blocked = count("blocked");
  const audited = count("audited");
  const warned = count("warned");
  const judged = passed + blocked + audited + warned;
  return {
    total: resources.length,
    inScope: judged + count("unknown"),
    passed,
    blocked,
    audited,
    warned,
    unknown: count("unknown"),
    value: judged ? Math.round((100 * passed) / judged) : null,
  };
}

/** Drops disabled policy documents (by "kind/name") from a multi-document policy buffer, keeping order. */
export function filterPolicyDocs(policy: string, disabled: ReadonlySet<string>): string {
  if (!disabled.size) return policy;
  const kept: string[] = [];
  for (const doc of parseAllDocuments(policy)) {
    const js: unknown = doc.toJS();
    const key = isObj(js) ? `${kindOf(js)}/${nameOf(js)}` : "";
    if (key && disabled.has(key)) continue;
    kept.push(doc.toString());
  }
  return kept.join("---\n");
}

function policyUnitsForDoc(doc: Obj, attachments: Obj[] = []): { units: Unit[]; info: PolicyInfo } | null {
  const kind = kindOf(doc);
  const api = str(doc["apiVersion"]);
  let mine: Unit[];
  if ((kind === "ClusterPolicy" || kind === "Policy") && api.startsWith("kyverno.io/")) mine = unitsFromKyvernoV1(doc);
  else if (isNativePolicy(doc)) mine = attachments.filter(b => isBinding(b) && bindingSpec(b)["policyName"] === nameOf(doc)).flatMap(b => {
    const actions = bindingActions(b);
    return actions.length ? actions.map(a => unitFromCelPolicy(doc, b, a)) : [unitFromCelPolicy(doc, b)];
  });
  else if (api === "policies.kyverno.io/v1" && CEL_KINDS.includes(kind)) mine = [unitFromCelPolicy(doc)];
  else return null;
  return {
    units: mine,
    info: {
      name: nameOf(doc) || "policy",
      kind,
      rules: mine.length,
      actions: [...new Set(mine.flatMap((u) =>
        (u.type === "validate" || u.type === "verifyImages") && u.action !== null ? [u.action] : []
      ))],
      types: [...new Set(mine.map((u) => u.type))],
    },
  };
}

/** Lists every supported policy document in a multi-document policy buffer, preserving order. */
export function listPolicies(policyYaml: string): PolicyInfo[] {
  const parsed = parseDocs(policyYaml, "policy");
  if (parsed.errors.length) return [];
  const infos: PolicyInfo[] = [];
  for (const doc of parsed.docs) {
    const entry = policyUnitsForDoc(doc, parsed.docs);
    if (entry) infos.push(entry.info);
  }
  return infos;
}

/** Models CREATE unless the workspace supplies one supported root UPDATE. */
export function runEngine(input: EngineInput): EngineOutput {
  const policy = parseDocs(input.policy, "policy");
  const resources = parseDocs(input.resources, "resources");
  const context = parseDocs(input.context, "context");
  const errors = [...policy.errors, ...resources.errors, ...context.errors];

  const warnings: L[] = [];
  if (policy.skipped)
    warnings.push(
      l(
        `Bỏ qua giá trị YAML trong policy vì không phải đối tượng (số lượng: ${policy.skipped}).`,
        `Skipped policy YAML values that are not objects (count: ${policy.skipped}).`,
      ),
    );
  const units: Unit[] = [];
  const infos: PolicyInfo[] = [];
  const attachments = [...policy.docs, ...context.docs];
  const attachmentIds = new Set<string>();
  for (const [source, docs] of [["policy", policy.docs], ["context", context.docs]] as const) {
    for (const d of docs) {
      if (source === "context" && isNativePolicy(d)) continue;
      const problem = attachmentProblem(d, attachmentIds);
      if (problem) errors.push({ source, message: l(
        `Không thể xác định ${kindOf(d)} "${nameOf(d)}": ${problem}.`,
        `Cannot resolve ${kindOf(d)} "${nameOf(d)}": ${problem}.`,
      ) });
    }
  }
  let unsupportedPolicies = 0;
  for (const doc of policy.docs) {
    if (isBinding(doc) || isException(doc) || isCelException(doc)) continue;
    const entry = policyUnitsForDoc(doc, attachments);
    if (!entry) {
      unsupportedPolicies += 1;
      warnings.push(
        l(
          `Chưa mô phỏng được loại "${kindOf(doc) || "?"}" (${nameOf(doc) || "không tên"}).`,
          `Kind "${kindOf(doc) || "?"}" (${nameOf(doc) || "unnamed"}) is not simulated yet.`,
        ),
      );
      continue;
    }
    units.push(...entry.units);
    infos.push(entry.info);
  }
  if (!errors.length && !infos.length)
    errors.push({
      source: "policy",
      message: l(
        "Không tìm thấy policy nào mô phỏng được. Hỗ trợ: ClusterPolicy, Policy, ValidatingPolicy.",
        "No policy that can be simulated was found. Supported: ClusterPolicy, Policy, ValidatingPolicy.",
      ),
    });

  const inputs = resources.docs.flatMap((object, index) =>
    kindOf(object) && nameOf(object) ? [{ object, sourceLine: resources.sourceLines[index] }] : []);
  const objects = inputs.map((input) => input.object);
  const incompleteObjects = resources.docs.length - objects.length;
  const skippedResourceInputs = incompleteObjects + resources.skipped;
  if (incompleteObjects)
    warnings.push(
      l(
        `Bỏ qua tài nguyên thiếu kind hoặc metadata.name (số lượng: ${incompleteObjects}).`,
        `Skipped a resource because it has no kind or metadata.name (count: ${incompleteObjects}).`,
      ),
    );
  if (resources.skipped)
    warnings.push(
      l(
        `Bỏ qua ${resources.skipped} giá trị tài nguyên không phải đối tượng YAML.`,
        `Skipped ${resources.skipped} resource values that are not YAML objects.`,
      ),
    );
  if (!resources.errors.length && !objects.length)
    errors.push({
      source: "resources",
      message: l("Chưa có tài nguyên nào để thử (cần kind và metadata.name).", "No resources to test (kind and metadata.name are required)."),
    });
  const admission = readAdmissionInput(context.docs, resources.docs, skippedResourceInputs);
  if (typeof admission === "string") errors.push({ source: "context", message: same(admission) });
  if (errors.length || typeof admission === "string") return { ok: false, errors };

  const seen = new Map<string, number>();
  for (const o of objects) {
    const kind = kindOf(o);
    const ns = admission.operation === "UPDATE" ? admission.namespace : CLUSTER_SCOPED.has(kind) ? "" : str(dig(o, "metadata", "namespace"), "default");
    const key = `${kind}/${ns}/${nameOf(o)}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const [key, n] of seen) {
    if (n > 1)
      warnings.push(
        l(
          `Tài nguyên "${key}" xuất hiện ${n} lần trong input; mỗi dòng được mô phỏng riêng, không phải trạng thái của một cluster.`,
          `Resource "${key}" appears ${n} times in the input; input rows are simulated separately, not as one cluster state.`,
        ),
      );
  }

  const env: Env = {
    admission,
    staticInputs: staticInputs(objects, context.docs),
    nsLabels: new Map(),
    exceptions: attachments.filter(isException),
    celExceptions: attachments.filter(isCelException),
    paramDocs: [...resources.docs, ...context.docs],
    resourceLists: parseResourceLists(context.docs),
    signed: context.docs.flatMap((d) => strings(d["signedImages"])),
  };
  for (const o of [...context.docs, ...objects]) {
    if (o["apiVersion"] === "v1" && kindOf(o) === "Namespace" && nameOf(o))
      rememberNamespace(env.nsLabels, nameOf(o), labelsOf(o));
  }

  const nodeNames = new Set(objects.filter((o) => kindOf(o) === "Node").map(nameOf));
  const occurrence = new Map<string, number>();
  const usedIds = new Set<string>();
  const out: ResourceResult[] = inputs.map(({ object: original, sourceLine }) => {
    const kind = kindOf(original);
    const ns = admission.operation === "UPDATE" ? admission.namespace : CLUSTER_SCOPED.has(kind) ? "" : str(dig(original, "metadata", "namespace"), "default");
    const key = `${kind}/${ns}/${nameOf(original)}`;
    const total = seen.get(key) ?? 1;
    let id = key;
    let inputOccurrence: ResourceResult["inputOccurrence"];
    if (total > 1) {
      const index = (occurrence.get(key) ?? 0) + 1;
      occurrence.set(key, index);
      inputOccurrence = { index, total };
      id = `${key}#${index}`;
      while (seen.has(id) || usedIds.has(id)) id += "#";
      usedIds.add(id);
    }
    let current = original;
    const results: (Omit<RuleResult, "changes"> & { changes: MergeChange[] })[] = [];
    let secret = kind === "Secret";
    const generated: GenItem[] = [];
    let blocked = false;
    for (const stage of STAGE_ORDER) {
      for (const unit of units) {
        if (unit.type !== stage || (stage === "generate" && blocked)) continue;
        const r = admission.operation === "UPDATE" && !unit.supportsUpdate
          ? unsupported("UPDATE for this policy type")
          : unit.run(current, ns, env);
        if (!r) continue;
        results.push({
          policy: unit.policy,
          rule: unit.rule,
          type: unit.type,
          action: unit.action,
          status: r.status,
          message: r.message,
          changes: r.changes ?? [],
          ...(r.evidence && { evidence: r.evidence }),
        });
        if (r.obj) {
          current = r.obj;
          // Simulation permits a patch to alter kind; do not let it unmark a Secret.
          secret ||= kindOf(current) === "Secret";
        }
        if (r.generated) generated.push(...r.generated);
        if (r.status === "fail" && unit.action === "Enforce") blocked = true;
      }
    }
    const failed = (a: Action) => results.some((r) => r.status === "fail" && r.action === a);
    const known = results.filter((r) => r.status !== "error" && r.status !== "skipped");
    const knownOutcome: Outcome = blocked
      ? "blocked"
      : failed("Audit")
        ? "audited"
        : failed("Warn")
          ? "warned"
          : !known.length
            ? "unmatched"
            : "passed";
    const unevaluated = results.filter(r => r.status === "error").length;
    const outcome: Outcome = blocked
      ? "blocked"
      : failed("Audit")
        ? "audited"
        : failed("Warn")
          ? "warned"
          : !known.length && !unevaluated
            ? "unmatched"
            : unevaluated > 0
              ? "unknown"
              : "passed";
    return {
      id,
      ...(inputOccurrence ? { inputOccurrence } : {}),
      ...(sourceLine !== undefined ? { sourceLine } : {}),
      kind,
      name: nameOf(original),
      namespace: ns,
      outcome,
      knownOutcome,
      unevaluated,
      mutated: results.some((r) => r.status === "mutated"),
      generated,
      results: results.map((r) => ({ ...r, changes: describeChanges(r.changes, secret) })),
      images: imagesOf(original),
      nodeName: kind === "Pod" ? str(dig(original, "spec", "nodeName")) : "",
      viaTemplate: kind !== "Pod" && podView(original) !== null,
      nodeMissing: kind === "Pod" && str(dig(original, "spec", "nodeName")) !== "" && !nodeNames.has(str(dig(original, "spec", "nodeName"))),
      labels: labelsOf(original),
      owners: list(dig(original, "metadata", "ownerReferences")).filter(isObj).map((owner) => ({ kind: str(owner["kind"]), name: str(owner["name"]) })),
      ...(results.some((r) => r.status === "mutated")
        ? { beforeYaml: stringify(redactSecrets(original, secret)), afterYaml: stringify(redactSecrets(current, secret)) }
        : {}),
    };
  });

  const unevaluatedRules = out.reduce((n, r) => n + r.unevaluated, 0);
  return {
    ok: true,
    evaluation: {
      operation: admission.operation,
      resources: out,
      policies: infos,
      warnings,
      score: computeScore(out),
      complete: unsupportedPolicies === 0 && policy.skipped === 0 && unevaluatedRules === 0 && skippedResourceInputs === 0,
      skippedResourceInputs,
      unevaluatedRules,
    },
  };
}
