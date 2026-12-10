import { expect, it } from "vitest";
import { libraryGroups } from "@/lib/kyverno/library";
import { policyPreview } from "@/lib/kyverno/library-preview";
import { highlightPolicyYaml } from "@/lib/kyverno/library-syntax";

it("distinguishes YAML keys and CEL calls, strings, values, and operators", () => {
  const source = [
    "  validations:",
    "    - expression: |-",
    "        !has(variables.podSpec) || 'team' in object.metadata.labels == true",
    "      message: >-",
    "        has() and || are prose here",
    "  threshold: 42",
    "",
  ].join("\r\n");
  const parts = highlightPolicyYaml(source);
  const colored = (syntax: NonNullable<(typeof parts)[number]["syntax"]>) =>
    parts.filter((part) => part.syntax === syntax).map((part) => part.text);
  expect(parts.map((part) => part.text).join("")).toBe(source);
  expect(colored("key")).toEqual(["validations", "expression", "message", "threshold"]);
  expect(colored("variable")).toEqual(["variables", "podSpec", "object", "metadata", "labels"]);
  expect(colored("call")).toEqual(["has"]);
  expect(colored("operator")).toEqual(["|-", "!", "||", "in", "==", ">-"]);
  expect(colored("string")).toEqual(["'team'", "        has() and || are prose here\r\n"]);
  expect(colored("literal")).toEqual(["true", "42"]);
});

it("does not change the preview bytes for any catalog template", () => {
  for (const group of libraryGroups) {
    for (const sample of group.items) {
      const source = policyPreview(sample.yaml).text;
      const parts = highlightPolicyYaml(source);
      expect(parts.map((part) => part.text).join(""), sample.id).toBe(source);
      expect(
        parts.some((part) => part.syntax === "key"),
        sample.id,
      ).toBe(true);
    }
  }
});

it("preserves invalid YAML as plain text", () => {
  const source = "validations: [unterminated";
  expect(highlightPolicyYaml(source)).toEqual([{ offset: 0, text: source }]);
});
