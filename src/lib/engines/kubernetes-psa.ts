import { LineCounter, parseAllDocuments } from "yaml";
import { isObj } from "../kyverno/pattern";
import { evaluatePodSecurity } from "../kyverno/pod-security";
import type { Action, EngineError, EngineInput, EngineOutput, Obj, Outcome, ResourceResult, RuleResult, Source } from "../kyverno/types";
import type { EngineAdapter } from "./types";

const l = (vi: string, en: string) => ({ vi, en });
const prefix = "pod-security.kubernetes.io/";
const modes = { enforce: "Enforce", audit: "Audit", warn: "Warn" } as const satisfies Record<string, Action>;
const keys = new Set(Object.keys(modes).flatMap((mode) => [mode, `${mode}-version`]).map((key) => prefix + key));
const obj = (value: unknown): Obj => isObj(value) ? value : {};
const str = (value: unknown): string => typeof value === "string" ? value : "";
const isNamespace = (value: Obj) => value["apiVersion"] === "v1" && value["kind"] === "Namespace";
const readLabels = (value: Obj) => obj(obj(value["metadata"])["labels"]);

const levelOf = (labels: Obj, mode: string) =>
  labels[prefix + mode] ?? (mode === "warn" ? labels[prefix + "enforce"] : undefined);
const versionOf = (labels: Obj, mode: string) =>
  labels[prefix + mode + "-version"] ??
  (mode === "warn" && labels[prefix + "warn"] === undefined ? labels[prefix + "enforce-version"] : undefined);

