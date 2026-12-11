import { describe, expect, it } from "vitest";
import { parse, parseAllDocuments } from "yaml";
import { TEMPLATE_PACKS, insertTemplatePack } from "@/lib/kyverno/packs";
import type { WorkspaceEntry } from "@/lib/workspace";
import { compileWorkspace } from "@/lib/workspace";
import { checkInputSize } from "@/lib/run-coordinator";
import { runEngine } from "@/lib/kyverno/engine";
import { PACK_MATRIX } from "./fixtures/pack-matrix";

const [baseline, restricted, best] = TEMPLATE_PACKS as [
  (typeof TEMPLATE_PACKS)[number],
  (typeof TEMPLATE_PACKS)[number],
  (typeof TEMPLATE_PACKS)[number],
];
describe("offline template packs", () => {
  it("shows fixture coverage before insertion, including shared Baseline files", () => {
    for (const pack of TEMPLATE_PACKS) {
      const policies = new Set(pack.files.map((file) => file.yaml));
      const violations = PACK_MATRIX.filter(
        (row) => row.name.endsWith(": violating") && policies.has(row.policy),
      );
      const findings = violations.filter(
        (row) => row.outcome === "audited" || row.outcome === "blocked",
      ).length;
      const unknown = violations.filter((row) => row.outcome === "unknown").length;
      expect(violations.length).toBe(pack.files.length);
      expect(findings + unknown).toBe(violations.length);
      for (const lang of ["en", "vi"] as const) {
        expect(pack.desc[lang]).toContain(`${findings}/${violations.length}`);
      }
      expect(pack.desc.en).toContain(`${unknown} Not simulated`);
      expect(pack.desc.vi).toContain(`${unknown} ca chưa mô phỏng`);
    }
  });

  it("keeps the pinned upstream groups and includes two fixtures for every unique policy", () => {
    expect(TEMPLATE_PACKS.map((p) => p.files.length)).toEqual([12, 19, 15, 3, 6, 5, 4, 4, 1, 3]);
    expect(PACK_MATRIX).toHaveLength(120);
    for (const p of TEMPLATE_PACKS) {
      expect(p.source.url).toContain(p.source.commit);
      for (const file of p.files) {
        expect(file.yaml.split("\n")[0]).toContain(p.source.commit);
        expect(file.yaml.split("\n")[1]).toContain("Apache-2.0");
        expect(parse(file.yaml).kind).toBe("ValidatingPolicy");
      }
    }
  });
  it("keeps edits, path collisions and disabled or relocated files untouched", () => {
    const [a, b, c, d] = baseline.files;
    const existing: WorkspaceEntry[] = [
      { path: a!.path, role: "resources", content: "# private draft\n", enabled: false },
      { path: b!.path, role: "policy", content: "# edited in place", enabled: true },
      { path: "my/renamed.yaml", role: "policy", content: c!.yaml, enabled: false },
      {
        path: "my/upstream.yaml",
        role: "policy",
        content: d!.yaml.split("\n").slice(2).join("\n"),
        enabled: true,
      },
    ];
    const snapshot = structuredClone(existing);
    const result = insertTemplatePack(existing, baseline);
    expect(result.additions).toHaveLength(9);
    expect(result.entries.slice(0, 4)).toEqual(snapshot);
    expect(existing).toEqual(snapshot);
    expect(insertTemplatePack(result.entries, baseline).entries).toBe(result.entries);
  });
  it("shares baseline files and demo resources across overlapping packs in either order", () => {
    for (const order of [
      [baseline, restricted, best],
      [best, restricted, baseline],
    ]) {
      const files = order.reduce(
        (entries, p) => insertTemplatePack(entries, p).entries,
        [] as WorkspaceEntry[],
      );
      expect(files.filter((f) => f.role === "policy")).toHaveLength(34);
      expect(files.filter((f) => f.role === "resources")).toHaveLength(3);
      expect(new Set(files.map((f) => f.path)).size).toBe(37);
    }
  });
  it.each(TEMPLATE_PACKS)("opens $id with runnable local demos and honest coverage", (p) => {
    const { input } = compileWorkspace(insertTemplatePack([], p).entries);
    expect(checkInputSize(input)).toBeNull();
    const docs = parseAllDocuments(input.resources);
    expect(docs.length).toBeGreaterThanOrEqual(2);
    const out = runEngine(input);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.evaluation.resources).toHaveLength(docs.length);
    expect(out.evaluation.policies).toHaveLength(p.files.length);
    expect(
      out.evaluation.resources
        .find((r) => r.name.endsWith("-violating"))
        ?.results.some((r) => r.status === "error" || r.status === "fail"),
    ).toBe(true);
  });
});
