import { describe, expect, it } from "vitest";
import { runEngine } from "@/lib/kyverno/engine";
import { PACK_MATRIX } from "./fixtures/pack-matrix";
import { MATRIX } from "./fixtures/kyverno-matrix";

// Runs every support-matrix fixture through the local engine and checks the
// expected outcome. Unsupported behavior must surface as an error/unknown
// verdict and an incomplete run, never as a silent pass.
describe("Kyverno support matrix fixtures", () => {
  for (const fixture of [...MATRIX, ...PACK_MATRIX]) {
    it(fixture.name, () => {
      const out = runEngine({
        policy: fixture.policy,
        resources: fixture.resources,
        context: fixture.context ?? "",
      });
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      const resource = out.evaluation.resources[0];
      expect(resource?.outcome).toBe(fixture.outcome);
      if (fixture.ruleStatus) expect(resource?.results[0]?.status).toBe(fixture.ruleStatus);
      if (fixture.message) expect(resource?.results[0]?.message.en).toContain(fixture.message);
      if (fixture.withoutKnownAction) {
        expect(resource?.results[0]?.action).toBeNull();
        expect(out.evaluation.policies[0]?.actions).toEqual([]);
      }
      expect(out.evaluation.complete).toBe(!fixture.incomplete);
      if (fixture.incomplete) {
        expect(resource?.unevaluated).toBeGreaterThan(0);
        expect(resource?.generated).toEqual([]);
        expect(resource?.mutated).toBe(false);
      }
    });
  }
});
