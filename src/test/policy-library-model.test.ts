import { describe, expect, it } from "vitest";
import { libraryGroups, summarizePolicy } from "@/lib/kyverno/library";
describe("policy library", () => {
  it("derives graphs from source and keeps excerpts verbatim", () => {
    for (const group of libraryGroups)
      for (const item of group.items) {
        const model = summarizePolicy(item.yaml);
        expect(model.rules.length).toBeGreaterThan(0);
        expect(model.excerpt.length).toBeLessThanOrEqual(2);
        model.excerpt.forEach((line) => expect(item.yaml.split("\n")).toContain(line));
      }
  });
  it("retains each rule and never manufactures a pass", () => {
    const model = summarizePolicy(
      libraryGroups[0]!.items.find((i) => i.id === "pod-baseline")!.yaml,
    );
    expect(model.rules.length).toBeGreaterThan(1);
    expect(summarizePolicy("kind: Unknown").rules).toEqual([]);
    expect(
      summarizePolicy(
        "apiVersion: other.example/v1\nkind: ValidatingPolicy\nspec:\n  validations:\n    - message: foreign",
      ).rules,
    ).toEqual([]);
  });
});

it("summarizes conditional deprecated API policies and retains the declared image verification mode", () => {
  const deprecated = libraryGroups
    .flatMap((group) => group.items)
    .find((item) => item.id === "check-deprecated-apis")!;
  const [rule] = summarizePolicy(deprecated.yaml).rules;
  expect(rule).toMatchObject({ qualifiers: true, action: "Audit" });
  expect(rule?.check).not.toMatch(/\|\| false/);
  const verify = libraryGroups[0]!.items.find((item) => item.id === "verify-images")!;
  expect(summarizePolicy(verify.yaml).rules[0]?.action).toBe("VerifyImages · Enforce");
});
