import { stringify } from "yaml";
import { attachmentProblem, bindingActions, bindingSpec, isBinding, isException, isNativePolicy } from "./admission-attachments";
import { readAdmissionInput } from "./admission-input";
import { isCelException } from "./cel-exceptions";
import { CEL_KINDS, unitFromCelPolicy } from "./cel-policy";
import { unitsFromKyvernoV1 } from "./classic-v1";
import { computeScore, filterPolicyDocs, parseDocs } from "./doc-parser";
import {
  CLUSTER_SCOPED,
  describeChanges,
  dig,
  type Env,
  imagesOf,
  kindOf,
  l,
  labelsOf,
  list,
  nameOf,
  plural,
  podView,
  redactSecrets,
  same,
  STAGE_ORDER,
  str,
  strings,
  type Unit,
  unsupported,
} from "./engine-shared";
import { rememberNamespace } from "./namespace-context";
import { isObj, type MergeChange } from "./pattern";
import { parseResourceLists } from "./resource-list-context";
import { staticInputs } from "./static-context";
import type {
  Action,
  EngineInput,
  EngineOutput,
  GenItem,
  L,
  Obj,
  Outcome,
  PolicyInfo,
  ResourceResult,
  RuleResult,
} from "./types";

export { computeScore, filterPolicyDocs, plural, STAGE_ORDER };

function policyUnitsForDoc(doc: Obj, attachments: Obj[] = []): { units: Unit[]; info: PolicyInfo } | null {
  const kind = kindOf(doc);
  const api = str(doc["apiVersion"]);
  let mine: Unit[];
  if ((kind === "ClusterPolicy" || kind === "Policy") && api.startsWith("kyverno.io/")) mine = unitsFromKyvernoV1(doc);
  else if (isNativePolicy(doc)) mine = attachments.filter((b) => isBinding(b) && bindingSpec(b)["policyName"] === nameOf(doc)).flatMap((b) => {
    const actions = bindingActions(b);
    return actions.length ? actions.map((a) => unitFromCelPolicy(doc, b, a)) : [unitFromCelPolicy(doc, b)];
  });
  else if (api === "policies.kyverno.io/v1" && CEL_KINDS.includes(kind)) mine = [unitFromCelPolicy(doc)];
  else return null;
  return {
    units: mine,
    info: {
      name: nameOf(doc) || "policy",
      kind,
      rules: mine.length,
      actions: [...new Set(mine.flatMap((u) =>
        (u.type === "validate" || u.type === "verifyImages") && u.action !== null ? [u.action] : []
      ))],
      types: [...new Set(mine.map((u) => u.type))],
    },
  };
}

/** Lists every supported policy document in a multi-document policy buffer, preserving order. */
export function listPolicies(policyYaml: string): PolicyInfo[] {
  const parsed = parseDocs(policyYaml, "policy");
  if (parsed.errors.length) return [];
  const infos: PolicyInfo[] = [];
  for (const doc of parsed.docs) {
    const entry = policyUnitsForDoc(doc, parsed.docs);
    if (entry) infos.push(entry.info);
  }
  return infos;
}

