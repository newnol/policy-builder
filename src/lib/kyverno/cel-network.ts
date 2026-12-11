import { Optional, type Environment } from "@marcbachmann/cel-js";

class Address {
  constructor(readonly width: number, readonly bits: bigint) {}
}

function address(input: string): Address | null {
  if (/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(input) && !/\s/.test(input)) {
    const bytes = input.split(".").map(Number);
    if (bytes.some(n => n > 255)) return null;
    return new Address(32, bytes.reduce((bits, n) => (bits << 8n) | BigInt(n), 0n));
  }
  if (!/^[\da-fA-F:]+$/.test(input) || !input.includes(":") || /\s/.test(input)) return null;
  const [left = "", right, extra] = input.split("::");
  if (extra !== undefined) return null;
  const lhs = left ? left.split(":") : [];
  const rhs = right ? right.split(":") : [];
  const count = lhs.length + rhs.length;
  if ((right === undefined && count !== 8) || (right !== undefined && count >= 8)) return null;
  const groups = [...lhs, ...new Array<string>(8 - count).fill("0"), ...rhs];
  if (!groups.every(v => /^[\da-fA-F]{1,4}$/.test(v))) return null;
  const bits = groups.reduce((value, v) => (value << 16n) | BigInt(`0x${v}`), 0n);
  if (bits >> 32n === 0xffffn) return null; // Kyverno rejects IPv4-mapped IPv6.
  return new Address(128, bits);
}

class Prefix {
  constructor(readonly ip: Address, readonly length: number) {}
  contains(other: Address): boolean {
    if (this.ip.width !== other.width) return false;
    const shift = BigInt(this.ip.width - this.length);
    return this.ip.bits >> shift === other.bits >> shift;
  }
  masked(): Prefix {
    const shift = BigInt(this.ip.width - this.length);
    return new Prefix(new Address(this.ip.width, (this.ip.bits >> shift) << shift), this.length);
  }
}

function prefix(input: string): Prefix | null {
  const [value = "", length, extra] = input.split("/");
  const ip = address(value);
  if (!ip || extra !== undefined || !length || !/^(0|[1-9]\d{0,2})$/.test(length) || /\s/.test(length) ||
      Number(length) > ip.width) return null;
  return new Prefix(ip, Number(length));
}

function required<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`Invalid ${label}`);
  return value;
}

class RegexLibrary { readonly library = "regex"; }
export const offlineRegex = new RegexLibrary();

export function hasNonAscii(value: string): boolean {
  return [...value].some(char => char.charCodeAt(0) > 127);
}

export function hasAsciiControls(value: string): boolean {
  return [...value].some(char => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

// Match the RE2 result only for a bounded subset; reject captures, alternation,
// inline flags and potentially expensive patterns rather than using unchecked JS regex.
function extract(input: string, pattern: string): Optional {
  if (input.length > 4096 || hasNonAscii(input) || /[\v\r]/.test(input) || pattern.length > 128)
    throw new Error("Regex extraction outside offline simulation limits");
  const expression = /^(?:\^)?(?:[A-Za-z0-9_ :/@,!=#%-]|\\[\\dDwWsS.-]|\x5b[A-Za-z0-9_-]+\x5d|\.[*+?]?|[*+?])*(?:\$)?$/;
  if (!expression.test(pattern) || hasAsciiControls(pattern) ||
      (pattern.match(/[*+?]/g)?.length ?? 0) > 1)
    throw new Error("Unsupported regex extraction pattern");
  // JS '$' accepts a final newline; Go RE2 '$' matches the true end of input.
  const strictEnd = pattern.endsWith("$") ? pattern.slice(0, -1) + String.raw`(?![\s\S])` : pattern;
  const match = new RegExp(strictEnd).exec(input);
  return match ? Optional.of(match[0]) : Optional.none();
}

export function registerNetworkHelpers(env: Environment): void {
  env.registerType("CelAddress", Address);
  env.registerType("CelPrefix", Prefix);
  // Embedded non-mapped IPv4 tails are valid in Go; do not mislabel them invalid here.
  const checkIP = (value: string) => {
    if (value.includes(":") && value.includes(".") && !/^::ffff:/i.test(value))
      throw new Error("IPv6 with an embedded IPv4 tail is not simulated");
    return address(value);
  };
  const checkCIDR = (value: string) => {
    checkIP(value.split("/")[0] ?? "");
    return prefix(value);
  };
  env.registerFunction("isIP(string): bool", (v: string) => checkIP(v) !== null);
  env.registerFunction("ip(string): CelAddress", (v: string) => required(checkIP(v), "IP address"));
  env.registerFunction("CelAddress.family(): int", (v: Address) => v.width === 32 ? 4n : 6n);
  env.registerFunction("CelAddress.isLoopback(): bool", (v: Address) => v.width === 32 ? v.bits >> 24n === 127n : v.bits === 1n);
  env.registerFunction("CelAddress.isUnspecified(): bool", (v: Address) => v.bits === 0n);
  env.registerFunction("isCIDR(string): bool", (v: string) => checkCIDR(v) !== null);
  env.registerFunction("cidr(string): CelPrefix", (v: string) => required(checkCIDR(v), "CIDR"));
  env.registerFunction("CelPrefix.ip(): CelAddress", (v: Prefix) => v.ip);
  env.registerFunction("CelPrefix.masked(): CelPrefix", (v: Prefix) => v.masked());
  env.registerFunction("CelPrefix.prefixLength(): int", (v: Prefix) => BigInt(v.length));
  env.registerFunction("CelPrefix.containsIP(CelAddress): bool", (a: Prefix, b: Address) => a.contains(b));
  env.registerFunction("CelPrefix.containsIP(string): bool", (a: Prefix, b: string) => a.contains(required(checkIP(b), "IP address")));
  const containsCIDR = (a: Prefix, b: Prefix) => b.length >= a.length && a.contains(b.ip);
  env.registerFunction("CelPrefix.containsCIDR(CelPrefix): bool", containsCIDR);
  env.registerFunction("CelPrefix.containsCIDR(string): bool", (a: Prefix, b: string) => containsCIDR(a, required(checkCIDR(b), "CIDR")));
  env.registerType("RegexLibrary", RegexLibrary);
  env.registerVariable("regex", "RegexLibrary");
  env.registerFunction("RegexLibrary.extract(string, string): optional<string>", (_: RegexLibrary, input: string, pattern: string) => extract(input, pattern));
}
