import type { Obj } from "./types";

export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const esc = (x: string) => x.replace(/[.+^${}()|[\]\\]/g, "\\$&");

/** Kyverno wildcard match: * = any run of characters, ? = one character. */
export function glob(pattern: string, value: string): boolean {
  const re = pattern
    .split("*")
    .map((part) => part.split("?").map(esc).join("."))
    .join(".*");
  return new RegExp(`^${re}$`).test(value);
}

const UNITS: Record<string, number> = {
  m: 1e-3,
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
};

/** Kubernetes quantity ("100m", "128Mi", "2") as a number, NaN when it is not one. */
export function quantity(v: unknown): number {
  if (typeof v === "number") return v;
  const m = /^(-?\d+(?:\.\d+)?)\s*([a-zA-Z]*)$/.exec(String(v).trim());
  if (!m) return NaN;
  const unit = m[2] ?? "";
  const mult = unit === "" ? 1 : UNITS[unit];
  return mult === undefined ? NaN : Number(m[1]) * mult;
}

const UNSUPPORTED_COMPARISON = Symbol("unsupported ordered comparison");

function matchTerm(value: unknown, term: string, strict: boolean): boolean {
  const m = /^(>=|<=|>|<|!)?\s*(.*)$/.exec(term);
  const op = m?.[1] ?? "";
  const rest = m?.[2] ?? term;
  if (op === ">" || op === "<" || op === ">=" || op === "<=") {
    const a = quantity(value);
    const b = quantity(rest);
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      if (strict) throw UNSUPPORTED_COMPARISON;
      return false;
    }
    return op === ">" ? a > b : op === "<" ? a < b : op === ">=" ? a >= b : a <= b;
  }
  if (value === null || value === undefined) return op === "!";
  if (typeof value === "object") return rest === "*" || rest === "?*";
  const hit = glob(rest, String(value));
  return op === "!" ? !hit : hit;
}

/** A leaf of a validate pattern: wildcards, !, comparisons, and | / & combinations. */
export function matchScalar(value: unknown, pattern: unknown, strict = false): boolean {
  if (typeof pattern !== "string") {
    if (pattern === null) return value === null || value === undefined;
    return value === pattern || String(value) === String(pattern);
  }
  return pattern.split("|").some((alt) => alt.split("&").every((term) => matchTerm(value, term.trim(), strict)));
}

type Walk = "pass" | "fail" | "skip";
const ANCHOR = /^(=|X|\^|\+|<)?\((.+)\)$/;

/** Classic validation shapes we cannot yet evaluate with reliable upstream parity. */
export function unsupportedValidationPattern(pattern: unknown, allowedGlobal?: Obj): string | undefined {
  if (Array.isArray(pattern)) {
    if (Array.isArray(pattern[0])) return "nested array pattern";
    return unsupportedValidationPattern(pattern[0], allowedGlobal);
  }
  if (isObj(pattern)) {
    if (pattern !== allowedGlobal && Object.keys(pattern).some((key) => ANCHOR.exec(key)?.[1] === "<")) return "global anchor";
    return Object.values(pattern).map((entry) => unsupportedValidationPattern(entry, allowedGlobal)).find(Boolean);
  }
  if (typeof pattern === "string") {
    for (const term of pattern.split(/[|&]/).map((value) => value.trim())) {
      const ordered = /^(?:>=|<=|>|<)\s*(.*)$/.exec(term);
      if (ordered && !Number.isFinite(quantity(ordered[1]))) return "ordered comparison unit";
      if (/^!?[+-]?(?:\d|\.\d)[^-]*-[+-]?(?:\d|\.\d)/.test(term)) return "range";
    }
  }
  return undefined;
}

/** Verified subset: one scalar global selector in a one-entry spec.containers pattern. */
export function classicContainerGlobal(pattern: unknown) {
  if (!isObj(pattern) || !isObj(pattern["spec"]) || !Array.isArray(pattern["spec"]["containers"])) return;
  const entries = pattern["spec"]["containers"];
  const entry: unknown = entries[0];
  if (entries.length !== 1 || !isObj(entry)) return;
  const anchors = Object.keys(entry).filter((key) => {
    const match = ANCHOR.exec(key);
    return match && (match[1] === undefined || match[1] === "<");
  });
  if (anchors.length !== 1) return;
  const anchor = anchors[0]!;
  const key = ANCHOR.exec(anchor)?.[2];
  const value = entry[anchor];
  if (!anchor.startsWith("<") || !key || /[*?]/.test(key) || typeof value !== "string" || /^[<>]/.test(value)) return;
  return { entry, key, value };
}

