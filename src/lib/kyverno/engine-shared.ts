import type { AdmissionInput } from "./admission-input";
import { selectorProblem } from "./admission-attachments";
import { NAMESPACE_NAME, namespaceLabelMatch, type NamespaceSnapshots } from "./namespace-context";
import { invalidSelectorExpression, isObj, matchSelector, type MergeChange } from "./pattern";
import type { parseResourceLists } from "./resource-list-context";
import type { StaticInputs } from "./static-context";
import type {
  Action,
  GenItem,
  L,
  Obj,
  RuleResult,
  RuleStatus,
  RuleType,
} from "./types";

export const l = (vi: string, en: string): L => ({ vi, en });
export const same = (text: string): L => ({ vi: text, en: text });
export const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const hasNonemptyField = (v: unknown): boolean => v !== undefined && (!Array.isArray(v) || v.length > 0);

export function dig(o: unknown, ...keys: string[]): unknown {
  let cur = o;
  for (const k of keys) {
    if (!isObj(cur)) return undefined;
    cur = cur[k];
  }
  return cur;
}

export const str = (v: unknown, fallback = ""): string => (typeof v === "string" && v !== "" ? v : fallback);

/** Kyverno's admission order: mutate, verifyImages, validate, then generate once admitted. */
export const STAGE_ORDER: RuleType[] = ["mutate", "verifyImages", "validate", "generate"];

export const CLUSTER_SCOPED = new Set([
  "Namespace",
  "Node",
  "ClusterRole",
  "ClusterRoleBinding",
  "PersistentVolume",
  "StorageClass",
  "CustomResourceDefinition",
]);

export const CONTROLLERS = ["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job", "ReplicationController"];
const PLURALS: Record<string, string> = { Ingress: "ingresses", NetworkPolicy: "networkpolicies", Endpoints: "endpoints" };

export function plural(kind: string): string {
  const known = PLURALS[kind];
  if (known) return known;
  const k = kind.toLowerCase();
  if (k.endsWith("s")) return `${k}es`;
  if (/[^aeiou]y$/.test(k)) return `${k.slice(0, -1)}ies`;
  return `${k}s`;
}

export const labelsOf = (o: Obj): Record<string, string> => {
  const out: Record<string, string> = {};
  const raw = dig(o, "metadata", "labels");
  if (isObj(raw)) for (const [k, v] of Object.entries(raw)) out[k] = String(v);
  return out;
};

export const kindOf = (o: Obj) => str(o["kind"]);
export const nameOf = (o: Obj) => str(dig(o, "metadata", "name"));
export const groupOf = (o: Obj) => {
  const v = str(o["apiVersion"], "v1");
  return v.includes("/") ? (v.split("/")[0] ?? "") : "";
};

/** A controller's pod template as a Pod, so Pod rules can be applied the way Kyverno autogen does. */
export function podView(o: Obj): Obj | null {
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

export function imagesOf(o: Obj): string[] {
  const pod = kindOf(o) === "Pod" ? o : podView(o);
  if (!pod) return [];
  return ["containers", "initContainers", "ephemeralContainers"].flatMap((key) =>
    list(dig(pod, "spec", key)).flatMap((c) => (isObj(c) && typeof c["image"] === "string" ? [c["image"]] : [])),
  );
}

export interface Env {
  admission: AdmissionInput;
  staticInputs: StaticInputs;
  nsLabels: NamespaceSnapshots;
  signed: string[];
  exceptions: Obj[];
  celExceptions: Obj[];
  paramDocs: Obj[];
  resourceLists: ReturnType<typeof parseResourceLists>;
}

export interface RunOut {
  status: RuleStatus;
  message: L;
  changes?: MergeChange[];
  evidence?: RuleResult["evidence"];
  obj?: Obj;
  generated?: GenItem[];
}

export interface Unit {
  supportsUpdate?: boolean;
  policy: string;
  rule: string;
  type: RuleType;
  action: Action | null;
  /** Null when the rule does not apply to this resource. */
  run: (obj: Obj, ns: string, env: Env) => RunOut | null;
}

/** An input resource can be in scope, out of scope, or depend on an unknown caller. */
export type FilterMatch = boolean | string;

export function matchKyvernoNamespace(
  selector: unknown,
  o: Obj,
  ns: string,
  env: Env,
  ignoreInvalid: boolean,
  clusterMatch: boolean,
): FilterMatch {
  const invalid = selectorProblem(selector, true);
  if (invalid || !isObj(selector)) return ignoreInvalid ? true : `namespaceSelector.${invalid ?? "labelSelector"}`;
  if (kindOf(o) === "Namespace")
    return matchSelector(selector, { ...labelsOf(o), [NAMESPACE_NAME]: nameOf(o) });
  if (!ns) return clusterMatch;
  const result = namespaceLabelMatch(selector, ns, env.nsLabels.get(ns));
  return typeof result === "string" ? `namespaceSelector: ${result}` : result;
}

export function invalidSelectorAt(container: unknown, keys: string[]): string | null {
  for (const key of keys) {
    const issue = invalidSelectorExpression(dig(container, key));
    if (issue) return `${key}.${issue}`;
  }
  return null;
}

export const toAction = (v: unknown): Action => {
  const s = String(v).toLowerCase();
  return s === "enforce" ? "Enforce" : s === "warn" ? "Warn" : "Audit";
};

export const SECRET_FIELDS = new Set(["data", "stringData"]);
export const redactSecrets = (o: Obj, secret: boolean): Obj => {
  if (!secret) return o;
  const copy = { ...o };
  for (const key of SECRET_FIELDS) delete copy[key];
  return copy;
};

/** Keep a single, paths-only indicator for each changed Secret payload field. */
export function describeChanges(changes: MergeChange[], secret: boolean): string[] {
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

export const unsupported = (what: string): RunOut => ({
  status: "error",
  message: l(`Chưa mô phỏng được: ${what}.`, `Not simulated yet: ${what}.`),
});

export const PASS = l("Đạt.", "Passed.");
