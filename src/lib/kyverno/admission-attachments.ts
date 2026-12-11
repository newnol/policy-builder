import { namespaceLabelMatch, type NamespaceSnapshots } from "./namespace-context";
// Offline helpers for native Kubernetes admission bindings and legacy Kyverno exceptions.
// A string is a diagnostic for a match that cannot be decided from the pasted inputs.
import { glob, isObj, matchSelector } from "./pattern";
import type { Action, Obj } from "./types";

const nativeAPI = "admissionregistration.k8s.io/v1";
const has = (o: Obj, k: string) => Object.hasOwn(o, k);
const only = (o: Obj, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));
const meta = (o: Obj): Obj => (isObj(o["metadata"]) ? o["metadata"] : {});
const spec = (o: Obj): Obj => (isObj(o["spec"]) ? o["spec"] : {});
const strings = (x: unknown): x is string[] =>
  Array.isArray(x) && x.every((s) => typeof s === "string");
export const isBinding = (o: Obj) =>
  o["apiVersion"] === nativeAPI && o["kind"] === "ValidatingAdmissionPolicyBinding";
export const isException = (o: Obj) =>
  o["apiVersion"] === "kyverno.io/v2" && o["kind"] === "PolicyException";
export const isNativePolicy = (o: Obj) =>
  o["apiVersion"] === nativeAPI && o["kind"] === "ValidatingAdmissionPolicy";
export const bindingSpec = spec;
type Match = boolean | string;
const and = (matches: Match[]): Match =>
  matches.includes(false) ? false : (matches.find((x) => typeof x === "string") ?? true);
const any = (matches: Match[]): Match =>
  matches.includes(true) ? true : (matches.find((x) => typeof x === "string") ?? false);

export function selectorProblem(sel: unknown, wildcards = false): string | null {
  if (!isObj(sel) || !only(sel, ["matchLabels", "matchExpressions"])) return "labelSelector";
  const labels = sel["matchLabels"];
  if (
    labels !== undefined &&
    (!isObj(labels) ||
      Object.values(labels).some((v) => typeof v !== "string" || (!wildcards && /[*?]/.test(v))))
  )
    return "matchLabels";
  const exprs = sel["matchExpressions"];
  if (
    exprs !== undefined &&
    (!Array.isArray(exprs) ||
      exprs.some(
        (e) =>
          !isObj(e) ||
          typeof e["key"] !== "string" ||
          !only(e, ["key", "operator", "values"]) ||
          !["In", "NotIn", "Exists", "DoesNotExist"].includes(String(e["operator"])) ||
          (["In", "NotIn"].includes(String(e["operator"]))
            ? !strings(e["values"]) || !e["values"].length
            : e["values"] !== undefined && (!Array.isArray(e["values"]) || !!e["values"].length)),
      ))
  )
    return "matchExpressions";
  return null;
}

function labels(o: Obj): Record<string, string> {
  return Object.assign(Object.create(null), meta(o)["labels"] ?? {}) as Record<string, string>;
}

function nsSelector(
  sel: unknown,
  o: Obj,
  ns: string,
  namespaces: NamespaceSnapshots,
): Match {
  const invalid = selectorProblem(sel);
  if (invalid || !isObj(sel)) return invalid ?? "namespaceSelector";
  if (o["kind"] === "Namespace")
    return matchSelector(sel, {
      ...labels(o),
      "kubernetes.io/metadata.name": String(meta(o)["name"]),
    });
  if (!ns) return true; // For cluster-scoped objects other than Namespace the namespace selector is ignored.
  const result = namespaceLabelMatch(sel, ns, namespaces.get(ns));
  return typeof result === "string" ? `namespaceSelector: ${result}` : result;
}

