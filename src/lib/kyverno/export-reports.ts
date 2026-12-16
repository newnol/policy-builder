import { stringify } from "yaml";
import type { WorkspaceEntry } from "../workspace";
import { compareStrings } from "./policy-canonical";
import { matchPolicyProvenance, type PolicyProvenance } from "./parity-ledger";
import type { Evaluation, L, Lang, Outcome, ResourceResult } from "./types";
import type { WhatIfDiff } from "./what-if";

export interface MarkdownReportInput {
  evaluation: Evaluation;
  lang: Lang;
  whatIfDiff?: WhatIfDiff | null | undefined;
  policyRevisions?: ReadonlyMap<string, string> | undefined;
}

export interface KyvernoTestManifestInput {
  evaluation: Evaluation;
  entries: readonly WorkspaceEntry[];
  disabledPolicies: ReadonlySet<string>;
}

const l = (vi: string, en: string): L => ({ vi, en });

const OUTCOME_LABEL: Record<Outcome, L> = {
  blocked: l("Bị chặn", "Blocked"),
  audited: l("Ghi nhận", "Audited"),
  warned: l("Cảnh báo", "Warned"),
  unknown: l("Chưa mô phỏng", "Not simulated"),
  passed: l("Đạt", "Passed"),
  unmatched: l("Ngoài phạm vi", "Out of scope"),
};

const PROVENANCE_LABEL: Record<PolicyProvenance["status"], L> = {
  "kind-verified": l("Đối chiếu: Kind", "Ref: Kind"),
  "cli-verified": l("Đối chiếu: CLI", "Ref: CLI"),
  "partial-gap": l("Đối chiếu một phần", "Partial ref"),
  "edited-reference": l("Đã sửa / khác tác vụ (chỉ tham khảo)", "Edited / op mismatch (ref only)"),
  "local-only": l("Mô phỏng cục bộ", "Local simulation"),
};

const OUTCOME_ORDER: readonly Outcome[] = ["blocked", "unknown", "audited", "warned", "passed", "unmatched"];
const FLAGGED_SET = new Set<Outcome>(["blocked", "unknown", "audited", "warned"]);
const MAX_FLAGGED_ROWS = 50;
const MAX_DIFF_ROWS = 30;

function formatProvenanceCell(prov: PolicyProvenance, lang: Lang): string {
  const base = PROVENANCE_LABEL[prov.status][lang];
  if (prov.fixtureId && prov.exactRevisionMatch && prov.operationMatched) {
    return `${base} (\`${prov.fixtureId}\`)`;
  }
  if (prov.fixtureId && prov.status === "edited-reference") {
    return `${base} (\`${prov.fixtureId}\`)`;
  }
  return base;
}

