import { isObj, quantity } from "./pattern";

type Verdict = boolean | undefined;

const durationUnits: Record<string, bigint> = {
  h: 3_600_000_000_000n,
  m: 60_000_000_000n,
  s: 1_000_000_000n,
  ms: 1_000_000n,
  us: 1_000n,
  µs: 1_000n,
  μs: 1_000n,
  ns: 1n,
};

// Exact arithmetic: do not silently round a quantity or duration into a match.
function scaled(whole: string, fraction: string, scale: bigint): bigint | undefined {
  if (whole.length + fraction.length > 24) return undefined;
  const divisor = 10n ** BigInt(fraction.length);
  const n = BigInt(whole + fraction || "0") * scale;
  return n % divisor === 0n ? n / divisor : undefined;
}

function duration(v: unknown): bigint | undefined {
  if (typeof v === "number") {
    // Upstream truncates fractional numeric seconds. Do not guess.
    return Number.isSafeInteger(v) && Math.abs(v) <= 9_223_372_036
      ? BigInt(v) * durationUnits["s"]!
      : undefined;
  }
  if (typeof v !== "string" || v.length > 128) return undefined;
  const s = v.replace(/^[+-]/, "");
  if (s === "0") return 0n;
  if (!s) return undefined;
  const part = /(\d+(?:\.\d*)?|\.\d+)(ns|us|µs|μs|ms|s|m|h)/gy;
  let total = 0n;
  while (part.lastIndex < s.length) {
    const m = part.exec(s);
    if (!m) return undefined;
    const [w = "", f = ""] = m[1]!.split(".");
    const n = scaled(w, f, durationUnits[m[2]!]!);
    if (n === undefined) return undefined;
    total += n;
  }
  const result = v.startsWith("-") ? -total : total;
  return result >= -(1n << 63n) && result < 1n << 63n ? result : undefined;
}

function quantityNanos(v: string): bigint | undefined {
  const m = /^(-?)(\d+)(?:\.(\d+))?([a-zA-Z]*)$/.exec(v);
  if (!m) return undefined;
  const unit = quantity("1" + m[4]);
  if (!Number.isFinite(unit)) return undefined;
  const n = scaled(m[2]!, m[3] ?? "", BigInt(Math.round(unit * 1000)) * 1_000_000n);
  // Bounds beyond the Kubernetes signed quantity range are not simulated.
  if (n === undefined || n > ((1n << 63n) - 1n) * 1_000_000_000n) return undefined;
  return m[1] ? -n : n;
}

type Num = number | bigint;
function numbers(a: unknown, b: unknown, durationOnly: boolean): [Num, Num] | undefined {
  // Kyverno tries durations before quantities for unit-bearing strings
  // (notably 'm' can mean minutes or milli-units).
  if (durationOnly || typeof a === "string" || typeof b === "string") {
    const x = duration(a),
      y = duration(b);
    if (x !== undefined && y !== undefined) return [x, y];
    if (durationOnly) return undefined;
  }
  if (typeof a === "string" && typeof b === "string") {
    const x = quantityNanos(a),
      y = quantityNanos(b);
    return x === undefined || y === undefined ? undefined : [x, y];
  }
  const decimal = (x: unknown) =>
    typeof x === "number"
      ? x
      : typeof x === "string" && /^-?\d+(?:\.\d+)?$/.test(x)
        ? Number(x)
        : NaN;
  const x = decimal(a),
    y = decimal(b);
  return Number.isFinite(x) &&
    Number.isFinite(y) &&
    Math.abs(x) <= Number.MAX_SAFE_INTEGER &&
    Math.abs(y) <= Number.MAX_SAFE_INTEGER
    ? [x, y]
    : undefined;
}

function isLiteral(v: unknown): v is string | number | boolean {
  return (
    (typeof v === "string" && !v.includes("{{") && !v.includes("}}")) ||
    (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER) ||
    typeof v === "boolean"
  );
}

function equality(a: unknown, b: unknown): Verdict {
  if (!isLiteral(a) || !isLiteral(b)) return undefined;
  if (typeof a === "boolean" || typeof b === "boolean")
    return typeof a === typeof b ? a === b : undefined;
  if (typeof b === "string" && /[*?\\]/.test(b)) return undefined;
  if (a === b) return true;
  // Mixed-type Equals has type-dependent conversions; don't coerce blindly.
  if (typeof a !== typeof b) return undefined;
  if (typeof a === "number") return false;
  if (typeof b !== "string") return undefined;
  const pair = numbers(a, b, false);
  if (pair) return pair[0] === pair[1];
  // Quantity or duration syntax outside the supported parser could compare equal.
  return /^[+\-.\d]/.test(a) ? undefined : false;
}

