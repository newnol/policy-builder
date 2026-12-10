import { isPair, isScalar, parseDocument, visit } from "yaml";

type Syntax = "key" | "string" | "literal" | "call" | "operator";
type Range = { from: number; to: number; syntax: Syntax };
export type PolicySyntaxPart = { offset: number; text: string; syntax?: Syntax };

const celToken =
  /("(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*')|(\b(?:true|false|null)\b|\b(?:0[xX][\da-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)[uU]?\b)|(\bin\b|&&|\|\||==|!=|<=|>=|[!<>+*?%/=:-])|(\b[A-Za-z_]\w*(?=[ \t]*\())/g;
const celFields = new Set(["expression", "messageExpression"]);

function celRanges(raw: string, from: number, to: number, ranges: Range[]) {
  const snippet = raw.slice(from, to);
  for (const match of snippet.matchAll(celToken)) {
    const index = from + match.index;
    let syntax: Syntax = "call";
    if (match[1]) syntax = "string";
    else if (match[2]) syntax = "literal";
    else if (match[3]) syntax = "operator";
    ranges.push({ from: index, to: index + match[0].length, syntax });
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

/** Color original source spans; the UI still copies exactly the displayed YAML. */
export function highlightPolicyYaml(source: string): PolicySyntaxPart[] {
  const document = parseDocument(source);
  if (document.errors.length) return [{ offset: 0, text: source }];
  const ranges: Range[] = [];

  visit(document, {
    Scalar(slot, node, path) {
      if (!node.range) return;
      const [from, to] = node.range;
      if (from >= to) return;
      if (slot === "key") {
        ranges.push({ from, to, syntax: "key" });
        return;
      }

      const parent = path.at(-1);
      const isCel =
        isPair(parent) && isScalar(parent.key) && celFields.has(String(parent.key.value));
      const isBlock = node.type === "BLOCK_FOLDED" || node.type === "BLOCK_LITERAL";
      const isQuoted = node.type === "QUOTE_SINGLE" || node.type === "QUOTE_DOUBLE";
      if (isBlock) {
        const marker = /^[>|][+-]?[1-9]?[+-]?/.exec(source.slice(from, to))?.[0];
        if (marker) ranges.push({ from, to: from + marker.length, syntax: "operator" });
        const startOfBody = source.indexOf("\n", from) + 1;
        if (startOfBody > 0 && startOfBody < to) {
          if (isCel) celRanges(source, startOfBody, to, ranges);
          else ranges.push({ from: startOfBody, to, syntax: "string" });
        }
      } else if (isCel && typeof node.value === "string") {
        addQuotedCel(source, from, to, isQuoted, ranges);
      } else {
        ranges.push({
          from,
          to,
          syntax: typeof node.value === "string" ? "string" : "literal",
        });
      }
    },
  });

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
