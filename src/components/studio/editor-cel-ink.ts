import { syntaxTree } from "@codemirror/language";
import { Prec, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin } from "@codemirror/view";
import { editorCelTokens } from "@/lib/kyverno/library-syntax";

const scalarNames = new Set(["Literal", "QuotedLiteral", "BlockLiteral"]);

export function visibleCelMarks(state: EditorState, from: number, to: number) {
  const marks = [];
  const tree = syntaxTree(state);
  const spans: { from: number; to: number }[] = [];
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
      if (ref.name === "BlockLiteral") {
        const content = node.getChild("BlockLiteralContent");
        if (!content) return false;
        start = content.from;
        end = content.to;
      } else if (ref.name === "QuotedLiteral") {
        const quote = state.sliceDoc(start, start + 1);
        if (end > start + 1 && state.sliceDoc(end - 1, end) === quote) end--;
        start++;
      }
      spans.push({ from: Math.max(start, from), to: Math.min(end, to) });
      return false;
    },
  });
  for (const span of spans) {
    if (span.from >= span.to) continue;
    for (const tok of editorCelTokens(state.sliceDoc(span.from, span.to))) {
      marks.push(
        Decoration.mark({ class: "cm-cel-" + tok.syntax }).range(
          span.from + tok.from,
          span.from + tok.to,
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
  Prec.high(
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
