import { yaml } from "@codemirror/lang-yaml";
import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import { visibleCelMarks } from "@/components/studio/editor-cel-ink";

const tokens = (s: EditorState) =>
  visibleCelMarks(s, 0, s.doc.length).map((m) => [s.sliceDoc(m.from, m.to), m.value.spec.class]);
it.each(["|-", ">-", "inline"])("colors CEL only, preserving offsets: %s", (marker) => {
  const expr = "has(object.spec) && value != false";
  const val = marker === "inline" ? '"' + expr + '"' : marker + "\n    " + expr;
  const doc =
    'message: "has(object.spec) && false"\nexpression: ' + val + '\nmessageExpression: "42"';
  const s = EditorState.create({ doc, extensions: [yaml()] });
  const expected = [
    ["has", "call"],
    ["object", "variable"],
    ["spec", "variable"],
    ["&&", "operator"],
    ["value", "variable"],
    ["!=", "operator"],
    ["false", "literal"],
    ["42", "literal"],
  ].map(([t, k]) => [t, "cm-cel-" + k]);
  expect(tokens(s)).toEqual(expected);
  expect(tokens(s.update({ changes: { from: 0, insert: "# title\n" } }).state)).toEqual(expected);
});

it("limits marks to visible code and never marks ordinary YAML, even after changing the key", () => {
  const doc =
    'message: |-\n  has(prose)\nexpression: |-\n  !has(object.spec.volumes)\n  || object.spec.volumes.all(v, v.name == "test")';
  const state = EditorState.create({ doc, extensions: [yaml()] });
  const at = doc.indexOf("  ||");
  const marks = visibleCelMarks(state, at, doc.length);
  expect(marks.every((m) => m.from >= at)).toBe(true);
  expect(marks.map((m) => [state.sliceDoc(m.from, m.to), m.value.spec.class])).toContainEqual([
    '"test"',
    "cm-cel-string",
  ]);
  const key = doc.indexOf("expression");
  const edit = state.update({ changes: { from: key, to: key + 10, insert: "message" } });
  expect(tokens(edit.state)).toEqual([]);
});