/** Models CREATE unless the workspace supplies one supported root UPDATE. */
export function runEngine(input: EngineInput): EngineOutput {
  const policy = parseDocs(input.policy, "policy");
  const resources = parseDocs(input.resources, "resources");
  const context = parseDocs(input.context, "context");
  const errors = [...policy.errors, ...resources.errors, ...context.errors];

  const warnings: L[] = [];
  if (policy.skipped)
    warnings.push(
      l(
        `Bỏ qua giá trị YAML trong policy vì không phải đối tượng (số lượng: ${policy.skipped}).`,
        `Skipped policy YAML values that are not objects (count: ${policy.skipped}).`,
      ),
    );
  const units: Unit[] = [];
  const infos: PolicyInfo[] = [];
  const attachments = [...policy.docs, ...context.docs];
  const attachmentIds = new Set<string>();
  for (const [source, docs] of [["policy", policy.docs], ["context", context.docs]] as const) {
    for (const d of docs) {
      if (source === "context" && isNativePolicy(d)) continue;
      const problem = attachmentProblem(d, attachmentIds);
      if (problem) errors.push({ source, message: l(
        `Không thể xác định ${kindOf(d)} "${nameOf(d)}": ${problem}.`,
        `Cannot resolve ${kindOf(d)} "${nameOf(d)}": ${problem}.`,
      ) });
    }
  }
  let unsupportedPolicies = 0;
  for (const doc of policy.docs) {
    if (isBinding(doc) || isException(doc) || isCelException(doc)) continue;
    const entry = policyUnitsForDoc(doc, attachments);
    if (!entry) {
      unsupportedPolicies += 1;
      warnings.push(
        l(
          `Chưa mô phỏng được loại "${kindOf(doc) || "?"}" (${nameOf(doc) || "không tên"}).`,
          `Kind "${kindOf(doc) || "?"}" (${nameOf(doc) || "unnamed"}) is not simulated yet.`,
        ),
      );
      continue;
    }
    units.push(...entry.units);
    infos.push(entry.info);
  }
  if (!errors.length && !infos.length)
    errors.push({
      source: "policy",
      message: l(
        "Không tìm thấy policy nào mô phỏng được. Hỗ trợ: ClusterPolicy, Policy, ValidatingPolicy.",
        "No policy that can be simulated was found. Supported: ClusterPolicy, Policy, ValidatingPolicy.",
      ),
    });

  const inputs = resources.docs.flatMap((object, index) =>
    kindOf(object) && nameOf(object) ? [{ object, sourceLine: resources.sourceLines[index] }] : []);
  const objects = inputs.map((item) => item.object);
  const incompleteObjects = resources.docs.length - objects.length;
  const skippedResourceInputs = incompleteObjects + resources.skipped;
  if (incompleteObjects)
    warnings.push(
      l(
        `Bỏ qua tài nguyên thiếu kind hoặc metadata.name (số lượng: ${incompleteObjects}).`,
        `Skipped a resource because it has no kind or metadata.name (count: ${incompleteObjects}).`,
      ),
    );
  if (resources.skipped)
    warnings.push(
      l(
        `Bỏ qua ${resources.skipped} giá trị tài nguyên không phải đối tượng YAML.`,
        `Skipped ${resources.skipped} resource values that are not YAML objects.`,
      ),
    );
  if (!resources.errors.length && !objects.length)
    errors.push({
      source: "resources",
      message: l("Chưa có tài nguyên nào để thử (cần kind và metadata.name).", "No resources to test (kind and metadata.name are required)."),
    });
  const admission = readAdmissionInput(context.docs, resources.docs, skippedResourceInputs);
  if (typeof admission === "string") errors.push({ source: "context", message: same(admission) });
  if (errors.length || typeof admission === "string") return { ok: false, errors };

  const seen = new Map<string, number>();
  for (const o of objects) {
    const kind = kindOf(o);
    const ns = admission.operation === "UPDATE" ? admission.namespace : CLUSTER_SCOPED.has(kind) ? "" : str(dig(o, "metadata", "namespace"), "default");
    const key = `${kind}/${ns}/${nameOf(o)}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const [key, n] of seen) {
    if (n > 1)
      warnings.push(
        l(
          `Tài nguyên "${key}" xuất hiện ${n} lần trong input; mỗi dòng được mô phỏng riêng, không phải trạng thái của một cluster.`,
          `Resource "${key}" appears ${n} times in the input; input rows are simulated separately, not as one cluster state.`,
        ),
      );
  }

  const env: Env = {
    admission,
    staticInputs: staticInputs(objects, context.docs),
    nsLabels: new Map(),
    exceptions: attachments.filter(isException),
    celExceptions: attachments.filter(isCelException),
    paramDocs: [...resources.docs, ...context.docs],
    resourceLists: parseResourceLists(context.docs),
    signed: context.docs.flatMap((d) => strings(d["signedImages"])),
  };
  for (const o of [...context.docs, ...objects]) {
    if (o["apiVersion"] === "v1" && kindOf(o) === "Namespace" && nameOf(o))
      rememberNamespace(env.nsLabels, nameOf(o), labelsOf(o));
  }

  const nodeNames = new Set(objects.filter((o) => kindOf(o) === "Node").map(nameOf));
  const occurrence = new Map<string, number>();
  const usedIds = new Set<string>();
  const out: ResourceResult[] = inputs.map(({ object: original, sourceLine }) => {
    const kind = kindOf(original);
    const ns = admission.operation === "UPDATE" ? admission.namespace : CLUSTER_SCOPED.has(kind) ? "" : str(dig(original, "metadata", "namespace"), "default");
    const key = `${kind}/${ns}/${nameOf(original)}`;
    const total = seen.get(key) ?? 1;
    let id = key;
    let inputOccurrence: ResourceResult["inputOccurrence"];
    if (total > 1) {
      const index = (occurrence.get(key) ?? 0) + 1;
      occurrence.set(key, index);
      inputOccurrence = { index, total };
      id = `${key}#${index}`;
      while (seen.has(id) || usedIds.has(id)) id += "#";
      usedIds.add(id);
    }
    let current = original;
    const results: (Omit<RuleResult, "changes"> & { changes: MergeChange[] })[] = [];
    let secret = kind === "Secret";
    const generated: GenItem[] = [];
    let blocked = false;
    for (const stage of STAGE_ORDER) {
      for (const unit of units) {
        if (unit.type !== stage || (stage === "generate" && blocked)) continue;
        const r = admission.operation === "UPDATE" && !unit.supportsUpdate
          ? unsupported("UPDATE for this policy type")
          : unit.run(current, ns, env);
        if (!r) continue;
        results.push({
          policy: unit.policy,
          rule: unit.rule,
          type: unit.type,
          action: unit.action,
          status: r.status,
          message: r.message,
          changes: r.changes ?? [],
          ...(r.evidence && { evidence: r.evidence }),
        });
        if (r.obj) {
          current = r.obj;
          // Simulation permits a patch to alter kind; do not let it unmark a Secret.
          secret ||= kindOf(current) === "Secret";
        }
        if (r.generated) generated.push(...r.generated);
        if (r.status === "fail" && unit.action === "Enforce") blocked = true;
      }
    }
    const failed = (a: Action) => results.some((r) => r.status === "fail" && r.action === a);
    const known = results.filter((r) => r.status !== "error" && r.status !== "skipped");
    const knownOutcome: Outcome = blocked
      ? "blocked"
      : failed("Audit")
        ? "audited"
        : failed("Warn")
          ? "warned"
          : !known.length
            ? "unmatched"
            : "passed";
    const unevaluated = results.filter((r) => r.status === "error").length;
    const outcome: Outcome = blocked
      ? "blocked"
      : failed("Audit")
        ? "audited"
        : failed("Warn")
          ? "warned"
          : !known.length && !unevaluated
            ? "unmatched"
            : unevaluated > 0
              ? "unknown"
              : "passed";
    return {
      id,
      ...(inputOccurrence ? { inputOccurrence } : {}),
      ...(sourceLine !== undefined ? { sourceLine } : {}),
      kind,
      name: nameOf(original),
      namespace: ns,
      outcome,
      knownOutcome,
      unevaluated,
      mutated: results.some((r) => r.status === "mutated"),
      generated,
      results: results.map((r) => ({ ...r, changes: describeChanges(r.changes, secret) })),
      images: imagesOf(original),
      nodeName: kind === "Pod" ? str(dig(original, "spec", "nodeName")) : "",
      viaTemplate: kind !== "Pod" && podView(original) !== null,
      nodeMissing: kind === "Pod" && str(dig(original, "spec", "nodeName")) !== "" && !nodeNames.has(str(dig(original, "spec", "nodeName"))),
      labels: labelsOf(original),
      owners: list(dig(original, "metadata", "ownerReferences")).filter(isObj).map((owner) => ({ kind: str(owner["kind"]), name: str(owner["name"]) })),
      ...(results.some((r) => r.status === "mutated")
        ? { beforeYaml: stringify(redactSecrets(original, secret)), afterYaml: stringify(redactSecrets(current, secret)) }
        : {}),
    };
  });

  const unevaluatedRules = out.reduce((n, r) => n + r.unevaluated, 0);
  return {
    ok: true,
    evaluation: {
      operation: admission.operation,
      resources: out,
      policies: infos,
      warnings,
      score: computeScore(out),
      complete: unsupportedPolicies === 0 && policy.skipped === 0 && unevaluatedRules === 0 && skippedResourceInputs === 0,
      skippedResourceInputs,
      unevaluatedRules,
    },
  };
}
