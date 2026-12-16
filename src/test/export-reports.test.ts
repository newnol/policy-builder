import { describe, expect, it } from "vitest";
import { parseAllDocuments, stringify } from "yaml";
import { runEngine } from "@/lib/kyverno/engine";
import { buildKyvernoTestManifest, buildMarkdownReport } from "@/lib/kyverno/export-reports";
import { extractPolicyDocsByKey } from "@/lib/kyverno/parity-ledger";
import { TEMPLATE_PACKS } from "@/lib/kyverno/packs";
import { computeWhatIfDiff } from "@/lib/kyverno/what-if";
import type { WorkspaceEntry } from "@/lib/workspace";

const secretKey = "SUPER_SECRET_KEY";
const secretValue = "SUPER_SECRET_VALUE_98765";

describe("CI & PR report exports", () => {
  it("builds deterministic bilingual Markdown reports with provenance, What-If diff, and zero Secret leakage", () => {
    const packPolicy = TEMPLATE_PACKS[2]!.files.find((f) => f.path.includes("disallow-latest-tag"))!;
    const policyText = packPolicy.yaml;
    const resourcesText = [
      stringify({
        apiVersion: "v1",
        kind: "Pod",
        metadata: { name: "bad-pod", namespace: "shop" },
        spec: { containers: [{ name: "web", image: "nginx:latest" }] },
      }),
      stringify({
        apiVersion: "v1",
        kind: "Secret",
        metadata: { name: "app-secret", namespace: "shop" },
        data: { [secretKey]: secretValue },
      }),
    ].join("\n---\n");

    const secretPolicy = stringify({
      apiVersion: "kyverno.io/v1",
      kind: "ClusterPolicy",
      metadata: { name: "require-secret-owner" },
      spec: {
        validationFailureAction: "Enforce",
        rules: [
          {
            name: "check-owner",
            match: { any: [{ resources: { kinds: ["Secret"] } }] },
            validate: { pattern: { metadata: { labels: { owner: "?*" } } } },
          },
        ],
      },
    });

    const baselineOut = runEngine({ policy: policyText, resources: resourcesText, context: "" });
    const currentOut = runEngine({
      policy: `${policyText}\n---\n${secretPolicy}`,
      resources: resourcesText,
      context: "",
    });
    if (!baselineOut.ok || !currentOut.ok) throw new Error("Expected valid fixture runs");

    const diff = computeWhatIfDiff(baselineOut.evaluation, currentOut.evaluation);
    const revs = extractPolicyDocsByKey(`${policyText}\n---\n${secretPolicy}`);

    const mdEn = buildMarkdownReport({
      evaluation: currentOut.evaluation,
      lang: "en",
      whatIfDiff: diff,
      policyRevisions: revs,
    });

    expect(mdEn).toContain("# Kyverno Policy Simulation Report");
    expect(mdEn).toContain("## What-If Baseline Diff");
    expect(mdEn).toContain("## Policies & Provenance");
    expect(mdEn).toContain("Ref: CLI (`pack/best-practices/disallow-latest-tag`)");
    expect(mdEn).toContain("Local simulation");
    expect(mdEn).toContain("`Secret/shop/app-secret`");
    expect(mdEn).not.toContain(secretKey);
    expect(mdEn).not.toContain(secretValue);

    const mdVi = buildMarkdownReport({
      evaluation: currentOut.evaluation,
      lang: "vi",
      whatIfDiff: diff,
      policyRevisions: revs,
    });
    expect(mdVi).toContain("# Báo cáo kiểm tra chính sách Kyverno");
    expect(mdVi).toContain("Đối chiếu: CLI");
  });

  it("generates parseable cli.kyverno.io/v1alpha1 kyverno-test.yaml with excluded/unsimulated notes", () => {
    const policyYaml = TEMPLATE_PACKS[2]!.files.find((f) => f.path.includes("require-probes"))!.yaml;
    const unsupportedPolicy = stringify({
      apiVersion: "kyverno.io/v1",
      kind: "ClusterPolicy",
      metadata: { name: "unsupported-foreach" },
      spec: {
        validationFailureAction: "Audit",
        rules: [
          {
            name: "foreach-rule",
            match: { any: [{ resources: { kinds: ["Pod"] } }] },
            validate: { foreach: [{ list: "request.object.spec.containers", pattern: { name: "?*" } }] },
          },
        ],
      },
    });
    const resYaml = stringify({
      apiVersion: "v1",
      kind: "Pod",
      metadata: { name: "app", namespace: "shop" },
      spec: { containers: [{ name: "web", image: "nginx:1.27" }] },
    });

    const out = runEngine({
      policy: `${policyYaml}\n---\n${unsupportedPolicy}`,
      resources: resYaml,
      context: "",
    });
    if (!out.ok) throw new Error("Expected engine result");

    const entries: WorkspaceEntry[] = [
      { path: "policies/best-practices/require-probes.yaml", role: "policy", content: policyYaml, enabled: true },
      { path: "policies/disabled.yaml", role: "policy", content: "", enabled: false },
      { path: "resources/pod.yaml", role: "resources", content: resYaml, enabled: true },
    ];

    const yamlText = buildKyvernoTestManifest({
      evaluation: out.evaluation,
      entries,
      disabledPolicies: new Set(["ClusterPolicy/disabled-policy"]),
    });

    expect(yamlText).toContain("# Disabled policies excluded: ClusterPolicy/disabled-policy");
    expect(yamlText).toContain("unsimulated or non-validate rule result(s) omitted");

    const parsedDocs = parseAllDocuments(yamlText);
    expect(parsedDocs).toHaveLength(1);
    expect(parsedDocs[0]?.errors).toEqual([]);
    const doc = parsedDocs[0]!.toJSON() as {
      apiVersion: string;
      kind: string;
      policies: string[];
      resources: string[];
      results: Array<{ policy: string; result: string; namespace?: string }>;
    };
    expect(doc.apiVersion).toBe("cli.kyverno.io/v1alpha1");
    expect(doc.kind).toBe("Test");
    expect(doc.policies).toEqual(["policies/best-practices/require-probes.yaml"]);
    expect(doc.resources).toEqual(["resources/pod.yaml"]);
    expect(doc.results).toEqual([
      expect.objectContaining({
        policy: "require-pod-probes",
        namespace: "shop",
        result: "fail",
      }),
    ]);
  });
});
