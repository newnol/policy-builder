import { isMap, isScalar, isSeq, parseDocument } from "yaml";

type Preview = { kind: "validations" | "rules" | "source"; text: string };

function sectionKind(apiVersion: unknown, kind: unknown): "validations" | "rules" | undefined {
  if (apiVersion === "policies.kyverno.io/v1" && kind === "ValidatingPolicy") return "validations";
  if (apiVersion === "kyverno.io/v1" && (kind === "Policy" || kind === "ClusterPolicy")) {
    return "rules";
  }
  return undefined;
}

export function policyPreview(source: string): Preview {
  const fallback: Preview = { kind: "source", text: source };
  const doc = parseDocument(source);
  if (doc.errors.length || doc.warnings.length || !isMap(doc.contents)) return fallback;

  const kind = sectionKind(doc.contents.get("apiVersion"), doc.contents.get("kind"));
  const spec = doc.contents.get("spec");
  if (!kind || !isMap(spec)) return fallback;

  const pair = spec.items.find(({ key }) => isScalar(key) && key.value === kind);
  if (!pair || !isScalar(pair.key) || !pair.key.range || !isSeq(pair.value) || !pair.value.range) {
    return fallback;
  }

  const [keyStart] = pair.key.range;
  const [, valueEnd] = pair.value.range;
  const start = source.lastIndexOf("\n", keyStart - 1) + 1;
  // If the key is in a flow map or follows other YAML on the same line, a
  // standalone indented block cannot be shown without changing source bytes.
  if (source.slice(start, keyStart).trim()) return fallback;

  // For a flow sequence, the range can stop before an inline comment or
  // trailing spaces. Include those bytes, but never the next source line.
  let end = valueEnd;
  if (source.charAt(end - 1) !== "\n") {
    const tail = /^[ \t]*(?:#[^\r\n]*)?(?:\r?\n|$)/.exec(source.slice(end));
    if (tail) end += tail[0].length;
  }
  return { kind, text: source.slice(start, end) };
}
