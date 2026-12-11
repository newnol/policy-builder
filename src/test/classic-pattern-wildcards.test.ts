import { describe, expect, it } from "vitest";
import { matchPattern } from "../lib/kyverno/pattern";

describe("classic pattern wildcard map keys (Kyverno CLI v1.19.1)", () => {
  it.each([
    ["team-*", "?*", { "team-owner": "platform" }, true],
    ["team-*", "?*", { "team-owner": "" }, false],
    ["team-*", "?*", { other: "platform" }, false],
    ["team-*", "platform", { "team-a": "ops", "team-b": "platform" }, true],
    ["team-?", "platform", { "team-a": "platform" }, true],
    ["=(team-*)", "ops", { "team-owner": "platform" }, false],
    ["=(team-*)", "ops", { other: "platform" }, true],
    ["X(team-*)", "null", { "team-owner": "platform" }, false],
  ] as const)("matches key %s with pattern %s and labels %j", (key, pattern, labels, expected) => {
    expect(matchPattern({ metadata: { labels } }, { metadata: { labels: { [key]: pattern } } }).ok).toBe(expected);
  });
});
