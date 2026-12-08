---
name: ux-ui-first
description: Use whenever a change affects what a user sees, feels, or can do in the Policy Builder Studio. This repo is a UX/UI-first product: every feature, refactor, or migration (including the planned 3D-to-2D visualization migration) must be judged first by user experience, not by implementation convenience. Triggers on words like "build", "change", "redesign", "migrate", "improve", "UI", "experience", "flow".
---

# UX/UI-first

The source of truth is the YAML text the user edits; the Studio exists to make
policy simulation understandable at a glance. When in doubt, optimize for the
user's next glance, not for code elegance.

## Principles

- **Clarity over cleverness.** Status colors mean the same thing everywhere:
  allow = compliant, audit = reported, warn = warned, block = rejected,
  unknown = not evaluated, idle = out of scope. Never introduce a new meaning
  for an existing token (`src/styles.css`).
- **No dead ends.** Every state must be explainable: if the engine cannot
  simulate something, the UI says "not simulated", never a silent pass.
- **Works everywhere.** Features must run on any modern browser without WebGL,
  GPU, or plugins. Prefer plain DOM/SVG over canvas/WebGL renderers.
- **Keyboard and screen reader friendly.** Interactive elements are real
  buttons/links with focus rings; color alone never conveys meaning.
- **Small, reversible changes.** Prefer the smallest change that improves the
  experience; keep the editor and the visualization consistent with each other.

## Checklist before finishing a UI change

1. Does the change keep the flow: edit YAML -> Save -> see outcomes -> select a
   resource -> inspect rules, mutation diff, and source YAML?
2. Are all new strings bilingual `{ vi, en }` (see the `i18n-vi-en` skill)?
3. Do colors come from the shared tokens, not hardcoded hex values?
4. Does it degrade gracefully (empty state, loading state, error state)?
5. Have you run `bun run test`, `bun run lint`, and `bun run build`?