function walk(res: unknown, pat: unknown, path: string, out: { path: string | null; strict?: boolean }): Walk {
  const fail = (p: string): Walk => {
    out.path ??= p;
    return "fail";
  };
  if (Array.isArray(pat)) {
    if (!Array.isArray(res)) return fail(path);
    const first: unknown = pat[0];
    if (first === undefined) return out.strict ? fail(path) : "pass";
    if (isObj(first)) {
      let matched = res.length === 0;
      for (const [i, el] of res.entries()) {
        const result = walk(el, first, `${path}[${i}]`, out);
        if (result === "fail") return "fail";
        if (result === "pass") matched = true;
      }
      return matched ? "pass" : "skip";
    }
    for (const [i, el] of res.entries()) {
      const entries: unknown[] = out.strict ? [first] : pat;
      if (!entries.some((p) => matchScalar(el, p, out.strict))) return fail(`${path}[${i}]`);
    }
    return "pass";
  }
  if (isObj(pat)) {
    if (!isObj(res)) return fail(path);
    const entries = Object.entries(pat).map(([k, v]) => {
      const m = ANCHOR.exec(k);
      return { key: m?.[2] ?? k, anchor: m ? (m[1] ?? "()") : "", v };
    });
    const keysFor = (key: string) => /[*?]/.test(key)
      ? Object.keys(res).filter((candidate) => glob(key, candidate))
      : [key];
    // Conditional and global anchors decide whether the rest of this block applies at all.
    for (const { key, anchor, v } of entries) {
      if (anchor !== "()" && anchor !== "<") continue;
      const candidate = keysFor(key)[0];
      if (candidate === undefined || !(candidate in res) || walk(res[candidate], v, "", { path: null, strict: out.strict === true }) !== "pass") return "skip";
    }
    for (const { key, anchor, v } of entries) {
      const candidates = keysFor(key);
      const candidate = candidates[0];
      const at = path ? `${path}.${candidate ?? key}` : (candidate ?? key);
      const value = candidate === undefined ? undefined : res[candidate];
      const present = value !== undefined && value !== null;
      if (anchor === "()" || anchor === "<" || anchor === "+") continue;
      if (anchor === "X") {
        if (present) return fail(at);
      } else if (anchor === "^") {
        const list = value;
        const one: unknown = Array.isArray(v) ? v[0] : v;
        if (!Array.isArray(list) || !list.some((el) => walk(el, one, "", { path: null, strict: out.strict === true }) === "pass")) return fail(at);
      } else if (anchor === "=") {
        if (present && walk(value, v, at, out) === "fail") return "fail";
      } else {
        if (/[*?]/.test(key)) {
          // Ordinary wildcard keys need at least one matching key/value pair.
          if (!candidates.some((k) => res[k] != null && walk(res[k], v, "", { path: null, strict: out.strict === true }) !== "fail")) {
            return fail(at);
          }
        } else {
          if (!present) return fail(at);
          const result = walk(value, v, at, out);
          if (result !== "pass") return result;
        }
      }
    }
    return "pass";
  }
  return matchScalar(res, pat, out.strict) ? "pass" : fail(path);
}

