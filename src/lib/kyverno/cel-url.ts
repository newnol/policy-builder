import type { Environment } from "@marcbachmann/cel-js";

class CelURL {
  constructor(readonly scheme: string, readonly host: string, readonly port: string, readonly escapedPath: string) {}
}

// Unlike WHATWG URL, Go's CEL library preserves host case, an explicit port
// (including default ports), dot segments, and already-escaped path bytes.
function parseURL(input: string): CelURL | null {
  if (input.length > 4096) throw new Error("URL outside offline simulation limits");
  if (/[\u0000-\u001f\u007f]/.test(input)) return null;
  const parts = /^([A-Za-z][A-Za-z0-9+.\-]*:)?([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/.exec(input);
  if (!parts) return null;
  const scheme = (parts[1] ?? "").slice(0, -1).toLowerCase();
  let path = parts[2] ?? "";
  const invalidEscape = /%(?![A-Fa-f0-9]{2})/;
  if (invalidEscape.test(parts[3] ?? "")) return null;
  if (!scheme && !path.startsWith("/")) return null;
  if (scheme && !path.startsWith("/")) return new CelURL(scheme, "", "", "");
  let host = "";
  let port = "";
  if (scheme && path.startsWith("//")) {
    const slash = path.indexOf("/", 2);
    let authority = slash === -1 ? path.slice(2) : path.slice(2, slash);
    path = slash === -1 ? "" : path.slice(slash);
    const userEnd = authority.lastIndexOf("@");
    if (userEnd !== -1) {
      const user = authority.slice(0, userEnd);
      if (invalidEscape.test(user) || !/^[A-Za-z0-9!$&'()*+,;=._~:%@-]*$/.test(user)) return null;
      authority = authority.slice(userEnd + 1);
    }
    if (authority.includes("%") || /[^\x00-\x7f]/.test(authority))
      throw new Error("Escaped or international URL authority is not simulated");
    const domain = /^(?:\[([0-9a-fA-F:.]+)\]|([A-Za-z0-9_.-]*))(?::(\d*))?$/.exec(authority);
    if (!domain) {
      if (/\s|[\\<>"{}|^]/.test(authority) || /:[^\d]+$/.test(authority)) return null;
      throw new Error("Non-standard URL authority is not simulated");
    }
    host = domain[1] ?? domain[2] ?? "";
    port = domain[3] ?? "";
  }
  if (invalidEscape.test(path)) return null;
  const allowedRaw = /^[A-Za-z0-9\-._~!$&'()*+,;=:@/%\[\]]*$/;
  const allowedByte = /^[A-Za-z0-9\-._~$&+,;=:@/]$/;
  const escapedPath = allowedRaw.test(path) ? path : (path.match(/%[\da-fA-F]{2}|[\s\S]/gu) ?? []).map(part => {
    const bytes = part.startsWith("%") ? [Number.parseInt(part.slice(1), 16)] : new TextEncoder().encode(part);
    return [...bytes].map(byte => {
      const char = String.fromCharCode(byte);
      return allowedByte.test(char) ? char : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }).join("");
  }).join("");
  return new CelURL(scheme, host, port, escapedPath);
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
