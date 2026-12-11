import { hasAsciiControls, hasNonAscii } from "./cel-network";
import type { Environment } from "@marcbachmann/cel-js";

class CelURL {
  constructor(readonly scheme: string, readonly host: string, readonly port: string, readonly escapedPath: string) {}
}

const INVALID_ESCAPE = /%(?![\da-fA-F]{2})/;

function hasNonNumericPort(authority: string): boolean {
  for (let i = authority.length - 1; i >= 0; i -= 1) {
    const char = authority.charAt(i);
    if (/\d/.test(char)) return false;
    if (char === ":" && i < authority.length - 1) return true;
  }
  return false;
}

function parseAuthority(input: string): { host: string; port: string } | null {
  const userEnd = input.lastIndexOf("@");
  const user = input.slice(0, userEnd);
  if (userEnd !== -1 && (INVALID_ESCAPE.test(user) || !/^[A-Za-z0-9!$&'()*+,;=._~:%@-]*$/.test(user))) return null;
  const authority = input.slice(userEnd + 1);
  if (authority.includes("%") || hasNonAscii(authority))
    throw new Error("Escaped or international URL authority is not simulated");
  const domain = /^(?:\[([\da-fA-F:.]+)\]|([A-Za-z0-9_.-]*))(?::(\d*))?$/.exec(authority);
  if (domain) return { host: domain[1] ?? domain[2] ?? "", port: domain[3] ?? "" };
  if (/\s|[\\<>"{}|^]/.test(authority) || hasNonNumericPort(authority)) return null;
  throw new Error("Non-standard URL authority is not simulated");
}

function escapePath(path: string): string {
  if (/^[A-Za-z0-9._~!$&'()*+,;=:@/%[\]-]*$/.test(path)) return path;
  const allowedByte = /^[A-Za-z0-9._~$&+,;=:@/-]$/;
  const encoder = new TextEncoder();
  return (path.match(/%[\da-fA-F]{2}|[\s\S]/gu) ?? []).map(part => {
    const bytes = part.startsWith("%") ? [Number.parseInt(part.slice(1), 16)] : encoder.encode(part);
    return [...bytes].map(byte => {
      const char = String.fromCodePoint(byte);
      return allowedByte.test(char) ? char : "%" + byte.toString(16).toUpperCase().padStart(2, "0");
    }).join("");
  }).join("");
}

// Unlike WHATWG URL, Go's CEL library preserves host case, an explicit port
// (including default ports), dot segments, and already-escaped path bytes.
function parseURL(input: string): CelURL | null {
  if (input.length > 4096) throw new Error("URL outside offline simulation limits");
  if (hasAsciiControls(input)) return null;
  const parts = /^([A-Za-z][A-Za-z0-9+.-]*:)?([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/.exec(input);
  if (!parts || INVALID_ESCAPE.test(parts[3] ?? "")) return null;
  const scheme = (parts[1] ?? "").slice(0, -1).toLowerCase();
  let path = parts[2] ?? "";
  if (!path.startsWith("/")) return scheme ? new CelURL(scheme, "", "", "") : null;
  let authority = { host: "", port: "" };
  if (scheme && path.startsWith("//")) {
    const slash = path.indexOf("/", 2);
    const parsed = parseAuthority(slash === -1 ? path.slice(2) : path.slice(2, slash));
    if (!parsed) return null;
    authority = parsed;
    path = slash === -1 ? "" : path.slice(slash);
  }
  if (INVALID_ESCAPE.test(path)) return null;
  return new CelURL(scheme, authority.host, authority.port, escapePath(path));
}

export function registerURL(env: Environment): void {
  env.registerType("CelURL", CelURL);
  env.registerFunction("isURL(string): bool", (input: string) => parseURL(input) !== null);
  env.registerFunction("url(string): CelURL", (input: string) => {
    const value = parseURL(input);
    if (!value) throw new Error("Invalid URL");
    return value;
  });
  env.registerFunction("CelURL.getScheme(): string", (url: CelURL) => url.scheme);
  env.registerFunction("CelURL.getHostname(): string", (url: CelURL) => url.host);
  env.registerFunction("CelURL.getPort(): string", (url: CelURL) => url.port);
  env.registerFunction("CelURL.getEscapedPath(): string", (url: CelURL) => url.escapedPath);
}
