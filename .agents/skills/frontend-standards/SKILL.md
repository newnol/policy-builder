---
name: frontend-standards
description: Use when writing, reviewing, or refactoring React/TypeScript code in this repository. Encodes the project's stack and conventions: React functional components with hooks, TanStack Start + TanStack Router, Tailwind CSS v4 with @theme tokens, shadcn/ui (Radix) components, Vitest tests, bun as package manager. Triggers on "component", "hook", "style", "refactor", "add feature".
---

# Frontend standards

Adapted from the official Vercel `react-best-practices` and `web-design-guidelines`
skills, scoped to this repo's stack.

## Stack

- React 19, functional components and hooks only (no class components).
- TanStack Start / TanStack Router (`src/routes/`); route tree is generated
  (`src/routeTree.gen.ts`) - do not hand-edit it.
- Tailwind CSS v4 via `@theme` tokens in `src/styles.css`. Style with utility
  classes and existing tokens; do not add custom CSS files or inline styles.
- shadcn/ui components from `src/components/ui/` (Radix primitives). Reuse
  them before building a new primitive.
- CodeMirror for the YAML editor; heavy browser-only modules (scene, editor)
  load via `React.lazy`.
- Package manager: `bun` (`bun run dev`, `bun run test`, `bun run lint`,
  `bun run build`). Do not add a dependency unless the repo already uses it.

## Component rules

- One component per file; export the props interface named
  `[ComponentName]Props`; default-export the component.
- Keep Kyverno logic in `src/lib/kyverno/` as plain TypeScript with no React
  or three.js imports, so it stays unit-testable.
- Keep components small; lift state only as high as needed. Prefer composition
  over prop drilling.
- No `any`; handle loading, empty, and error states explicitly.

## Do not

- Do not hand-edit generated files (`src/routeTree.gen.ts`).
- Do not add a form model beside the YAML text; YAML is the source of truth.
- Do not put secret values in the repo or browser code.
