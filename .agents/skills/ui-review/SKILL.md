---
name: ui-review
description: Review UI code for accessibility, UX, and design-quality compliance. Use when asked to "review my UI", "check accessibility", "audit design", "review UX", "check against best practices", or before shipping any visible change. Adapted from Vercel's official web-design-guidelines skill (100+ rules).
---

# UI review

Audit the changed UI code against these rule groups, reporting findings in
`file:line` format, most severe first.

## Accessibility (must pass)

- Interactive elements are keyboard-navigable and have visible focus rings.
- Icon-only buttons have `aria-label`; images have alt text; form fields have
  associated labels.
- Color alone must not convey meaning (pair status colors with text labels).
- Sufficient contrast against the theme tokens in `src/styles.css`.

## UX quality

- Every state is covered: loading, empty, error, and populated.
- Actions are discoverable and labeled; destructive actions use a confirm
  dialog (`alert-dialog`), never a bare button.
- Feedback is immediate: selection, hover, and save outcomes are visible
  without hunting.
- Layout is responsive: nothing important is hidden on small screens; the
  Studio panels stack instead of clipping.

## Consistency

- Spacing, typography scale, and radii come from Tailwind defaults and the
  existing `src/components/ui/` primitives - no one-off values.
- Status colors come from the shared tokens; the visualization and the list
  views must agree.
- All user-facing strings go through `src/lib/i18n.ts` as `{ vi, en }`.

## Output format

```
file:line - severity - finding - suggested fix
```
