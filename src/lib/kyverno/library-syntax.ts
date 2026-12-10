import { isPair, isScalar, parseDocument, visit, type Scalar } from "yaml";

type Syntax = "key" | "string" | "literal" | "call" | "operator";
type Range = { from: number; to: number; syntax: Syntax };
export type PolicySyntaxPart = { offset: number; text: string; syntax?: Syntax };

const doubleQuoted = /"(?:\\[^\r\n]|[^"\\\r\n])*"/y;
const singleQuoted = /'(?:\\[^\r\n]|[^'\\\r\n])*'/y;
const hexNumber = /0[xX][\da-fA-F]+[uU]?/y;
const decimalNumber = /\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[uU]?/y;
const identifier = /[A-Za-z_]\w*/y;
const callSuffix = /[ \t]*\(/y;
const pairOperators = new Set(["&&", "||", "==", "!=", "<=", ">="]);
const literalWords = new Set(["true", "false", "null"]);
const celFields = new Set(["expression", "messageExpression"]);

function matchAt(pattern: RegExp, text: string, at: number) {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0];
}

function wordSyntax(word: string, source: string, end: number): Syntax | undefined {
  if (word === "in") return "operator";
  if (literalWords.has(word)) return "literal";
  return matchAt(callSuffix, source, end) ? "call" : undefined;
}

function tokenAt(source: string, at: number): { length: number; syntax?: Syntax | undefined } {
  const char = source.charAt(at);
  const word = matchAt(identifier, source, at);
  if (word) return { length: word.length, syntax: wordSyntax(word, source, at + word.length) };

  const quote = char === '"' ? doubleQuoted : singleQuoted;
  if (char === '"' || char === "'") {
    const string = matchAt(quote, source, at);
    if (string) return { length: string.length, syntax: "string" };
  }
  const number = matchAt(hexNumber, source, at) ?? matchAt(decimalNumber, source, at);
  if (number) return { length: number.length, syntax: "literal" };

  const pair = source.slice(at, at + 2);
  if (pair === "//") {
    const newline = source.indexOf("\n", at);
    return { length: (newline < 0 ? source.length : newline) - at };
  }
  if (pairOperators.has(pair)) return { length: 2, syntax: "operator" };
  return { length: 1, syntax: "!<>+*?%/=:-".includes(char) ? "operator" : undefined };
}

/** Source offsets for presentation only; never evaluates or rewrites CEL. */
export function editorCelTokens(source: string) {
  const ranges: { from: number; to: number; syntax: Syntax | "variable" }[] = [];
  for (let at = 0; at < source.length;) {
    const token = tokenAt(source, at);
    const syntax = token.syntax ?? (/[A-Za-z_]/.test(source.charAt(at)) ? "variable" : undefined);
    if (syntax) ranges.push({ from: at, to: at + token.length, syntax });
    at += token.length;
  }
  return ranges;
}

function celRanges(raw: string, from: number, to: number, ranges: Range[]) {
  const snippet = raw.slice(from, to);
  for (let at = 0; at < snippet.length;) {
    const token = tokenAt(snippet, at);
    if (token.syntax)
      ranges.push({ from: from + at, to: from + at + token.length, syntax: token.syntax });
    at += token.length;
  }
}

function addQuotedCel(source: string, from: number, to: number, quote: boolean, ranges: Range[]) {
  if (!quote) {
    celRanges(source, from, to, ranges);
    return;
  }
  ranges.push({ from, to: from + 1, syntax: "string" });
  celRanges(source, from + 1, to - 1, ranges);
  ranges.push({ from: to - 1, to, syntax: "string" });
}

function addBlock(source: string, from: number, to: number, isCel: boolean, ranges: Range[]) {
  const marker = /^[>|][+-]?[1-9]?[+-]?/.exec(source.slice(from, to))?.[0];
  if (marker) ranges.push({ from, to: from + marker.length, syntax: "operator" });
  const body = source.indexOf("\n", from) + 1;
  if (body < 1 || body >= to) return;
  if (isCel) celRanges(source, body, to, ranges);
  else ranges.push({ from: body, to, syntax: "string" });
}

function addScalar(source: string, node: Scalar, key: boolean, isCel: boolean, ranges: Range[]) {
  if (!node.range) return;
  const [from, to] = node.range;
  if (from >= to) return;
  if (key) {
    ranges.push({ from, to, syntax: "key" });
  } else if (node.type === "BLOCK_FOLDED" || node.type === "BLOCK_LITERAL") {
    addBlock(source, from, to, isCel, ranges);
  } else if (isCel && typeof node.value === "string") {
    const quoted = node.type === "QUOTE_SINGLE" || node.type === "QUOTE_DOUBLE";
    addQuotedCel(source, from, to, quoted, ranges);
  } else {
    ranges.push({ from, to, syntax: typeof node.value === "string" ? "string" : "literal" });
  }
}

function sourceParts(source: string, ranges: Range[]): PolicySyntaxPart[] {
  let cursor = 0;
  const parts: PolicySyntaxPart[] = [];
  for (const range of ranges.sort((a, b) => a.from - b.from)) {
    if (range.from < cursor) continue;
    if (range.from > cursor) parts.push({ offset: cursor, text: source.slice(cursor, range.from) });
    parts.push({
      offset: range.from,
      text: source.slice(range.from, range.to),
      syntax: range.syntax,
    });
    cursor = range.to;
  }
  if (cursor < source.length) parts.push({ offset: cursor, text: source.slice(cursor) });
  return parts;
}

/** Color original source spans; the UI still copies exactly the displayed YAML. */
export function highlightPolicyYaml(source: string): PolicySyntaxPart[] {
  const document = parseDocument(source);
  if (document.errors.length) return [{ offset: 0, text: source }];
  const ranges: Range[] = [];
  visit(document, {
    Scalar(slot, node, path) {
      const parent = path.at(-1);
      const isCel =
        isPair(parent) && isScalar(parent.key) && celFields.has(String(parent.key.value));
      addScalar(source, node, slot === "key", isCel, ranges);
    },
  });
  return sourceParts(source, ranges);
}
