import { yaml } from "@codemirror/lang-yaml";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  findResourceOffset,
  findRuleOffset,
  type RuleIdentity,
} from "@/lib/kyverno/resource-location";
import type { ResourceResult } from "@/lib/kyverno/types";

import { celInk } from "./editor-cel-ink";

const theme = EditorView.theme({
  "&": {
    height: "100%",
    fontSize: "12.5px",
    backgroundColor: "var(--code-surface)",
    color: "var(--foreground)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.55",
    overscrollBehavior: "contain",
  },
  ".cm-gutters": {
    backgroundColor: "var(--muted)",
    color: "var(--muted-foreground)",
    border: "none",
  },
  ".cm-activeLine": { backgroundColor: "color-mix(in oklab, var(--accent) 55%, transparent)" },
  ".cm-content": { caretColor: "var(--ring)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--ring)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "var(--code-selection)",
  },
  ".cm-activeLineGutter": { backgroundColor: "var(--accent)" },
});

const yamlInk = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.definition(tags.propertyName), color: "var(--syntax-key)" },
    { tag: [tags.string, tags.attributeValue], color: "var(--syntax-string)" },
    { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "var(--syntax-literal)" },
    { tag: [tags.keyword, tags.labelName, tags.typeName], color: "var(--syntax-call)" },
    { tag: tags.special(tags.string), color: "var(--syntax-operator)" },
    { tag: [tags.comment, tags.meta], color: "var(--muted-foreground)" },
    { tag: tags.invalid, color: "var(--block-ink)" },
  ]),
);

export interface RevealLineRequest {
  line: number;
  request: number;
  path?: string;
  focus?: boolean;
}

export default function YamlEditor({
  value,
  onChange,
  onSave,
  label,
  reveal,
  revealRule,
  revealLine,
  onRevealFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  label: string;
  reveal?: {
    resource: Pick<ResourceResult, "kind" | "name" | "namespace">;
    request: number;
  } | null;
  revealRule?: (RuleIdentity & { request: number }) | null;
  revealLine?: RevealLineRequest | null;
  onRevealFocus?: (request: RevealLineRequest) => void;
}) {
  const [view, setView] = useState<EditorView | null>(null);
  const save = useRef(onSave);
  save.current = onSave;
  const extensions = useMemo(
    () => [
      yaml(),
      theme,
      yamlInk,
      celInk,
      EditorView.contentAttributes.of({ "aria-label": label }),
      Prec.highest(
        keymap.of([
          {
            key: "Mod-s",
            preventDefault: true,
            run: () => {
              save.current();
              return true;
            },
          },
        ]),
      ),
    ],
    [label],
  );
  useEffect(() => {
    if (!view) return;
    const text = view.state.doc.toString();
    let offset: number | null = null;
    if (reveal) offset = findResourceOffset(text, reveal.resource);
    else if (revealRule) offset = findRuleOffset(text, revealRule);
    else if (revealLine) {
      const lineNo = Math.min(Math.max(1, revealLine.line), view.state.doc.lines);
      offset = view.state.doc.line(lineNo).from;
    }
    if (offset === null || offset === undefined) return;
    view.dispatch({
      selection: { anchor: offset },
      effects: EditorView.scrollIntoView(offset, { y: "center" }),
    });
    // Only an explicit navigation request should move focus into the editor.
    // Ordinary save shortcuts and passive rule/resource reveals leave focus alone.
    if (!reveal && !revealRule && revealLine?.focus) {
      view.focus();
      if (view.hasFocus) onRevealFocus?.(revealLine);
    }
  }, [view, reveal, revealRule, revealLine, onRevealFocus]);

  return (
    <CodeMirror
      theme="none"
      onCreateEditor={setView}
      value={value}
      onChange={onChange}
      extensions={extensions}
      height="100%"
      className="h-full"
      basicSetup={{
        foldGutter: true,
        highlightActiveLine: true,
        syntaxHighlighting: false,
        tabSize: 2,
      }}
    />
  );
}