/** Checks a resource against a Kyverno validate pattern; `path` is the first field that failed. */
export function matchPattern(resource: unknown, pattern: unknown, strict = false): {
  ok: boolean; status: Walk | "unsupported"; path: string | null;
} {
  const out = { path: null as string | null, strict };
  try {
    const global = strict ? classicContainerGlobal(pattern) : undefined;
    if (global && isObj(resource) && isObj(resource["spec"]) && Array.isArray(resource["spec"]["containers"])
      && resource["spec"]["containers"].length > 0
      && !resource["spec"]["containers"].some((entry: unknown) => isObj(entry) && global.key in entry
        && matchScalar(entry[global.key], global.value, true))) {
      return { ok: true, status: "skip", path: null };
    }
    const r = walk(resource, pattern, "", out);
    return { ok: r !== "fail", status: r, path: out.path };
  } catch (error) {
    if (error !== UNSUPPORTED_COMPARISON) throw error;
    return { ok: false, status: "unsupported", path: out.path };
  }
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

const SELECTOR_OPERATORS = new Set(["In", "NotIn", "Exists", "DoesNotExist"]);

export function invalidSelectorExpression(selector: unknown): string | null {
  if (!isObj(selector) || selector["matchExpressions"] === undefined) return null;
  const expressions = selector["matchExpressions"];
  if (!Array.isArray(expressions)) return "matchExpressions";
  for (const expression of expressions) {
    if (!isObj(expression)) return "matchExpressions";
    const operator = String(expression["operator"]);
    if (!SELECTOR_OPERATORS.has(operator)) return `matchExpressions.operator: ${operator}`;
  }
  return null;
}

/** Kubernetes LabelSelector; label values accept Kyverno wildcards. */
export function matchSelector(selector: unknown, labels: Record<string, string>): boolean {
  if (!isObj(selector)) return true;
  if (invalidSelectorExpression(selector)) return false;
  const want = selector["matchLabels"];
  if (isObj(want)) {
    for (const [k, v] of Object.entries(want)) {
      const have = labels[k];
      if (have === undefined || !glob(String(v), have)) return false;
    }
  }
  const exprs = selector["matchExpressions"];
  if (Array.isArray(exprs)) {
    for (const e of exprs) {
      if (!isObj(e)) continue;
      const have = labels[String(e["key"])];
      const values = strings(e["values"]);
      const op = String(e["operator"]);
      if (op === "In" && (have === undefined || !values.includes(have))) return false;
      if (op === "NotIn" && have !== undefined && values.includes(have)) return false;
      if (op === "Exists" && have === undefined) return false;
      if (op === "DoesNotExist" && have !== undefined) return false;
    }
  }
  return true;
}

const clean = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(clean);
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const [k, val] of Object.entries(v)) {
    const m = ANCHOR.exec(k);
    if (m && (m[1] === undefined || m[1] === "<")) continue;
    out[m?.[2] ?? k] = clean(val);
  }
  return out;
};

const conditionsHold = (target: unknown, patch: Obj): boolean => {
  for (const [k, v] of Object.entries(patch)) {
    const m = ANCHOR.exec(k);
    if (!m || (m[1] !== undefined && m[1] !== "<")) continue;
    const key = m[2] ?? k;
    if (!isObj(target) || !(key in target) || !matchPattern(target[key], v).ok) return false;
  }
  return true;
};

const hasCondition = (patch: Obj) =>
  Object.keys(patch).some((k) => {
    const m = ANCHOR.exec(k);
    return m !== null && (m[1] === undefined || m[1] === "<");
  });

export interface MergeChange {
  path: string;
  /** Structural key, not inferred from a display path containing dots or brackets. */
  rootKey: string | undefined;
  value: unknown;
}

/** Applies a strategic merge. The caller must redact sensitive changes before formatting them. */
export function strategicMerge(
  target: unknown,
  patch: unknown,
  path: string,
  changes: MergeChange[],
  rootKey?: string,
): unknown {
  const record = (path: string, value: unknown, key = rootKey) => changes.push({ path, rootKey: key, value });
  if (isObj(patch)) {
    if (!conditionsHold(target, patch)) return target;
    const base: Obj = isObj(target) ? { ...target } : {};
    for (const [k, v] of Object.entries(patch)) {
      const m = ANCHOR.exec(k);
      const key = m?.[2] ?? k;
      const at = path ? `${path}.${key}` : key;
      if (m && (m[1] === undefined || m[1] === "<")) continue;
      if (m?.[1] === "+") {
        if (base[key] === undefined) {
          base[key] = clean(v);
          record(at, base[key], rootKey ?? key);
        }
        continue;
      }
      // In strategic merge, null on a regular map entry is a deletion directive.
      if (!m && v === null) {
        if (Object.hasOwn(base, key)) {
          delete base[key];
          record(at, null, rootKey ?? key);
        }
        continue;
      }
      base[key] = strategicMerge(base[key], v, at, changes, rootKey ?? key);
    }
    return base;
  }
  if (Array.isArray(patch)) {
    if (!Array.isArray(target)) {
      const next = clean(patch);
      record(path, next);
      return next;
    }
    let list: unknown[] = [...target];
    for (const p of patch) {
      if (!isObj(p)) {
        if (!list.includes(p)) {
          list.push(p);
          record(`${path}[+]`, p);
        }
        continue;
      }
      if (hasCondition(p)) {
        list = list.map((el, i) => strategicMerge(el, p, `${path}[${i}]`, changes, rootKey));
        continue;
      }
      const i = list.findIndex((el) => isObj(el) && el["name"] !== undefined && el["name"] === p["name"]);
      if (i >= 0) list[i] = strategicMerge(list[i], p, `${path}[${i}]`, changes, rootKey);
      else {
        const added = clean(p);
        list.push(added);
        record(`${path}[+]`, added);
      }
    }
    return list;
  }
  if (target !== patch) record(path, patch);
  return patch;
}
