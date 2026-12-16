import {
  CONTROLLERS,
  dig,
  type Env,
  type FilterMatch,
  groupOf,
  hasNonemptyField,
  invalidSelectorAt,
  kindOf,
  labelsOf,
  list,
  matchKyvernoNamespace,
  nameOf,
  str,
  strings,
} from "./engine-shared";
import { glob, invalidSelectorExpression, isObj, matchSelector } from "./pattern";
import type { Obj } from "./types";

const USER_FILTER_FIELDS = ["subjects", "roles", "clusterRoles"] as const;

export function kindMatches(spec: string, o: Obj): boolean {
  const parts = spec.split("/");
  if (parts.length === 1) return glob(spec, kindOf(o));
  const version = str(o["apiVersion"]).split("/").pop() ?? "";
  const isVersion = (part: string) => /^v\d/.test(part) || part === "*";
  const [a = "", b = "", c = ""] = parts;
  if (parts.length === 2) return isVersion(a) && glob(a, version) && glob(b, kindOf(o));
  if (parts.length === 3) return isVersion(b) && glob(a, groupOf(o)) && glob(b, version) && glob(c, kindOf(o));
  return false;
}

export function matchesResourceIdentity(r: Obj, o: Obj, ns: string): boolean {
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

export function matchesAnnotations(expected: unknown, actual: unknown): boolean {
  if (!isObj(expected)) return true;
  return Object.entries(expected).every(([key, pattern]) => {
    const value = isObj(actual) ? actual[key] : undefined;
    return value !== undefined && glob(String(pattern), String(value));
  });
}

export function userFilterField(filter: Obj): string | undefined {
  return USER_FILTER_FIELDS.find((field) => hasNonemptyField(filter[field]));
}

export function filterMatches(
  filter: unknown,
  o: Obj,
  ns: string,
  env: Env,
  forExclude: boolean,
  ignoreInvalidSelectors = false,
): FilterMatch {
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

export function blockMatch(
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

export function invalidBlockSelector(block: unknown): string | null {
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

export function invalidRuleSelector(rule: Obj): string | null {
  for (const key of ["match", "exclude"]) {
    const issue = invalidBlockSelector(rule[key]);
    if (issue) return `${key}.${issue}`;
  }
  return null;
}

// Kyverno v1.19.1 computes classic autogen eligibility over the whole policy,
// not independently per rule. Namespace selectors do not disable autogen.
export function classicAutogenEligible(rules: unknown[]): boolean {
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
