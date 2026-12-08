---
name: react-vitest-testing
description: Use when writing or fixing tests for React components, hooks, or pure logic in this repo. Covers Vitest + React Testing Library behavior-focused tests, accessible queries, AAA structure, and when to test pure logic instead of rendering. Adapted from the ECC react-testing and Vitest best-practices skills. Triggers on "test", "unit test", "component test", "coverage", "flaky test".
---

# React + Vitest testing

Tests live in `src/test/` and run with `bun run test` (Vitest, jsdom, setup in
`src/test/setup.ts`).

## Core principle

Test what the user sees and does, not implementation details.

- Pure logic (engine, layout, workspace, import) gets plain unit tests - no
  rendering needed. This repo's engine tests are in `src/test/kyverno-engine.test.ts`.
- Components get React Testing Library tests: render with the same providers
  as production, interact via accessible queries (`getByRole`, `getByLabelText`)
  and `userEvent`, assert visible output and side effects.
- Never use `fireEvent` when `userEvent` covers the interaction; never query
  by test id or CSS class when an accessible query exists.

## Structure

- Arrange-Act-Assert (Given/When/Then), one behavior per `it`.
- Mock at the boundary (engine adapter, fetch), not internal functions.
- No snapshot tests unless explicitly justified.

## Commands

- `bun run test` - full suite.
- `bun run test:watch` - watch mode while developing.
