import { isMap, isScalar, isSeq, LineCounter, parseAllDocuments } from "yaml";
import { kindOf, list, nameOf } from "./engine-shared";
import { isObj } from "./pattern";
import type { EngineError, Obj, Outcome, ResourceResult, Score, Source } from "./types";

export interface ParsedDocs {
  docs: Obj[];
  sourceLines: (number | undefined)[];
  errors: EngineError[];
  skipped: number;
}

export function parseDocs(text: string, source: Source): ParsedDocs {
  const docs: Obj[] = [];
  const sourceLines: (number | undefined)[] = [];
  const errors: EngineError[] = [];
  const lineCounter = source === "resources" ? new LineCounter() : undefined;
  let skipped = 0;
  for (const doc of parseAllDocuments(text, lineCounter ? { lineCounter } : undefined)) {
    const first = doc.errors[0];
    if (first) {
      const line = first.linePos?.[0].line;
      errors.push({ source, message: { vi: first.message.split("\n")[0] ?? first.message, en: first.message.split("\n")[0] ?? first.message }, ...(line ? { line } : {}) });
      continue;
    }
    const contents = doc.contents;
    if (contents === null) continue;
    // An unadorned empty document is a YAML separator, not a missing policy.
    // Explicit nulls, empty quoted strings and non-object List items still count.
    if (source === "policy" && isScalar(contents) && contents.value === null &&
        contents.source === "" && !contents.tag && !contents.anchor) continue;
    const js: unknown = doc.toJS();
    const isList = isObj(js) && kindOf(js) === "List";
    const entries = isList ? list(js["items"]) : [js];
    const items = isList && isMap(doc.contents) ? doc.contents.get("items", true) : null;
    for (const [index, entry] of entries.entries()) {
      if (!isObj(entry)) {
        skipped += 1;
        continue;
      }
      docs.push(entry);
      const node = isSeq(items) ? items.items[index] : isList ? null : doc.contents;
      const start = typeof node === "object" && node !== null && "range" in node && Array.isArray(node.range)
        ? node.range[0] as number | undefined : undefined;
      sourceLines.push(start !== undefined ? lineCounter?.linePos(start).line : undefined);
    }
  }
  return { docs, sourceLines, errors, skipped };
}

export function computeScore(resources: Pick<ResourceResult, "outcome">[]): Score {
  const count = (o: Outcome) => resources.filter((r) => r.outcome === o).length;
  const passed = count("passed");
  const blocked = count("blocked");
  const audited = count("audited");
  const warned = count("warned");
  const judged = passed + blocked + audited + warned;
  return {
    total: resources.length,
    inScope: judged + count("unknown"),
    passed,
    blocked,
    audited,
    warned,
    unknown: count("unknown"),
    value: judged ? Math.round((100 * passed) / judged) : null,
  };
}

/** Drops disabled policy documents (by "kind/name") from a multi-document policy buffer, keeping order. */
export function filterPolicyDocs(policy: string, disabled: ReadonlySet<string>): string {
  if (!disabled.size) return policy;
  const kept: string[] = [];
  for (const doc of parseAllDocuments(policy)) {
    const js: unknown = doc.toJS();
    const key = isObj(js) ? `${kindOf(js)}/${nameOf(js)}` : "";
    if (key && disabled.has(key)) continue;
    kept.push(doc.toString());
  }
  return kept.join("---\n");
}