// Never infer an irregular plural, scope or equivalent API conversion for a custom GVK.
const builtin: Record<string, [string, boolean]> = Object.fromEntries(
  [
    [
      "v1",
      false,
      "Pod/pods Service/services ConfigMap/configmaps Secret/secrets ServiceAccount/serviceaccounts PersistentVolumeClaim/persistentvolumeclaims ReplicationController/replicationcontrollers Endpoints/endpoints",
    ],
    ["v1", true, "Namespace/namespaces Node/nodes PersistentVolume/persistentvolumes"],
    [
      "apps/v1",
      false,
      "Deployment/deployments DaemonSet/daemonsets ReplicaSet/replicasets StatefulSet/statefulsets",
    ],
    ["batch/v1", false, "Job/jobs CronJob/cronjobs"],
    ["networking.k8s.io/v1", false, "Ingress/ingresses NetworkPolicy/networkpolicies"],
    [
      "rbac.authorization.k8s.io/v1",
      true,
      "ClusterRole/clusterroles ClusterRoleBinding/clusterrolebindings",
    ],
    ["rbac.authorization.k8s.io/v1", false, "Role/roles RoleBinding/rolebindings"],
    ["storage.k8s.io/v1", true, "StorageClass/storageclasses"],
    ["apiextensions.k8s.io/v1", true, "CustomResourceDefinition/customresourcedefinitions"],
  ].flatMap(([api, cluster, entries]) =>
    String(entries)
      .split(" ")
      .map((entry) => {
        const [k, p] = entry.split("/");
        return [`${api}/${k}`, [p!, cluster === true] as [string, boolean]];
      }),
  ),
);
export function gvr(api: unknown, kind: unknown, docs: Obj[]): [string, boolean] | undefined {
  const id = `${api}/${kind}`;
  if (Object.hasOwn(builtin, id)) return builtin[id];
  const matches = docs.filter(
    (d) =>
      d["apiVersion"] === "apiextensions.k8s.io/v1" &&
      d["kind"] === "CustomResourceDefinition" &&
      isObj(d["spec"]) &&
      isObj(d["spec"]["names"]) &&
      d["spec"]["names"]["kind"] === kind &&
      Array.isArray(d["spec"]["versions"]) &&
      d["spec"]["versions"].some(
        (v) => isObj(v) && v["served"] === true && `${spec(d)["group"]}/${v["name"]}` === api,
      ),
  );
  const s = matches.length === 1 ? spec(matches[0]!) : {};
  return isObj(s["names"]) &&
    typeof s["names"]["plural"] === "string" &&
    ["Cluster", "Namespaced"].includes(String(s["scope"]))
    ? [s["names"]["plural"], s["scope"] === "Cluster"]
    : undefined;
}

export function nativeNamespace(o: Obj, docs: Obj[]): string | null {
  const info = gvr(o["apiVersion"], o["kind"], docs);
  if (info?.[1]) return "";
  const ns = meta(o)["namespace"];
  return typeof ns === "string" && ns ? ns : info ? "default" : null;
}

export function attachmentProblem(doc: Obj, seen: Set<string>): string | null {
  if (!isBinding(doc) && !isException(doc) && !isNativePolicy(doc)) return null;
  if (typeof meta(doc)["name"] !== "string" || !meta(doc)["name"]) return "metadata.name";
  const id = JSON.stringify([
    doc["kind"],
    isException(doc) ? (meta(doc)["namespace"] ?? "default") : "",
    meta(doc)["name"],
  ]);
  if (seen.has(id)) return "duplicate identity";
  seen.add(id);
  if (isBinding(doc) && (typeof spec(doc)["policyName"] !== "string" || !spec(doc)["policyName"]))
    return "spec.policyName";
  if (isException(doc)) {
    const entries = spec(doc)["exceptions"];
    if (
      !Array.isArray(entries) ||
      !entries.length ||
      entries.some(
        (e) =>
          !isObj(e) ||
          typeof e["policyName"] !== "string" ||
          !e["policyName"] ||
          !strings(e["ruleNames"]) ||
          !e["ruleNames"].length,
      )
    )
      return "spec.exceptions";
  }
  return null;
}

