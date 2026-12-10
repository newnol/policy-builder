import { syntaxTree } from "@codemirror/language";
import { Prec, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin } from "@codemirror/view";
import { editorCelTokens } from "@/lib/kyverno/library-syntax";

const scalarNames = new Set(["Literal", "QuotedLiteral", "BlockLiteral"]);

// Decode YAML quoting escapes needed by CEL, keeping exact source offsets.
function celSource(raw: string, quote?: string): { cel: string; offsets?: number[] } {
  if (!quote) return { cel: raw };
  const pattern = quote === '"' ? /\\(["\\])/g : /(')'/g;
  if (raw.search(pattern) < 0) return { cel: raw };
  const offsets = [0];
  let start = 0;
  let cel = "";
  for (const match of raw.matchAll(pattern)) {
    for (let i = start; i < match.index; i++) offsets.push(i + 1);
    cel += raw.slice(start, match.index) + match[1];
    start = match.index + match[0].length;
    offsets.push(start);
  }
  cel += raw.slice(start);
  for (let i = start; i < raw.length; i++) offsets.push(i + 1);
  return { cel, offsets };
}

export function visibleCelMarks(state: EditorState, from: number, to: number) {
  const marks = [];
  const tree = syntaxTree(state);
  const spans: { from: number; to: number; quote: string | undefined }[] = [];
  tree.iterate({
    from,
    to,
    enter(ref) {
      if (!scalarNames.has(ref.name)) return;
      const node = ref.node;
      const pair = node.parent;
      if (pair?.name !== "Pair" || pair.firstChild?.name !== "Key") return;
      const key = pair.firstChild;
      if (
        key.to - key.from > 20 ||
        !/^(?:expression|messageExpression)$/.test(
          state.sliceDoc(key.from, key.to).replace(/^(['"])(.*)\1$/, "$2"),
        )
      )
        return;
      let start = node.from,
        end = node.to;
      let quote: string | undefined;
      if (ref.name === "BlockLiteral") {
        const content = node.getChild("BlockLiteralContent");
        if (!content) return false;
        start = content.from;
        end = content.to;
      } else if (ref.name === "QuotedLiteral") {
        quote = state.sliceDoc(start, start + 1);
        if (end > start + 1 && state.sliceDoc(end - 1, end) === quote) end--;
        start++;
      }
      spans.push({ from: Math.max(start, from), to: Math.min(end, to), quote });
      return false;
    },
  });
  for (const span of spans) {
    if (span.from >= span.to) continue;
    const raw = state.sliceDoc(span.from, span.to);
    const { cel, offsets } = celSource(raw, span.quote);
    for (const tok of editorCelTokens(cel)) {
      marks.push(
        Decoration.mark({ class: "cm-cel-" + tok.syntax }).range(
          span.from + (offsets?.[tok.from] ?? tok.from),
          span.from + (offsets?.[tok.to] ?? tok.to),
        ),
      );
    }
  }
  return marks;
}

function build(view: EditorView) {
  return Decoration.set(
    view.visibleRanges.flatMap(({ from, to }) => visibleCelMarks(view.state, from, to)),
    true,
  );
}

export const celInk = [
  // Lower-precedence mark sources wrap higher-precedence marks. YAML's
  // string class must sit outside the CEL token colors, not override them.
  Prec.highest(
    ViewPlugin.define(
      (view) => ({
        decorations: build(view),
        update(update) {
          if (
            update.docChanged ||
            update.viewportChanged ||
            syntaxTree(update.startState) !== syntaxTree(update.state)
          )
            this.decorations = build(update.view);
        },
      }),
      { decorations: (plugin) => plugin.decorations },
    ),
  ),
  EditorView.theme({
    ".cm-cel-variable": { color: "var(--syntax-variable)" },
    ".cm-cel-call": { color: "var(--syntax-call)", fontWeight: "600" },
    ".cm-cel-operator": { color: "var(--syntax-operator)", fontWeight: "700" },
    ".cm-cel-literal": { color: "var(--syntax-literal)" },
    ".cm-cel-string": { color: "var(--syntax-string)" },
  }),
];
