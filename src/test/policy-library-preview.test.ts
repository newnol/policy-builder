import { expect, it } from "vitest";
import { libraryGroups } from "@/lib/kyverno/library";
import { policyPreview } from "@/lib/kyverno/library-preview";
import volumeTypes from "@/lib/kyverno/packs/vendor/pss-restricted/restrict-volume-types.yaml?raw";

const block = [
  "  validations:",
  "    # retain rationale",
  "    - message: >-",
  "        Allowed volume types only.",
  "        Check the volumes.",
  "      expression: |-",
  "        !has(object.spec.volumes) ||",
  "        object.spec.volumes.all(v, has(v.configMap))",
  "",
].join("\n");
const vpol = "apiVersion: policies.kyverno.io/v1\nkind: ValidatingPolicy\nspec:\n";

it("retains multiline YAML verbatim without spilling into siblings", () => {
  const source = vpol + block + "  # sibling rationale\n  evaluation: {}\n";
  expect(policyPreview(source)).toEqual({ kind: "validations", text: block });
  const crlf = (text: string) => text.replaceAll("\n", "\r\n");
  expect(policyPreview(crlf(source))).toEqual({ kind: "validations", text: crlf(block) });
});

it("reads the exact ending validations section of the vendored volume policy", () => {
  const start = volumeTypes.search(/^ +validations:/m);
  expect(start).toBeGreaterThan(0);
  expect(policyPreview(volumeTypes)).toEqual({
    kind: "validations",
    text: volumeTypes.slice(start),
  });
});

it("preserves every classic rule, including matches and actions", () => {
  const rules =
    "  rules:\n    - name: first\n      match: {any: []}\n      validate: {}\n    - name: second\n      mutate: {}\n";
  const source =
    "apiVersion: kyverno.io/v1\nkind: ClusterPolicy\nspec:\n" + rules + "  background: true\n";
  expect(policyPreview(source)).toEqual({ kind: "rules", text: rules });
});

it("does not guess when YAML is unknown, duplicate, or malformed", () => {
  for (const source of [
    vpol.replace("policies.kyverno.io", "foreign.test") + block,
    vpol + block + block,
    vpol + "  validations: [\n",
    vpol + "  evaluation: {}\n",
  ])
    expect(policyPreview(source)).toEqual({ kind: "source", text: source });
});

it("preserves inline flow-sequence comments and trailing whitespace", () => {
  const text = "  validations: [] # source comment  \n";
  expect(policyPreview(vpol + text + "  evaluation: {}\n")).toEqual({ kind: "validations", text });
});

it("extracts a verified original YAML section for every built-in policy", () => {
  const samples = libraryGroups.flatMap((group) => group.items);
  for (const sample of samples) {
    const preview = policyPreview(sample.yaml);
    expect(preview.kind, sample.id).not.toBe("source");
    expect(sample.yaml, sample.id).toContain(preview.text);
  }
});
