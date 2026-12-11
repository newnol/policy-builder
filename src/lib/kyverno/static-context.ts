import { evaluateLiteralConditions } from "./deny-conditions";
import { isObj } from "./pattern";
import type { Obj } from "./types";

// Distinguish a known missing property (eligible for variable.default) from
// unsupported syntax or unavailable admission data (never eligible).
const MISSING = Symbol("missing");
export const UNRESOLVED = Symbol("unresolved");
const unsafe = (s: string) => ["__proto__", "constructor", "prototype"].includes(s);
const own = (v: unknown, k: string): v is Obj => isObj(v) && Object.hasOwn(v, k);
const only = (o: Obj, fields: string[]) => Object.keys(o).every((k) => fields.includes(k));

export interface StaticInputs {
  maps: Map<string, Obj | null>;
  userInfo: Obj | undefined;
}

export function staticInputs(resources: Obj[], context: Obj[]): StaticInputs {
  const maps = new Map<string, Obj | null>();
  for (const o of [...resources, ...context]) {
    const meta = o["metadata"];
    if (
      o["apiVersion"] !== "v1" ||
      o["kind"] !== "ConfigMap" ||
      !isObj(meta) ||
      typeof meta["name"] !== "string"
    )
      continue;
    const key = JSON.stringify([meta["namespace"] ?? "default", meta["name"]]);
    maps.set(key, maps.has(key) ? null : o);
  }
  // The context buffer may explicitly supply a synthetic admission caller.
  // Never infer the caller from spec.serviceAccountName (that is the workload).
  const inputs = context.filter((doc) => !doc["kind"] && own(doc, "request"));
  const request = inputs.length === 1 ? inputs[0]?.["request"] : undefined;
  const userInfo =
    own(request, "userInfo") && isObj(request["userInfo"]) ? request["userInfo"] : undefined;
  return { maps, userInfo };
}

interface Scope {
  values: Obj;
  secret: boolean;
  budget: number;
}

// Static JMESPath subset: an identifier (also quoted JSON identifiers),
// dotted keys and numeric indexes. No eval, custom functions or I/O.
function tokens(expression: string): (string | number)[] | null {
  const source = expression.trim();
  if (!source || source.length > 2048) return null;
  const key = /[A-Za-z_][A-Za-z0-9_]*|"(?:[^"\\]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"/y;
  const index = /\[[ \t\r\n]*(-?(?:0|[1-9]\d*))[ \t\r\n]*\]/y;
  const space = /[ \t\r\n]*/y;
  const result: (string | number)[] = [];
  let pos = 0;
  const skipSpace = () => {
    space.lastIndex = pos;
    space.exec(source);
    pos = space.lastIndex;
  };
  while (pos < source.length && result.length < 64) {
    skipSpace();
    if (source[pos] === "[") {
      index.lastIndex = pos;
      const m = index.exec(source);
      if (!m) return null;
      const n = Number(m[1]);
      if (!Number.isSafeInteger(n)) return null;
      result.push(n);
      pos = index.lastIndex;
    } else {
      if (pos) {
        if (source[pos++] !== ".") return null;
        skipSpace();
      }
      key.lastIndex = pos;
      const m = key.exec(source);
      if (!m) return null;
      let name = m[0];
      if (name.startsWith('"')) {
        try {
          name = JSON.parse(name) as string;
        } catch {
          return null;
        }
      }
      if (unsafe(name)) return null;
      result.push(name);
      pos = key.lastIndex;
    }
  }
  return pos === source.length ? result : null;
}

function lookup(expr: unknown, scope: Scope, source?: { local: unknown }): unknown {
  if (typeof expr !== "string") return UNRESOLVED;
  if (source && expr.trim() === "@") return source.local ?? MISSING;
  const parts = tokens(expr);
  if (!parts) return UNRESOLVED;
  let current: unknown = source ? source.local : scope.values;
  if (!source) {
    const [root, field, child] = parts;
    if (typeof root !== "string" || !own(current, root)) return UNRESOLVED;
    if (root === "request") {
      if (typeof field !== "string" || !own(current[root], field)) return UNRESOLVED;
      if (
        scope.secret &&
        field === "object" &&
        (!child || child === "data" || child === "stringData")
      )
        return UNRESOLVED;
    }
  }
  for (const part of parts) {
    if (typeof part === "number") {
      if (!Array.isArray(current)) return MISSING;
      current = current.at(part);
    } else {
      if (!own(current, part)) return MISSING;
      current = current[part];
    }
  }
  return current ?? MISSING;
}

const template = /\{\{\s*([^{}]+?)\s*\}\}/g;

