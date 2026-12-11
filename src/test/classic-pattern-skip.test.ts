import { expect, it } from "vitest";
import { check, pods } from "./fixtures/classic-pattern-harness";
const skipped = { metadata: { labels: { "(team)": "api", dept: "required" } } };

it("reports nested conditional anchors and anyPattern alternatives without counting skips as validation", () => {
  expect(check({ pattern: skipped })).toBe("skipped");
  expect(check({ anyPattern: [skipped, skipped] })).toBe("skipped");
  expect(check({ anyPattern: [skipped, { metadata: { name: "bad" } }] })).toBe("fail");
  expect(check({ anyPattern: [skipped, { metadata: { name: "sample" } }] })).toBe("pass");
});

it("skips nonmatching list entries and only passes when an entry validates", () => {
  const policy = { pattern: { spec: { containers: [{ "(name)": "api", image: "demo:1" }] } } };
  expect(check(policy)).toBe("skipped");
  expect(check(policy, [...pods, { name: "api", image: "demo:1" }])).toBe("pass");
  expect(check(policy, [...pods, { name: "api", image: "other:1" }])).toBe("fail");
});