function escapeMd(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

export function buildMarkdownReport(input: MarkdownReportInput): string {
  const { evaluation, lang, whatIfDiff, policyRevisions } = input;
  const vi = lang === "vi";
  const lines: string[] = [];

  lines.push(vi ? "# Báo cáo kiểm tra chính sách Kyverno (Policy Builder)" : "# Kyverno Policy Simulation Report (Policy Builder)");
  lines.push("");
  lines.push(
    vi
      ? "> [!NOTE]\n> Báo cáo này được tạo cục bộ từ mô phỏng trình duyệt. Đây không phải xác minh admission trên cluster thật."
      : "> [!NOTE]\n> Generated locally from browser simulation. This does not certify live cluster admission behavior.",
  );
  lines.push("");

  const scoreText = evaluation.score.value === null ? "–/100" : `${evaluation.score.value}/100`;
  const coverageText = evaluation.complete
    ? vi
      ? "Đầy đủ (0 rule chưa mô phỏng)"
      : "Complete (0 unsimulated rules)"
    : vi
      ? `Chưa đầy đủ (${evaluation.unevaluatedRules} rule chưa mô phỏng)`
      : `Incomplete (${evaluation.unevaluatedRules} unsimulated rule(s))`;

  lines.push(`- **${vi ? "Điểm tuân thủ" : "Compliance Score"}:** ${scoreText} (${evaluation.score.inScope}/${evaluation.score.total} ${vi ? "tài nguyên trong phạm vi" : "in scope"})`);
  lines.push(`- **${vi ? "Tác vụ mô phỏng" : "Simulated operation"}:** \`${evaluation.operation}\``);
  lines.push(`- **${vi ? "Độ phủ mô phỏng" : "Simulation coverage"}:** ${coverageText}`);
  lines.push("");

  lines.push(vi ? "## Tổng hợp trạng thái" : "## Outcome Summary");
  lines.push("");
  lines.push(`| ${vi ? "Trạng thái" : "Outcome"} | ${vi ? "Số lượng" : "Count"} |`);
  lines.push("| --- | ---: |");
  for (const o of OUTCOME_ORDER) {
    const count = evaluation.resources.filter((r) => r.outcome === o).length;
    lines.push(`| ${OUTCOME_LABEL[o][lang]} | ${count} |`);
  }
  lines.push("");

  if (whatIfDiff) {
    lines.push(vi ? "## So sánh What-If với baseline" : "## What-If Baseline Diff");
    lines.push("");
    const beforeStr = whatIfDiff.beforeScore === null ? "–" : `${whatIfDiff.beforeScore}`;
    const afterStr = whatIfDiff.afterScore === null ? "–" : `${whatIfDiff.afterScore}`;
    const deltaStr =
      whatIfDiff.scoreDelta === null
        ? "–"
        : whatIfDiff.scoreDelta > 0
          ? `+${whatIfDiff.scoreDelta}`
          : `${whatIfDiff.scoreDelta}`;
    lines.push(`- **${vi ? "Điểm" : "Score"}:** ${beforeStr} -> ${afterStr} (${deltaStr})`);
    lines.push(
      `- **${vi ? "Thay đổi" : "Changes"}:** +${whatIfDiff.newlyBlocked} ${vi ? "mới bị chặn" : "newly blocked"}, +${whatIfDiff.newlyFlagged} ${vi ? "mới bị gắn cờ" : "newly flagged"}, -${whatIfDiff.newlyCompliant} ${vi ? "mới đạt" : "newly compliant"}, ${whatIfDiff.severityChanged} ${vi ? "đổi mức độ" : "severity changed"}, +${whatIfDiff.added} ${vi ? "thêm" : "added"}, -${whatIfDiff.removed} ${vi ? "bỏ" : "removed"}`,
    );

    const changedRows = whatIfDiff.deltas.filter((d) => d.delta !== "unchanged");
    if (changedRows.length > 0) {
      lines.push("");
      lines.push(`| ${vi ? "Tài nguyên" : "Resource"} | ${vi ? "Trước" : "Before"} | ${vi ? "Sau" : "After"} | ${vi ? "Biến động" : "Delta"} |`);
      lines.push("| --- | --- | --- | --- |");
      for (const row of changedRows.slice(0, MAX_DIFF_ROWS)) {
        const beforeCell = row.beforeOutcome ? OUTCOME_LABEL[row.beforeOutcome][lang] : "—";
        const afterCell = row.afterOutcome ? OUTCOME_LABEL[row.afterOutcome][lang] : "—";
        lines.push(`| \`${escapeMd(row.id)}\` | ${beforeCell} | ${afterCell} | \`${row.delta}\` |`);
      }
      if (changedRows.length > MAX_DIFF_ROWS) {
        lines.push("");
        lines.push(vi ? `*Còn ${changedRows.length - MAX_DIFF_ROWS} tài nguyên thay đổi khác.*` : `*+${changedRows.length - MAX_DIFF_ROWS} more changed resources omitted.*`);
      }
    }
    lines.push("");
  }

  lines.push(vi ? "## Danh sách policy & đối chiếu" : "## Policies & Provenance");
  lines.push("");
  lines.push(`| Policy | ${vi ? "Hành động" : "Actions"} | ${vi ? "Nguồn đối chiếu" : "Reference Provenance"} |`);
  lines.push("| --- | --- | --- |");
  const sortedPolicies = [...evaluation.policies].sort((a, b) =>
    compareStrings(`${a.kind}/${a.name}`, `${b.kind}/${b.name}`),
  );
  for (const p of sortedPolicies) {
    const key = `${p.kind}/${p.name}`;
    const prov = matchPolicyProvenance({
      policy: p,
      revision: policyRevisions?.get(key),
      operation: evaluation.operation,
    });
    const actions = p.actions.length ? p.actions.join(", ") : p.types.join(", ");
    lines.push(`| \`${escapeMd(key)}\` | ${escapeMd(actions)} | ${escapeMd(formatProvenanceCell(prov, lang))} |`);
  }
  lines.push("");

  const flagged = evaluation.resources
    .filter((r) => FLAGGED_SET.has(r.outcome))
    .sort((a, b) => {
      const ra = OUTCOME_ORDER.indexOf(a.outcome);
      const rb = OUTCOME_ORDER.indexOf(b.outcome);
      if (ra !== rb) return ra - rb;
      return compareStrings(a.id, b.id);
    });

  if (flagged.length > 0) {
    lines.push(vi ? "## Tài nguyên cần chú ý" : "## Flagged Resources");
    lines.push("");
    lines.push(`| ${vi ? "Tài nguyên" : "Resource"} | ${vi ? "Trạng thái" : "Outcome"} | ${vi ? "Rule vi phạm / chưa rõ" : "Failed / Unsimulated Rules"} |`);
    lines.push("| --- | --- | --- |");
    for (const r of flagged.slice(0, MAX_FLAGGED_ROWS)) {
      const hitRules = r.results
        .filter((res) => res.status === "fail" || res.status === "error")
        .map((res) => `${res.policy}/${res.rule}`)
        .sort(compareStrings);
      const rulesCell = hitRules.length ? hitRules.map((id) => `\`${escapeMd(id)}\``).join(", ") : "—";
      lines.push(`| \`${escapeMd(r.id)}\` | ${OUTCOME_LABEL[r.outcome][lang]} | ${rulesCell} |`);
    }
    if (flagged.length > MAX_FLAGGED_ROWS) {
      lines.push("");
      lines.push(
        vi
          ? `*Còn ${flagged.length - MAX_FLAGGED_ROWS} tài nguyên cần chú ý khác.*`
          : `*+${flagged.length - MAX_FLAGGED_ROWS} more flagged resources omitted.*`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

export function buildKyvernoTestManifest(input: KyvernoTestManifestInput): string {
  const { evaluation, entries, disabledPolicies } = input;
  const policies = entries
    .filter((e) => e.role === "policy" && e.enabled)
    .map((e) => e.path)
    .sort(compareStrings);
  const resources = entries
    .filter((e) => e.role === "resources" && e.enabled)
    .map((e) => e.path)
    .sort(compareStrings);

  const sortedResources: ResourceResult[] = [...evaluation.resources].sort((a, b) => compareStrings(a.id, b.id));
  const results: Array<{
    policy: string;
    rule: string;
    resources: string[];
    kind: string;
    namespace?: string;
    result: "pass" | "fail";
  }> = [];
  let omittedCount = 0;

  for (const res of sortedResources) {
    const sortedRules = [...res.results].sort((a, b) =>
      compareStrings(`${a.policy}/${a.rule}`, `${b.policy}/${b.rule}`),
    );
    for (const rule of sortedRules) {
      if (rule.type === "validate" && (rule.status === "pass" || rule.status === "fail")) {
        results.push({
          policy: rule.policy,
          rule: rule.rule,
          resources: [res.name],
          kind: res.kind,
          ...(res.namespace ? { namespace: res.namespace } : {}),
          result: rule.status,
        });
      } else if (rule.status === "error" || rule.status === "mutated" || rule.status === "generated") {
        omittedCount += 1;
      }
    }
  }

  const header: string[] = [
    "# Generated locally by Policy Builder (offline simulation)",
    `# Operation: ${evaluation.operation}`,
  ];
  if (disabledPolicies.size > 0) {
    header.push(`# Disabled policies excluded: ${[...disabledPolicies].sort(compareStrings).join(", ")}`);
  }
  if (!evaluation.complete || omittedCount > 0) {
    header.push(
      `# Note: ${omittedCount} unsimulated or non-validate rule result(s) omitted; verify locally with kyverno test.`,
    );
  }

  const manifest = {
    apiVersion: "cli.kyverno.io/v1alpha1",
    kind: "Test",
    metadata: { name: "policy-builder-export" },
    policies,
    resources,
    results,
  };

  return `${header.join("\n")}\n${stringify(manifest)}`;
}