export function nativeMatch(
  mc: unknown,
  o: Obj,
  ns: string,
  namespaces: NamespaceSnapshots,
  docs: Obj[],
): Match {
  if (mc === undefined) return true;
  if (
    !isObj(mc) ||
    !only(mc, [
      "matchPolicy",
      "namespaceSelector",
      "objectSelector",
      "resourceRules",
      "excludeResourceRules",
    ]) ||
    (mc["matchPolicy"] !== undefined &&
      !["Exact", "Equivalent"].includes(String(mc["matchPolicy"])))
  )
    return "matchResources";
  const [group, version] =
    typeof o["apiVersion"] === "string" && o["apiVersion"].includes("/")
      ? o["apiVersion"].split("/")
      : ["", o["apiVersion"]];
  const info = gvr(o["apiVersion"], o["kind"], docs);
  const rule = (r: unknown): Match => {
    if (
      !isObj(r) ||
      !only(r, ["apiGroups", "apiVersions", "operations", "resources", "resourceNames", "scope"]) ||
      !strings(r["apiGroups"]) ||
      !strings(r["apiVersions"]) ||
      !strings(r["operations"]) ||
      !strings(r["resources"]) ||
      !r["apiGroups"].length ||
      !r["apiVersions"].length ||
      !r["operations"].length ||
      !r["resources"].length ||
      (r["resourceNames"] !== undefined && !strings(r["resourceNames"]))
    )
      return "resourceRules";
    if (!r["operations"].some((x) => x === "*" || x === "CREATE")) return false;
    if (
      strings(r["resourceNames"]) &&
      r["resourceNames"].length &&
      !r["resourceNames"].includes(String(meta(o)["name"]))
    )
      return false;
    if (r["scope"] !== undefined && !["Cluster", "Namespaced", "*"].includes(String(r["scope"])))
      return "resourceRules.scope";
    if (
      info &&
      r["scope"] &&
      r["scope"] !== "*" &&
      r["scope"] !== (info[1] ? "Cluster" : "Namespaced")
    )
      return false;
    // A root CREATE is not a request to pods/status, pods/*, or */status.
    if (!r["resources"].some((x) => x === "*/*" || !x.includes("/"))) return false;
    if (info && !r["resources"].some((x) => x === "*" || x === "*/*" || x === info[0]))
      return false;
    const exact =
      r["apiGroups"].some((x) => x === "*" || x === group) &&
      r["apiVersions"].some((x) => x === "*" || x === version);
    if (!exact)
      return mc["matchPolicy"] === "Exact" ? false : "matchPolicy: Equivalent (API conversion)";
    if (
      !info &&
      ((r["scope"] && r["scope"] !== "*") || !r["resources"].some((x) => x === "*" || x === "*/*"))
    )
      return "resourceRules: resource discovery";
    return true;
  };
  const rules = (list: unknown, empty: boolean): Match =>
    list === undefined || (Array.isArray(list) && !list.length)
      ? empty
      : Array.isArray(list)
        ? any(list.map(rule))
        : "resourceRules";
  const exclusion = rules(mc["excludeResourceRules"], false);
  return and([
    rules(mc["resourceRules"], true),
    typeof exclusion === "boolean" ? !exclusion : exclusion,
    mc["objectSelector"] === undefined
      ? true
      : (selectorProblem(mc["objectSelector"]) ?? matchSelector(mc["objectSelector"], labels(o))),
    mc["namespaceSelector"] === undefined
      ? true
      : !info && typeof meta(o)["namespace"] !== "string"
        ? "namespaceSelector: resource scope"
        : nsSelector(mc["namespaceSelector"], o, info?.[1] ? "" : ns, namespaces),
  ]);
}

export function bindingActions(binding: Obj): Action[] {
  const actions = spec(binding)["validationActions"];
  if (
    !strings(actions) ||
    actions.length === 0 ||
    new Set(actions).size !== actions.length ||
    actions.some((v) => !["Deny", "Audit", "Warn"].includes(v)) ||
    (actions.includes("Deny") && actions.includes("Warn"))
  )
    return [];
  return actions.map((v) => (v === "Deny" ? "Enforce" : v === "Audit" ? "Audit" : "Warn"));
}

export function resolveParams(
  kind: unknown,
  ref: unknown,
  ns: string,
  docs: Obj[],
): (Obj | null)[] | string {
  if (!kind && ref === undefined) return [null];
  if (
    !isObj(kind) ||
    typeof kind["apiVersion"] !== "string" ||
    typeof kind["kind"] !== "string"
  )
    return "paramKind / paramRef";
  // The API server binds params to null when this binding omits paramRef.
  if (ref === undefined) return [null];
  if (
    !isObj(ref) ||
    !only(ref, ["name", "selector", "namespace", "parameterNotFoundAction"]) ||
    (ref["parameterNotFoundAction"] !== undefined &&
      !["Deny", "Allow"].includes(String(ref["parameterNotFoundAction"]))) ||
    (has(ref, "namespace") && (typeof ref["namespace"] !== "string" || !ref["namespace"])) ||
    has(ref, "name") === has(ref, "selector") ||
    (has(ref, "name") && (typeof ref["name"] !== "string" || !ref["name"])) ||
    (has(ref, "selector") && selectorProblem(ref["selector"]))
  )
    return "paramRef";
  if (kind["kind"] === "Secret" && kind["apiVersion"] === "v1") return "paramKind: Secret";
  const matches = docs.filter(
    (d) => d["apiVersion"] === kind["apiVersion"] && d["kind"] === kind["kind"],
  );
  const info = gvr(kind["apiVersion"], kind["kind"], docs);
  const selected: Obj[] = [];
  const ids = new Set();
  for (const d of matches) {
    if (
      has(ref, "name")
        ? ref["name"] !== meta(d)["name"]
        : !matchSelector(ref["selector"], labels(d))
    )
      continue;
    if (!info && !meta(d)["namespace"]) return "paramRef: unknown parameter scope (supply the CRD)";
    if (info?.[1] ? ref["namespace"] !== undefined : !ns && ref["namespace"] === undefined)
      return "paramRef.namespace";
    const space = info?.[1] ? "" : (meta(d)["namespace"] ?? "default");
    if (!info?.[1] && space !== (ref["namespace"] ?? ns)) continue;
    if (!meta(d)["name"]) return "paramRef: missing parameter name";
    const id = JSON.stringify([space, meta(d)["name"]]);
    if (ids.has(id)) return "paramRef: duplicate parameter";
    ids.add(id);
    selected.push(d);
  }
  return selected.length ? selected : "paramRef: no matching parameter";
}

