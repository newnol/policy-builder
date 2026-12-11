import { registerNetworkHelpers } from "./cel-network";
import { registerURL } from "./cel-url";

import type { Environment } from "@marcbachmann/cel-js";

class Quantity {
  constructor(readonly nano: bigint) {}
}
const SCALE = 1_000_000_000n;
const INT_MAX = (1n << 63n) - 1n;
const INT_MIN = -(1n << 63n);
const DECIMAL = new Map(Object.entries({ n: -9, u: -6, m: -3, "": 0, k: 3, M: 6, G: 9, T: 12, P: 15, E: 18 }));
const BINARY = new Map(["Ki", "Mi", "Gi", "Ti", "Pi", "Ei"].map((suffix, i) => [suffix, 10 * (i + 1)]));

function parseQuantity(input: string): Quantity | null {
  const match = /^([+-]?)(\d*(?:\.\d*)?)([eE][+-]?\d+|[A-Za-z]*)$/.exec(input);
  if (match?.[0].length !== input.length || !/\d/.test(match[2]!)) return null;
  const [, sign, numeric, suffix] = match as unknown as [string, string, string, string];
  const signedExp = /^[eE][+-]?\d+$/.test(suffix) ? Number(suffix.slice(1)) : undefined;
  const decimal = signedExp ?? DECIMAL.get(suffix);
  const binary = BINARY.get(suffix);
  if (decimal === undefined && binary === undefined) return null;
  if (input.length > 256 || Math.abs(decimal ?? 0) > 256)
    throw new Error("Quantity outside offline simulation limits");
  const [whole, fraction = ""] = numeric.split(".");
  const magnitude = BigInt(whole + fraction);
  const numerator = binary === undefined ? magnitude : magnitude << BigInt(binary);
  const power = (decimal ?? 0) + 9 - fraction.length;
  const denom = power < 0 ? 10n ** BigInt(-power) : 1n;
  const nano = power >= 0 ? numerator * 10n ** BigInt(power) : (numerator + denom - 1n) / denom;
  const capped = binary !== undefined && nano > INT_MAX * SCALE ? INT_MAX * SCALE : nano;
  return new Quantity(sign === "-" ? -capped : capped);
}

function asInteger(q: Quantity): bigint {
  if (!isInteger(q)) throw new Error("Quantity cannot be represented as int64 without loss");
  return q.nano / SCALE;
}
const isInteger = (q: Quantity): boolean =>
  q.nano % SCALE === 0n && q.nano >= INT_MIN * SCALE && q.nano <= INT_MAX * SCALE;

class ImageReference {
  constructor(readonly registry: string, readonly repository: string, readonly tag: string) {}
}

// Scope to verified tag references; digests and uncommon registry forms stay Unknown.
function image(input: string): ImageReference {
  if (input.length > 300 || input.includes("@"))
    throw new Error("Image reference outside offline simulation limits");
  const parts = input.split("/");
  let registry = "index.docker.io";
  const domain = parts[0] ?? "";
  if (parts.length > 1 && (domain.includes(".") || domain.includes(":") || domain === "localhost")) {
    if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)*(?::\d+)?$/.test(domain))
      throw new Error("Unsupported image registry");
    registry = parts.shift()!;
    if (registry === "docker.io") registry = "index.docker.io";
  }
  const last = parts.pop() ?? "";
  const [name, tag = "latest", extra] = last.split(":");
  parts.push(name ?? "");
  const repo = parts.join("/");
  if (extra !== undefined || !parts.every(part => /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/.test(part)) ||
      !/^\w[\w.-]{0,127}$/.test(tag) || repo.length > 255)
    throw new Error("Invalid or unsupported image reference");
  return new ImageReference(registry, registry === "index.docker.io" && parts.length === 1 ? `library/${repo}` : repo, tag);
}

class CelSets { readonly library = "sets"; }
export const offlineSets = new CelSets();

