---
name: i18n-vi-en
description: Use when adding, changing, or reviewing any user-facing string in this repo. Every user-facing string must be bilingual Vietnamese/English as { vi, en } in src/lib/i18n.ts (UI strings) or inline (engine messages), with the language kept in the URL search (?lang=en). Triggers on "text", "label", "message", "string", "translate", "Vietnamese", "English".
---

# Bilingual UI strings (vi/en)

## Rules

- UI strings live in `src/lib/i18n.ts` as `{ vi, en }` records and are rendered
  through `makeT(lang)`; engine messages are inline `{ vi, en }` objects.
- Never hardcode a user-facing string in a component.
- The active language and mode live in the URL search: `?lang=en&mode=expert`.
  `document.documentElement.lang` is set from it.
- Keep both languages equally concise; Vietnamese is the primary audience.
- Technical terms that stay untranslated: product name, "YAML", "Kyverno",
  resource kinds (Pod, Namespace), API names.

## Checklist

1. New string added to the dictionary with both `vi` and `en`.
2. Component renders it via `t(key)` - no raw literals.
3. Tests that assert on visible text still pass for both languages.