type Block = (block: unknown, forExclude: boolean) => Match;
function combinedBlockProblem(block: Obj): string | null {
  const items = block["any"] ?? block["all"];
  if (
    Object.keys(block).length !== 1 ||
    !Array.isArray(items) ||
    !items.length ||
    items.some((f) => !isObj(f) || has(f, "any") || has(f, "all"))
  )
    return "match / exclude";
  return items.map(blockProblem).find(Boolean) ?? null;
}

function resourceSelectorProblem(resources: Obj): string | null {
  const objectSelector = resources["selector"];
  if (objectSelector !== undefined && selectorProblem(objectSelector, true))
    return "resources.selector";
  const namespaceSelector = resources["namespaceSelector"];
  if (namespaceSelector !== undefined && selectorProblem(namespaceSelector, true))
    return "resources.namespaceSelector";
  return null;
}

function leafBlockProblem(block: Obj): string | null {
  if (
    !only(block, ["resources", "subjects", "roles", "clusterRoles"]) ||
    !isObj(block["resources"])
  )
    return "match / exclude filters";
  const r = block["resources"];
  if (
    !only(r, [
      "kinds",
      "names",
      "name",
      "namespaces",
      "operations",
      "selector",
      "namespaceSelector",
      "annotations",
    ])
  )
    return "resources";
  for (const k of ["kinds", "names", "namespaces", "operations"])
    if (r[k] !== undefined && !strings(r[k])) return k;
  if (r["name"] !== undefined && typeof r["name"] !== "string") return "name";
  if (
    r["annotations"] !== undefined &&
    (!isObj(r["annotations"]) || Object.values(r["annotations"]).some((v) => typeof v !== "string"))
  )
    return "annotations";
  if (strings(r["kinds"]) && r["kinds"].some((k) => k.includes("/")))
    return "resources.kinds: qualified kinds";
  return resourceSelectorProblem(r);
}

function blockProblem(block: unknown): string | null {
  if (!isObj(block)) return "match / exclude";
  if ("any" in block || "all" in block) return combinedBlockProblem(block);
  return leafBlockProblem(block);
}

function exceptionShapeProblem(e: Obj, s: Obj): string | null {
  if (!meta(e)["name"]) return "metadata.name";
  const invalidMatch = blockProblem(s["match"]);
  if (invalidMatch || s["exclude"] === undefined) return invalidMatch;
  return blockProblem(s["exclude"]);
}

function exceptionUncertainty(s: Obj, match: Match, exclude: Match): string | null {
  if (typeof match === "string") return `match.${match}`;
  if (typeof exclude === "string") return `exclude.${exclude}`;
  return only(s, ["match", "exclude", "exceptions", "background"]) ? null : "conditions / filters";
}

export function exceptionFor(
  exceptions: Obj[],
  policy: string,
  rule: string,
  block: Block,
): { skip?: string; error?: string } | null {
  let pending: string | undefined;
  for (const e of exceptions) {
    const s = spec(e);
    if (!Array.isArray(s["exceptions"])) {
      pending = "PolicyException.spec.exceptions";
      continue;
    }
    if (
      !s["exceptions"].some(
        (x) =>
          isObj(x) &&
          x["policyName"] === policy &&
          strings(x["ruleNames"]) &&
          x["ruleNames"].some((n) => glob(n, rule)),
      )
    )
      continue;
    const id = `${meta(e)["namespace"] ?? "default"}/${meta(e)["name"] ?? "?"}`;
    const invalid = exceptionShapeProblem(e, s);
    if (invalid) {
      pending = `PolicyException ${id}: ${invalid}`;
      continue;
    }
    const m = block(s["match"], false),
      x = block(s["exclude"], true);
    if (m === false || x === true) continue;
    const reason = exceptionUncertainty(s, m, x);
    if (reason) {
      pending = `PolicyException ${id}: ${reason}`;
      continue;
    }
    return { skip: id };
  }
  return pending ? { error: pending } : null;
}