// Full-field references retain JSON types. Mixed text accepts scalar values
// only. Never evaluate placeholders returned *by* a lookup: nested/dynamic
// substitutions and key substitutions are unsupported, not guessed.
export function substituteStatic(
  value: unknown,
  scope: Scope,
  message = false,
  depth = 0,
): unknown {
  if (--scope.budget < 0 || depth > 64) return UNRESOLVED;
  if (typeof value === "string") {
    if (!value.includes("{{")) return value;
    const matches = [...value.matchAll(template)];
    const remainder = value.replace(template, "");
    if (
      !matches.length ||
      remainder.includes("{{") ||
      remainder.includes("}}") ||
      value.includes("\\{{")
    )
      return message ? value : UNRESOLVED;
    let out = "",
      pos = 0;
    for (const m of matches) {
      const resolved = lookup(m[1], scope);
      const known =
        resolved !== MISSING && resolved !== UNRESOLVED && !hasTemplates(resolved, scope);
      if (known && m[0] === value && !message) return resolved;
      if (
        !known ||
        (typeof resolved !== "string" &&
          typeof resolved !== "number" &&
          typeof resolved !== "boolean")
      ) {
        if (!message) return UNRESOLVED;
        out += value.slice(pos, m.index) + m[0];
      } else {
        out += value.slice(pos, m.index) + String(resolved);
      }
      if (out.length > 131072) return message ? value : UNRESOLVED;
      pos = m.index! + m[0].length;
    }
    return out + value.slice(pos);
  }
  if (Array.isArray(value)) {
    const out = value.map((v) => substituteStatic(v, scope, false, depth + 1));
    return out.includes(UNRESOLVED) ? UNRESOLVED : out;
  }
  if (!isObj(value)) return value;
  const out: Obj = Object.create(null);
  for (const [key, v] of Object.entries(value)) {
    if (key.includes("{{") || unsafe(key)) return UNRESOLVED;
    const next = substituteStatic(v, scope, false, depth + 1);
    if (next === UNRESOLVED) return UNRESOLVED;
    out[key] = next;
  }
  return out;
}

function hasTemplates(value: unknown, scope: Scope, depth = 0): boolean {
  if (--scope.budget < 0 || depth > 64) return true;
  if (typeof value === "string") {
    scope.budget -= Math.ceil(value.length / 128);
    return scope.budget < 0 || value.includes("{{");
  }
  return (
    value !== null &&
    typeof value === "object" &&
    Object.entries(value).some(
      ([key, val]) => unsafe(key) || key.includes("{{") || hasTemplates(val, scope, depth + 1),
    )
  );
}

function getContext(entry: Obj, scope: Scope, inputs: StaticInputs): unknown {
  if (only(entry, ["name", "variable"]) && isObj(entry["variable"])) {
    const v = entry["variable"];
    if (!only(v, ["value", "jmesPath", "default"]) || (!own(v, "value") && !own(v, "jmesPath")))
      return UNRESOLVED;
    const value = substituteStatic(v["value"], scope);
    if (value === UNRESOLVED) return UNRESOLVED;
    if (!own(v, "jmesPath")) return value ?? UNRESOLVED;
    // Resolve fixture variables before parsing; the resulting expression still
    // has to be a static path. Do not open up a second templating/eval pass.
    const expression = substituteStatic(v["jmesPath"], scope);
    const result = lookup(expression, scope, own(v, "value") ? { local: value } : undefined);
    if (result === MISSING)
      return own(v, "default") ? substituteStatic(v["default"], scope) : UNRESOLVED;
    return result;
  }
  if (only(entry, ["name", "configMap"]) && isObj(entry["configMap"])) {
    const ref = entry["configMap"];
    if (!only(ref, ["name", "namespace"])) return UNRESOLVED;
    const name = substituteStatic(ref["name"], scope);
    const ns = substituteStatic(ref["namespace"], scope);
    if (typeof name !== "string" || !name || typeof ns !== "string" || !ns) return UNRESOLVED;
    return inputs.maps.get(JSON.stringify([ns, name])) ?? UNRESOLVED;
  }
  return UNRESOLVED;
}

export type Preparation = { scope: Scope } | { skip: true } | { error: string };

export function prepareStaticRule(
  rule: Obj,
  object: Obj,
  namespace: string,
  inputs: StaticInputs,
  iteration?: { element: unknown },
): Preparation {
  const request: Obj = {
    object,
    namespace,
    name: isObj(object["metadata"]) ? object["metadata"]["name"] : undefined,
    operation: "CREATE",
  };
  const values: Obj = Object.assign(Object.create(null), { request });
  if (inputs.userInfo) {
    request["userInfo"] = inputs.userInfo;
    const username = inputs.userInfo["username"];
    if (typeof username === "string" && username.length > 0) {
      const sa = /^system:serviceaccount:([^:]+):([^:]+)$/.exec(username);
      values["serviceAccountNamespace"] = sa?.[1] ?? "";
      values["serviceAccountName"] = sa?.[2] ?? "";
    }
  }
  if (iteration) values["element"] = iteration.element; // Only a real foreach caller may supply this.
  const scope: Scope = { values, secret: object["kind"] === "Secret", budget: 32768 };
  if (own(rule, "context")) {
    const entries = rule["context"];
    if (!Array.isArray(entries) || entries.length > 128) return { error: "context" };
    for (const entry of entries) {
      if (!isObj(entry) || typeof entry["name"] !== "string") return { error: "context" };
      const name = entry["name"];
      if (
        !name ||
        unsafe(name) ||
        [
          "request",
          "element",
          "serviceAccountName",
          "serviceAccountNamespace",
          "images",
          "image",
          "target",
          "elementIndex",
        ].includes(name)
      )
        return { error: "context.name" };
      const resolved = getContext(entry, scope, inputs);
      if (resolved === UNRESOLVED) return { error: "context" };
      values[name] = resolved;
    }
  }
  if (own(rule, "preconditions")) {
    const conditions = substituteStatic(rule["preconditions"], scope);
    const ok = conditions === UNRESOLVED ? undefined : evaluateLiteralConditions(conditions);
    if (ok === undefined) return { error: "preconditions" };
    if (!ok) return { skip: true };
  }
  return { scope };
}