function evaluate(input: EngineInput): EngineOutput {
  const errors: EngineError[] = [];
  const error = (source: Source, vi: string, en: string, line?: number) => errors.push({ source, ...(line === undefined ? {} : { line }), message: l(vi, en) });
  function parse(source: Source): { item: Obj; line: number }[] {
    const lines = new LineCounter();
    try {
      return parseAllDocuments(input[source], { lineCounter: lines }).flatMap((document) => {
        const line = lines.linePos(document.range[0]).line;
        if (document.errors.length) {
          error(source, "YAML không hợp lệ.", "Invalid YAML.", line);
          return [];
        }
        if (document.contents === null) return [];
        try {
          const item: unknown = document.toJS({ maxAliasCount: 100 });
          if (isObj(item)) return [{ item, line }];
        } catch {
          // Invalid or excessive aliases.
        }
        error(source, "Cần một đối tượng YAML hợp lệ.", "Expected a valid YAML object.", line);
        return [];
      });
    } catch {
      error(source, "Không đọc được YAML.", "Could not parse YAML.");
      return [];
    }
  }

  const namespaces = new Map<string, Obj>();
  for (const { item, line } of parse("policy")) {
    const name = str(obj(item["metadata"])["name"]);
    if (!isNamespace(item) || !name) {
      error("policy", "PSA chỉ nhận Namespace core/v1; không trộn với engine khác.", "PSA accepts only named core/v1 Namespaces; do not mix policy engines.", line);
      continue;
    }
    if (namespaces.has(name)) {
      error("policy", "Namespace trùng tên.", "Duplicate Namespace name.", line);
      continue;
    }
    const labels = readLabels(item);
    if (Object.keys(labels).some((key) => key.startsWith(prefix) && !keys.has(key))) {
      error("policy", "Nhãn PSA không được hỗ trợ.", "Unsupported PSA label.", line);
    }
    for (const mode of Object.keys(modes)) {
      const level = labels[prefix + mode];
      if ((level !== undefined && level !== "privileged" && level !== "baseline" && level !== "restricted") ||
          (labels[prefix + mode + "-version"] !== undefined && typeof labels[prefix + mode + "-version"] !== "string"))
        error("policy", `Nhãn PSA ${mode} không hợp lệ.`, `Invalid PSA ${mode} label.`, line);
    }
    namespaces.set(name, labels);
  }
  if (parse("context").length)
    error("context", "PSA không mô phỏng cấu hình hay ngoại lệ cấp cluster.", "PSA does not simulate cluster configuration or exemptions.");
  const resources = parse("resources");
  if (!resources.length)
    error("resources", "Cần ít nhất một Pod.", "Provide at least one Pod.");
  const seen = new Set<string>();
  const rows = resources.flatMap(({ item, line }): ResourceResult[] => {
    const meta = obj(item["metadata"]);
    const name = str(meta["name"]);
    const namespace = str(meta["namespace"]) || "default";
    if (!name || item["apiVersion"] !== "v1" || item["kind"] !== "Pod" || (meta["namespace"] !== undefined && typeof meta["namespace"] !== "string")) {
      error("resources", "PSA chỉ mô phỏng yêu cầu CREATE Pod core/v1.", "PSA simulates only core/v1 Pod CREATE requests.", line);
      return [];
    }
    if (obj(item["spec"])["ephemeralContainers"] != null) {
      error("resources", "ephemeralContainers cần subresource, không phải Pod CREATE.", "ephemeralContainers requires a subresource request, not Pod CREATE.", line);
      return [];
    }
    const id = `Pod/${namespace}/${name}`;
    if (seen.has(id)) {
      error("resources", "Pod trùng tên trong Namespace.", "Duplicate Pod name in Namespace.", line);
      return [];
    }
    seen.add(id);
    const labels = namespaces.get(namespace);
    const results: RuleResult[] = [];
    if (!labels) {
      results.push({ policy: namespace, rule: "namespace", type: "validate", action: null, status: "error", changes: [],
        message: l("Thiếu Namespace trong ô Policy; không đoán nhãn PSA của cluster.", "Namespace missing in policy input; cannot infer cluster PSA labels.") });
    } else {
      for (const [mode, action] of Object.entries(modes)) {
        const level = levelOf(labels, mode);
        if (level === undefined || level === "privileged") continue;
        const version = versionOf(labels, mode);
        const result = version === "v1.30"
          ? evaluatePodSecurity({ level }, item, "Kubernetes PSA")
          : { status: "error" as const, message: l("Chỉ hỗ trợ PSS v1.30 được ghim rõ ràng.", "Only explicitly pinned PSS v1.30 is supported.") };
        results.push({ policy: namespace, rule: `psa-${mode}`, type: "validate", action, ...result, changes: [] });
      }
    }
    const failing = (action: Action) => results.some((r) => r.action === action && r.status === "fail");
    // PSA short-circuits warn when enforce rejects. Audit still runs on rejected CREATEs.
    if (failing("Enforce")) {
      const warn = results.find((r) => r.action === "Warn");
      if (warn) {
        warn.status = "skipped";
        warn.message = l("Không gửi cảnh báo vì enforce đã từ chối yêu cầu.", "Warn is not emitted because enforce denied the request.");
      }
    }
    const knownOutcome: Outcome = failing("Enforce") ? "blocked" : failing("Warn") ? "warned" : failing("Audit") ? "audited" :
      results.some((r) => r.status === "pass") ? "passed" : "unmatched";
    const unevaluated = results.filter((r) => r.status === "error").length;
    const images = ["containers", "initContainers", "ephemeralContainers"].flatMap((k) => {
      const list = obj(item["spec"])[k];
      return Array.isArray(list) ? list.map((c) => str(obj(c)["image"])).filter(Boolean) : [];
    });
    return [{ id, sourceLine: line, kind: "Pod", name, namespace, outcome: unevaluated ? "unknown" : knownOutcome,
      knownOutcome, unevaluated, mutated: false, generated: [], results, images, viaTemplate: false, nodeMissing: false }];
  });
  if (errors.length) return { ok: false, errors };
  const count = (outcome: Outcome) => rows.filter((row) => row.outcome === outcome).length;
  const total = rows.length, inScope = total - count("unmatched"), unknown = count("unknown");
  const passed = count("passed");
  return { ok: true, evaluation: { operation: "CREATE", resources: rows,
    policies: [...namespaces].map(([name, labels]) => {
      const actions = Object.entries(modes).filter(([mode]) => ["baseline", "restricted"].includes(str(levelOf(labels, mode)))).map(([, action]) => action);
      return { name, kind: "Namespace (Kubernetes PSA)", rules: actions.length, actions, types: ["validate"] };
    }),
    warnings: [l("Kubernetes PSA ngoại tuyến: chỉ Pod CREATE, với mặc định privileged và không có ngoại lệ cấp cluster.",
      "Offline Kubernetes PSA: Pod CREATE only, assuming privileged cluster defaults and no cluster exemptions.")],
    complete: unknown === 0, skippedResourceInputs: 0, unevaluatedRules: rows.reduce((sum, row) => sum + row.unevaluated, 0),
    score: { total, inScope, passed, unknown, blocked: count("blocked"), warned: count("warned"), audited: count("audited"),
      value: inScope > 0 && unknown === 0 ? Math.round(100 * passed / inScope) : null } } };
}

export const kubernetesPsaAdapter: EngineAdapter = {
  id: "kubernetes-psa",
  label: l("Kubernetes Pod Security Admission (mô phỏng)", "Kubernetes Pod Security Admission (simulated)"),
  supports(policyYaml) {
    try {
      // Claim mixed input too, so evaluate rejects it rather than silently ignoring PSA.
      return parseAllDocuments(policyYaml).some((document) => {
        if (document.errors.length) return false;
        try {
          const item = obj(document.toJS({ maxAliasCount: 100 }));
          return isNamespace(item) && Object.keys(readLabels(item)).some((key) => key.startsWith(prefix));
        } catch {
          return false;
        }
      });
    } catch {
      return false;
    }
  },
  evaluate,
};
