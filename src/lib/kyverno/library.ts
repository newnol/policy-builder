import { parse } from "yaml";
import { TEMPLATES, type TemplatePack } from "./samples";
import { TEMPLATE_PACKS } from "./packs";
import type { L } from "./types";

interface Item {
  id: string;
  title: L;
  yaml: string;
  path?: string;
}
interface Group {
  id: string;
  title: L;
  items: Item[];
  pack?: TemplatePack;
}
export const libraryGroups: Group[] = [
  { id: "starter", title: { en: "Starter policies", vi: "Mẫu nhập môn" }, items: TEMPLATES },
  ...TEMPLATE_PACKS.map((pack) => ({
    ...pack,
    pack,
    items: pack.files.map(({ path, yaml }) => {
      const file = String(path);
      const id = file.slice(file.lastIndexOf("/") + 1).replace(/\.yaml$/, "");
      const name = id.replaceAll("-", " ");
      return { id, path, yaml, title: { en: name, vi: name } };
    }),
  })),
];
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strings = (v: unknown) => list(v).filter((s): s is string => typeof s === "string");
const str = (v: unknown) => (typeof v === "string" ? v : "");
const join = (parts: string[]) => [...new Set(parts.filter(Boolean))].join(", ");
export interface RuleView {
  resourceKinds: string[];
  scope: string;
  check: string;
  action: string;
  qualifiers: boolean;
  checkIsExpression?: boolean;
}
export function policyTail(source: string) {
  return String(source)
    .split(/\r?\n/)
    .filter((line: string) => String(line).trim().length > 0)
    .slice(-2);
}
type Fields = Record<string, unknown>;

function validatingPolicyRules(spec: Fields): RuleView[] {
  const match = obj(spec["matchConstraints"]);
  const rows = list(match["resourceRules"]).map(obj);
  const ns = str(
    obj(obj(match["namespaceSelector"])["matchLabels"])["kubernetes.io/metadata.name"],
  );
  const resourceKinds = [...new Set(rows.flatMap((row) => strings(row["resources"])))];
  const scope = [join(resourceKinds), join(rows.flatMap((row) => strings(row["operations"]))), ns]
    .filter(Boolean)
    .join(" · ");
  const action = join(strings(spec["validationActions"]));
  return list(spec["validations"])
    .map(obj)
    .map((validation) => ({
      resourceKinds,
      scope,
      check:
        str(validation["message"]) ||
        str(validation["messageExpression"]) ||
        str(validation["expression"]),
      action,
      checkIsExpression: !str(validation["message"]),
      qualifiers: Boolean(spec["matchConditions"]) || Object.keys(match).length > 0,
    }));
}

function configuredAction(spec: Fields, rule: Fields, validate: Fields): string {
  if (rule["validate"])
    return str(validate["failureAction"]) || str(spec["validationFailureAction"]);
  if (rule["mutate"]) return "Mutate";
  if (rule["generate"]) return "Generate";
  if (rule["verifyImages"]) {
    const modes = join(
      list(rule["verifyImages"])
        .map(obj)
        .map((entry) => str(entry["failureAction"])),
    );
    return modes ? "VerifyImages · " + modes : "VerifyImages";
  }
  return "";
}

function describeClause(clause: Fields): string {
  const resources = obj(clause["resources"]);
  const labels = Object.entries(obj(obj(resources["selector"])["matchLabels"])).map(
    ([key, value]) => key + "=" + str(value),
  );
  return [join(strings(resources["kinds"])), join(strings(resources["operations"])), ...labels]
    .filter(Boolean)
    .join(" · ");
}

function classicRules(spec: Fields): RuleView[] {
  return list(spec["rules"])
    .map(obj)
    .map((rule) => {
      const match = obj(rule["match"]);
      const clauses = [match, ...list(match["any"]).map(obj), ...list(match["all"]).map(obj)];
      const validate = obj(rule["validate"]);
      return {
        resourceKinds: [
          ...new Set(clauses.flatMap((clause) => strings(obj(clause["resources"])["kinds"]))),
        ],
        scope: join(clauses.map(describeClause)),
        check:
          str(validate["message"]) ||
          [str(rule["name"]), str(obj(rule["generate"])["kind"])].filter(Boolean).join(" · "),
        action: configuredAction(spec, rule, validate),
        qualifiers:
          Boolean(rule["exclude"] || rule["preconditions"] || match["any"] || match["all"]) ||
          clauses.some((clause) =>
            Object.keys(obj(clause["resources"])).some((key) => key !== "kinds"),
          ),
      };
    });
}

export function summarizePolicy(source: string): { rules: RuleView[]; excerpt: string[] } {
  const excerpt = policyTail(source);
  try {
    const doc = obj(parse(source));
    const spec = obj(doc["spec"]);
    const gvk = str(doc["apiVersion"]) + "/" + str(doc["kind"]);
    if (gvk === "policies.kyverno.io/v1/ValidatingPolicy")
      return { rules: validatingPolicyRules(spec), excerpt };
    if (gvk === "kyverno.io/v1/ClusterPolicy" || gvk === "kyverno.io/v1/Policy")
      return { rules: classicRules(spec), excerpt };
  } catch {
    // A malformed template cannot imply successful validation.
  }
  return { rules: [], excerpt };
}