function membership(op: string, key: unknown, value: unknown): Verdict {
  const legacy = op === "In" || op === "NotIn";
  const keys: unknown[] = Array.isArray(key) ? key : [key];
  const values: unknown[] = Array.isArray(value) ? value : [value];
  const simple = (v: unknown) =>
    isLiteral(v) &&
    (typeof v !== "string" || !/[*?\\]/.test(v)) &&
    (typeof v !== "number" || Number.isSafeInteger(v));
  if (!keys.every(simple) || !values.every(simple)) return undefined;
  // Upstream may parse a scalar RHS as JSON or a range instead of a singleton.
  // Accept plain names; represent numeric / boolean candidates using real YAML lists.
  if (!Array.isArray(value)) {
    if (
      typeof value !== "string" ||
      !/^[a-zA-Z_][a-zA-Z0-9._-]*$/.test(value) ||
      ["false", "true", "null"].includes(value)
    )
      return undefined;
    if (legacy) {
      if (Array.isArray(key) || String(key) !== value) return undefined;
      return op === "In";
    }
  }
  if (legacy && Array.isArray(key) && ![...keys, ...values].every((v) => typeof v === "string"))
    return undefined;
  const candidates = new Set(values.map(String));
  const hit = (v: unknown) => candidates.has(String(v));
  switch (op) {
    case "AnyIn":
      return keys.some(hit);
    case "AllIn":
    case "In":
      return keys.every(hit);
    case "AnyNotIn":
    case "NotIn":
      return keys.some((v) => !hit(v));
    case "AllNotIn":
      return keys.every((v) => !hit(v));
    default:
      return undefined;
  }
}

function condition(v: unknown): Verdict {
  if (
    !isObj(v) ||
    Object.keys(v).some((k) => !["key", "operator", "value", "message"].includes(k)) ||
    ("message" in v && typeof v["message"] !== "string")
  )
    return undefined;
  const op = v["operator"],
    a = v["key"],
    b = v["value"];
  if (typeof op !== "string") return undefined;
  if (op === "Equals" || op === "NotEquals") {
    const eq = equality(a, b);
    return eq === undefined ? undefined : op === "Equals" ? eq : !eq;
  }
  if (["In", "NotIn", "AnyIn", "AllIn", "AnyNotIn", "AllNotIn"].includes(op))
    return membership(op, a, b);
  const m = /^(Duration)?(GreaterThan|LessThan)(OrEquals)?$/.exec(op);
  if (!m || !isLiteral(a) || !isLiteral(b)) return undefined;
  const pair = numbers(a, b, !!m[1]);
  if (!pair) return undefined;
  const [x, y] = pair;
  return m[2] === "GreaterThan" ? (m[3] ? x >= y : x > y) : m[3] ? x <= y : x < y;
}

function group(entries: unknown, any: boolean): Verdict {
  if (!Array.isArray(entries) || !entries.length) return undefined;
  const results = entries.map(condition);
  // Even a short-circuited variable/malformed condition is outside our advertised subset.
  return results.includes(undefined)
    ? undefined
    : any
      ? results.includes(true)
      : !results.includes(false);
}

/** Whether the conditions hold; undefined means unsupported, never a rejection or a clean pass. */
export function evaluateLiteralConditions(conditions: unknown): Verdict {
  if (Array.isArray(conditions)) return group(conditions, false);
  if (!isObj(conditions)) return undefined;
  const keys = Object.keys(conditions);
  if (!keys.length || keys.some((k) => k !== "any" && k !== "all")) return undefined;
  const results = keys.map((k) => group(conditions[k], k === "any"));
  return results.includes(undefined) ? undefined : !results.includes(false);
}

/** Messages from true conditions, in authored order, after the group is known to deny. */
export function matchedDenyMessages(conditions: unknown): string[] {
  if (evaluateLiteralConditions(conditions) !== true) return [];
  if (!Array.isArray(conditions) && !isObj(conditions)) return [];
  const groups = Array.isArray(conditions) ? [conditions] : Object.values(conditions);
  return groups.flatMap((group) => Array.isArray(group)
    ? group.flatMap((entry) => isObj(entry) && condition(entry) === true &&
        typeof entry["message"] === "string" && entry["message"].trim() ? [entry["message"]] : [])
    : []);
}
