import { LineCounter, isMap, isScalar, isSeq, parseAllDocuments, type YAMLMap } from "yaml";
import { bindingSpec, isBinding, isNativePolicy } from "./kyverno/admission-attachments";
import { isObj } from "./kyverno/pattern";
import type { RuleIdentity } from "./kyverno/resource-location";
import type { Obj, RuleResult } from "./kyverno/types";
import type { WorkspaceEntry } from "./workspace";

type Location = { path: string; line: number };
type NativeSource = {
  status: "other-policy" | "unavailable" | "exact";
  location: Location | null;
};
type ParsedDocument = ReturnType<typeof parseAllDocuments>[number];
type InputNode = { object: unknown; node: YAMLMap | null };
type SavedDocument = { entry: WorkspaceEntry; object: Obj; kind: string; name: string; line: number | undefined; expressionLine: number | undefined; node: YAMLMap | null; lines: LineCounter };

const noCandidate: NativeSource = { status: "other-policy", location: null };
const unavailable: NativeSource = { status: "unavailable", location: null };
const mapNode = (node: unknown) => isMap(node) ? node : null;

function validationLine(node: YAMLMap | null, lines: LineCounter): number | undefined {
  if (!node) return undefined;
  const spec = node.get("spec", true);
  const field = isMap(spec)
    ? spec.items.find(({ key }) => isScalar(key) && key.value === "validations")
    : undefined;
  const offset = isScalar(field?.key) ? field.key.range?.[0] : node.range?.[0];
  return offset === undefined ? undefined : lines.linePos(offset).line;
}

function singleExpressionLine(node: YAMLMap | null, lines: LineCounter): number | undefined {
  const spec = node?.get("spec", true);
  const validations = isMap(spec) ? spec.get("validations", true) : null;
  if (!isSeq(validations) || validations.items.length !== 1 || !isMap(validations.items[0])) return undefined;
  const expression = validations.items[0].items.find(({ key }) => isScalar(key) && key.value === "expression");
  if (!isScalar(expression?.key) || !isScalar(expression.value) || typeof expression.value.value !== "string") return undefined;
  const offset = expression.key.range?.[0];
  return offset === undefined ? undefined : lines.linePos(offset).line;
}

function rawDocumentName(object: Obj): string {
  const metadata = object["metadata"];
  const supplied = isObj(metadata) ? metadata["name"] : undefined;
  return typeof supplied === "string" ? supplied : "";
}

function inputNodes(doc: ParsedDocument, disabled?: ReadonlySet<string>): InputNode[] {
  const root: unknown = doc.toJS();
  if (!isObj(root)) return [];
  const kind = root["kind"];
  const key = `${typeof kind === "string" ? kind : ""}/${rawDocumentName(root)}`;
  // Like the engine, filter top-level Policy documents before flattening a List.
  if (disabled?.has(key)) return [];
  const node = mapNode(doc.contents);
  if (kind !== "List") return [{ object: root, node }];
  const values = root["items"];
  if (!Array.isArray(values)) return [];
  const items = node?.get("items", true);
  return values.map((object: unknown, index) => ({
    object,
    node: mapNode(isSeq(items) ? items.items[index] : null),
  }));
}

function describeNode(
  input: InputNode,
  entry: WorkspaceEntry,
  lines: LineCounter,
): SavedDocument[] {
  const { object, node } = input;
  if (!isObj(object)) return [];
  const kind = object["kind"];
  if (typeof kind !== "string") return [];
  const rawName = rawDocumentName(object);
  const native = isNativePolicy(object);
  if (!rawName && (native || isBinding(object))) return [];
  const line = native ? validationLine(node, lines) : undefined;
  const expressionLine = native || isKyvernoCelPolicy(object) ? singleExpressionLine(node, lines) : undefined;
  // Classic and Kyverno CEL results use the display fallback; native identities do not.
  return [{ entry, object, kind, name: rawName || "policy", line, expressionLine, node, lines }];
}

function savedDocuments(
  applied: readonly WorkspaceEntry[],
  disabled: ReadonlySet<string>,
): SavedDocument[] {
  return applied.flatMap((entry) => {
    if (!entry.enabled || entry.role === "resources") return [];
    const lines = new LineCounter();
    const visibility = entry.role === "policy" ? disabled : undefined;
    return parseAllDocuments(entry.content, { lineCounter: lines }).flatMap((doc) =>
      doc.errors.length ? [] : inputNodes(doc, visibility).flatMap((node) => describeNode(node, entry, lines)),
    );
  });
}

function stillSaved(entry: WorkspaceEntry, drafts: readonly WorkspaceEntry[]): boolean {
  return drafts.some((draft) => draft.path === entry.path && draft.role === entry.role &&
    draft.enabled && draft.content === entry.content);
}

function emitsClassicRule(candidate: unknown, index: number, rule: string): boolean {
  if (!isObj(candidate)) return false;
  const explicit = candidate["name"];
  const name = typeof explicit === "string" && explicit !== "" ? explicit : `rule-${index + 1}`;
  if (name !== rule) return false;
  const verify = candidate["verifyImages"];
  return isObj(candidate["validate"]) || isObj(candidate["mutate"]) ||
    isObj(candidate["generate"]) || (Array.isArray(verify) && verify.some(isObj));
}

function hasCompetingRule({ object, kind }: SavedDocument, rule: RuleIdentity): boolean {
  if (kind === "ValidatingPolicy" || kind === "NamespacedValidatingPolicy")
    return rule.rule === rule.policy;
  const api = object["apiVersion"];
  if ((kind !== "ClusterPolicy" && kind !== "Policy") ||
      typeof api !== "string" || !String(api).startsWith("kyverno.io/")) return false;
  const spec = object["spec"];
  const rules = isObj(spec) ? spec["rules"] : undefined;
  return Array.isArray(rules) && rules.some((candidate, index) =>
    emitsClassicRule(candidate, index, rule.rule));
}