function scalarEqual(a: unknown, b: unknown): boolean {
  const scalar = (v: unknown) => v === null || ["boolean", "number", "bigint", "string"].includes(typeof v);
  if (!scalar(a) || !scalar(b)) throw new Error("Non-scalar CEL set comparison is not simulated");
  if (typeof a === "number" && typeof b === "bigint") return Number.isInteger(a) && BigInt(a) === b;
  if (typeof b === "number" && typeof a === "bigint") return Number.isInteger(b) && BigInt(b) === a;
  return a === b;
}

function compareQuantity(a: Quantity, b: Quantity): bigint {
  if (a.nano < b.nano) return -1n;
  return a.nano > b.nano ? 1n : 0n;
}

export function registerKyvernoOfflineHelpers(env: Environment): Environment {
  env.registerType("Quantity", Quantity);
  // CEL derives != from the same overload. Compare canonical quantities, not JS identity.
  env.registerOperator("Quantity == Quantity: bool", (a: Quantity, b: Quantity) => a.nano === b.nano);
  env.registerFunction("Quantity.asApproximateFloat(): double", (q: Quantity) => {
    const value = Number(q.nano / SCALE) + Number(q.nano % SCALE) / Number(SCALE);
    if (!Number.isFinite(value)) throw new Error("Quantity outside finite offline float range");
    return value;
  });

  env.registerFunction("quantity(string): Quantity", (value: string) => {
    const result = parseQuantity(value);
    if (result === null) throw new Error("Invalid Kubernetes quantity");
    return result;
  });
  env.registerFunction("isQuantity(string): bool", (value: string) => parseQuantity(value) !== null);
  env.registerFunction("Quantity.isInteger(): bool", isInteger);
  env.registerFunction("Quantity.asInteger(): int", asInteger);
  env.registerFunction("Quantity.isLessThan(Quantity): bool", (a: Quantity, b: Quantity) => a.nano < b.nano);
  env.registerFunction("Quantity.isGreaterThan(Quantity): bool", (a: Quantity, b: Quantity) => a.nano > b.nano);
  env.registerFunction("Quantity.compareTo(Quantity): int", (a: Quantity, b: Quantity) => compareQuantity(a, b));
  env.registerFunction("Quantity.add(Quantity): Quantity", (a: Quantity, b: Quantity) => new Quantity(a.nano + b.nano));
  env.registerFunction("Quantity.sub(Quantity): Quantity", (a: Quantity, b: Quantity) => new Quantity(a.nano - b.nano));
  env.registerFunction("Quantity.add(int): Quantity", (a: Quantity, b: bigint) => new Quantity(a.nano + b * SCALE));
  env.registerFunction("Quantity.sub(int): Quantity", (a: Quantity, b: bigint) => new Quantity(a.nano - b * SCALE));

  env.registerType("ImageReference", ImageReference);
  env.registerFunction("image(string): ImageReference", image);
  env.registerFunction("ImageReference.registry(): string", (ref: ImageReference) => ref.registry);
  env.registerFunction("ImageReference.repository(): string", (ref: ImageReference) => ref.repository);
  env.registerFunction("ImageReference.tag(): string", (ref: ImageReference) => ref.tag);
  env.registerType("CelSets", CelSets);
  env.registerVariable("sets", "CelSets");
  env.registerFunction("CelSets.contains(list, list): bool", (_: CelSets, a: unknown[], b: unknown[]) =>
    b.every(value => a.some(entry => scalarEqual(entry, value))));
  env.registerFunction("CelSets.equivalent(list, list): bool", (_: CelSets, a: unknown[], b: unknown[]) =>
    b.every(value => a.some(entry => scalarEqual(entry, value))) &&
    a.every(value => b.some(entry => scalarEqual(entry, value))));
  env.registerFunction("CelSets.intersects(list, list): bool", (_: CelSets, a: unknown[], b: unknown[]) =>
    b.some(value => a.some(entry => scalarEqual(entry, value))));
  registerURL(env);
  registerNetworkHelpers(env);
  return env;
}
