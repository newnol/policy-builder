import { describe, expect, it } from "vitest";
import { computeScore } from "@/lib/kyverno/engine";
import type { Evaluation, Outcome, ResourceResult } from "@/lib/kyverno/types";
import { computeWhatIfDiff } from "@/lib/kyverno/what-if";

const resource = (id: string, outcome: Outcome): ResourceResult => {
  const [kind = "Pod", namespace = "shop", name = id] = id.split("/");
  return {
    id,
    kind,
    name,
    namespace,
    outcome,
    knownOutcome: outcome,
    unevaluated: outcome === "unknown" ? 1 : 0,
    mutated: false,
    generated: [],
    results: [],
    images: [],
    viaTemplate: false,
    nodeMissing: false,
  };
};

const makeEval = (rows: ResourceResult[]): Evaluation => ({
  operation: "CREATE",
  resources: rows,
  policies: [],
  warnings: [],
  score: computeScore(rows),
  complete: !rows.some((r) => r.outcome === "unknown"),
  skippedResourceInputs: 0,
  unevaluatedRules: rows.reduce((n, r) => n + r.unevaluated, 0),
});

describe("What-If baseline diff computation", () => {
  it("classifies newly-blocked, newly-flagged, newly-compliant, severity changes, added/removed, and unchanged accurately", () => {
    const baseline = makeEval([
      resource("Pod/shop/a-pass-to-block", "passed"),
      resource("Pod/shop/b-pass-to-warn", "passed"),
      resource("Pod/shop/c-block-to-pass", "blocked"),
      resource("Pod/shop/d-warn-to-audit", "warned"),
      resource("Pod/shop/e-block-to-warn", "blocked"),
      resource("Pod/shop/f-audit-to-unmatched", "audited"),
      resource("Pod/shop/g-stay-pass", "passed"),
      resource("Pod/shop/h-removed", "audited"),
    ]);

    const current = makeEval([
      resource("Pod/shop/a-pass-to-block", "blocked"),
      resource("Pod/shop/b-pass-to-warn", "warned"),
      resource("Pod/shop/c-block-to-pass", "passed"),
      resource("Pod/shop/d-warn-to-audit", "audited"),
      resource("Pod/shop/e-block-to-warn", "warned"),
      resource("Pod/shop/f-audit-to-unmatched", "unmatched"),
      resource("Pod/shop/g-stay-pass", "passed"),
      resource("Pod/shop/i-added", "blocked"),
    ]);

    const diff = computeWhatIfDiff(baseline, current);

    expect(diff.beforeScore).toBe(38);
    expect(diff.afterScore).toBe(29);
    expect(diff.scoreDelta).toBe(-9);
    expect(diff.newlyBlocked).toBe(1);
    expect(diff.newlyFlagged).toBe(1);
    expect(diff.newlyCompliant).toBe(1);
    expect(diff.severityChanged).toBe(3); // d (up), e (down), f (down; NOT counted as newlyCompliant!)
    expect(diff.added).toBe(1);
    expect(diff.removed).toBe(1);
    expect(diff.changedCount).toBe(8);

    expect(diff.byId.get("Pod/shop/a-pass-to-block")?.delta).toBe("newly-blocked");
    expect(diff.byId.get("Pod/shop/b-pass-to-warn")?.delta).toBe("newly-flagged");
    expect(diff.byId.get("Pod/shop/c-block-to-pass")?.delta).toBe("newly-compliant");
    expect(diff.byId.get("Pod/shop/d-warn-to-audit")?.delta).toBe("severity-up");
    expect(diff.byId.get("Pod/shop/e-block-to-warn")?.delta).toBe("severity-down");
    expect(diff.byId.get("Pod/shop/f-audit-to-unmatched")?.delta).toBe("severity-down");
    expect(diff.byId.get("Pod/shop/g-stay-pass")?.delta).toBe("unchanged");
    expect(diff.byId.get("Pod/shop/h-removed")?.delta).toBe("removed");
    expect(diff.byId.get("Pod/shop/i-added")?.delta).toBe("added");

    expect(diff.deltas[0]?.delta).toBe("newly-blocked");
    expect(diff.deltas[diff.deltas.length - 1]?.delta).toBe("unchanged");
  });

  it("handles null scores gracefully when all resources are out of scope", () => {
    const a = makeEval([resource("Pod/shop/only", "unmatched")]);
    const b = makeEval([resource("Pod/shop/only", "passed")]);
    const diff = computeWhatIfDiff(a, b);
    expect(diff.beforeScore).toBeNull();
    expect(diff.afterScore).toBe(100);
    expect(diff.scoreDelta).toBeNull();
    expect(diff.byId.get("Pod/shop/only")?.delta).toBe("severity-up");
  });
});
