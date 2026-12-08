# In-tree agent skills

This directory holds agent skills that ship with the repository, following the
model of [mozilla-firefox/firefox `.agents/skills`](https://github.com/mozilla-firefox/firefox/tree/main/.agents/skills).
They are available to every developer and AI agent that works in this repo, and
an agent may load any of them automatically when a task looks relevant.

Each skill lives in its own subdirectory and is defined by a `SKILL.md` file
with YAML frontmatter (at minimum `name` and `description`). Supporting
references can live alongside it in the same subdirectory.

Keep this directory reserved for skills that are genuinely worth the always-on
cost: a skill's `description` is loaded into the agent's context on every
session so the agent can decide when to invoke it. A description that is too
broad triggers the skill where it should not. Repo-specific conventions belong
here; generic library docs belong in a marketplace skill.

## Index

| Skill | When it activates |
|---|---|
| [ux-ui-first](ux-ui-first/SKILL.md) | Any task that changes what a user sees, feels, or can do in the Studio |
| [frontend-standards](frontend-standards/SKILL.md) | Writing or refactoring React components in this repo |
| [ui-review](ui-review/SKILL.md) | Asked to review/audit the UI, check accessibility, or review UX |
| [react-vitest-testing](react-vitest-testing/SKILL.md) | Writing or fixing tests for components, hooks, or pure logic |
| [i18n-vi-en](i18n-vi-en/SKILL.md) | Adding, changing, or reviewing any user-facing string |