function isMatchingBinding({ name, object }: SavedDocument, rule: RuleIdentity): boolean {
  return name === rule.rule && isBinding(object) && bindingSpec(object)["policyName"] === rule.policy;
}

function findParents(
  documents: readonly SavedDocument[],
  rule: RuleIdentity,
): SavedDocument[] {
  const policies = documents.filter(({ entry, name }) => entry.role === "policy" && name === rule.policy);
  if (policies.some((policy) => hasCompetingRule(policy, rule))) return [];
  return policies.filter(({ object }) => isNativePolicy(object));
}

function isKyvernoCelPolicy(object: Obj): boolean {
  return object["apiVersion"] === "policies.kyverno.io/v1" &&
    (object["kind"] === "ValidatingPolicy" || object["kind"] === "NamespacedValidatingPolicy");
}

/** A pass/fail result does not identify an individual CEL expression when a policy has several. */
export function findSavedEvidenceRuleSource(
  applied: readonly WorkspaceEntry[],
  drafts: readonly WorkspaceEntry[],
  disabled: ReadonlySet<string>,
  rule: Pick<RuleResult, "policy" | "rule" | "type" | "status" | "evidence">,
): Location | null {
  if (rule.type !== "validate" || (rule.status !== "pass" && rule.status !== "fail")) return null;
  try {
    const documents = savedDocuments(applied, disabled);
    const candidates = rule.evidence?.kind === "cel"
      ? documents.filter((doc) => doc.entry.role === "policy" && doc.name === rule.policy &&
          (isNativePolicy(doc.object) || hasCompetingRule(doc, rule)))
      : documents.filter(({ entry, name }) => entry.role === "policy" && name === rule.policy);
    const [candidate] = candidates;
    if (candidates.length !== 1 || !candidate || !stillSaved(candidate.entry, drafts)) return null;
    if (rule.evidence?.kind === "cel") {
      const spec = candidate.node?.get("spec", true);
      if (!isMap(spec) || rawDocumentName(candidate.object) !== rule.policy) return null;
      let validations;
      if (isNativePolicy(candidate.object)) {
        const bindings = documents.filter((doc) => isMatchingBinding(doc, rule));
        if (bindings.length !== 1 || !stillSaved(bindings[0]!.entry, drafts)) return null;
        validations = spec.get("validations", true);
      } else if (isKyvernoCelPolicy(candidate.object) && rule.policy === rule.rule) {
        validations = spec.get("validations", true);
      } else if (["ClusterPolicy", "Policy"].includes(candidate.kind) &&
                 String(candidate.object["apiVersion"]).startsWith("kyverno.io/")) {
        const rules = spec.get("rules", true);
        if (!isSeq(rules)) return null;
        const matches = rules.items.filter((node, idx) =>
          isMap(node) && (node.get("name") || `rule-${idx + 1}`) === rule.rule);
        if (matches.length !== 1 || !isMap(matches[0])) return null;
        const validate = matches[0].get("validate", true);
        const cel = isMap(validate) ? validate.get("cel", true) : null;
        validations = isMap(cel) ? cel.get("expressions", true) : null;
      }
      const item = isSeq(validations) ? validations.items[rule.evidence.validationIndex] : null;
      const expression = isMap(item)
        ? item.items.find(({ key }) => isScalar(key) && key.value === "expression")
        : undefined;
      if (!isScalar(expression?.key) || !isScalar(expression.value) ||
          expression.value.value !== rule.evidence.expression) return null;
      const offset = expression.key.range?.[0];
      return offset === undefined ? null : { path: candidate.entry.path, line: candidate.lines.linePos(offset).line };
    }
    if (!candidate.expressionLine) return null;
    if (isNativePolicy(candidate.object)) {
      return findNativeSource(documents, drafts, rule, true).location;
    }
    if (!isKyvernoCelPolicy(candidate.object) || rawDocumentName(candidate.object) !== rule.policy || rule.rule !== rule.policy) return null;
    return { path: candidate.entry.path, line: candidate.expressionLine };
  } catch {
    return null;
  }
}

function findNativeSource(
  documents: readonly SavedDocument[],
  drafts: readonly WorkspaceEntry[],
  rule: RuleIdentity,
  exactExpression: boolean,
): NativeSource {
  const bindings = documents.filter((doc) => isMatchingBinding(doc, rule));
  // A classic rule with the same policy name can still have a different pair.
  if (!bindings.length) return noCandidate;
  const binding = bindings[0];
  const parents = findParents(documents, rule);
  const [parent] = parents;
  const line = exactExpression ? parent?.expressionLine : parent?.line;
  if (bindings.length !== 1 || parents.length !== 1 || !binding || !parent || !line ||
      !stillSaved(parent.entry, drafts) || !stillSaved(binding.entry, drafts)) return unavailable;
  return { status: "exact", location: { path: parent.entry.path, line } };
}

/** Locate the saved native policy's validations, not a guessed rule named after its binding. */
export function findSavedNativeRuleSource(
  applied: readonly WorkspaceEntry[],
  drafts: readonly WorkspaceEntry[],
  disabled: ReadonlySet<string>,
  rule: RuleIdentity,
): NativeSource {
  try {
    return findNativeSource(savedDocuments(applied, disabled), drafts, rule, false);
  } catch {
    return unavailable;
  }
}
