import { createHash } from "node:crypto";
import { parse, parseAllDocuments } from "yaml";
import { describe, expect, it } from "vitest";
import { runPinnedRequireLabelsDemo } from "@/lib/kyverno/demos/pinned-require-labels";
import { runEngine } from "@/lib/kyverno/engine";
import policy from "@/lib/kyverno/packs/vendor/best-practices/require-labels.yaml?raw";
import exception from "@/lib/kyverno/demos/require-labels/exceptions.yaml?raw";
import resources from "@/lib/kyverno/demos/require-labels/resource.yaml?raw";
import upstreamTests from "./fixtures/pinned-require-labels-kyverno-test.yaml?raw";

describe("pinned upstream require-labels demo", () => {
  it("pins the upstream policy, exception and oracle, plus the hardened Pod fixture", () => {
    for (const [bytes, expected] of [
      [policy, "050282207d417b4bdff37686eed8b945ab3c7a8369338367824b4af3236dec68"],
      [exception, "b33b9530593a23ea55533ef00babc4e2bbe9d17be79a8b3b5404935eba4c3b13"],
      [resources, "32aa1134070a7decb7876510dda48dd268c77d7b0ca0d2fa1161ae8a436ff764"],
      [upstreamTests, "06ab76e53a7d780b8b0670a82bdddf9620b9ccec4b3b0a555c8a6ba6c6470836"],
    ] as const) {
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(expected);
    }
  });

  it("bounds each sample container and never automounts a service-account token", () => {
    const pods = parseAllDocuments(resources).map((doc) => doc.toJSON());
    expect(pods).toHaveLength(6);
    for (const pod of pods) {
      expect(pod.spec.automountServiceAccountToken).toBe(false);
      expect(pod.spec.containers).toHaveLength(1);
      expect(pod.spec.containers[0].resources).toEqual({
        requests: { cpu: "25m", memory: "32Mi", "ephemeral-storage": "32Mi" },
        limits: { cpu: "100m", memory: "64Mi", "ephemeral-storage": "128Mi" },
      });
    }
  });

  it("matches all six exact Kyverno v1.19.1 CLI test verdicts, not just their success counts", () => {
    const { results } = parse(upstreamTests) as {
      results: { resources: string[]; result: "pass" | "fail" }[];
    };
    const rows = runPinnedRequireLabelsDemo("upstream-example");
    expect(rows).toHaveLength(6);
    for (const { resources: names, result } of results)
      for (const name of names)
        expect(rows.find((row) => row.name === name)?.outcome).toBe(
          result === "pass" ? "passed" : "audited",
        );
    expect(
      rows.filter((row) => row.matchingExceptionChangedOutcome).map((row) => row.name),
    ).toEqual(["exception-labels"]);
  });

  it("reproduces the CLI differential: only exception-labels changes if the fixture is supplied", () => {
    const none = runPinnedRequireLabelsDemo("none");
    expect(none.map((row) => row.outcome)).toEqual([
      "audited",
      "audited",
      "audited",
      "passed",
      "audited",
      "passed",
    ]);
    const withException = runPinnedRequireLabelsDemo("upstream-example");
    expect(withException.slice(1)).toEqual(none.slice(1));
    expect(none[0]?.message?.en).toContain("Found app.kubernetes.io/name: none");
    expect(withException[0]?.outcome).toBe("passed");
    expect(none.find((row) => row.name === "badpod03")?.namespace).toBe("default");
  });

  it("does not infer an empty exception set if no snapshot is supplied", () => {
    expect(runPinnedRequireLabelsDemo("not-supplied").map((r) => r.outcome)).toEqual([
      "unknown",
      "unknown",
      "unknown",
      "passed",
      "unknown",
      "passed",
    ]);
  });

  it("rejects caller data instead of treating it as a scenario", () => {
    expect(() => runPinnedRequireLabelsDemo({ allowedValues: ["anything"] } as never)).toThrow(
      RangeError,
    );
  });

  it("does not give ordinary workspace runs any of the demo context", () => {
    const input = { policy, resources, context: "" };
    const before = runEngine(input);
    const returned = runPinnedRequireLabelsDemo("upstream-example");
    (returned[0] as { name: string }).name = "changed-by-caller";
    expect(runPinnedRequireLabelsDemo("upstream-example")[0]?.name).toBe("exception-labels");
    expect(runEngine(input)).toEqual(before);
    if (!before.ok) throw new Error("baseline workspace run failed");
    expect(before.evaluation.resources[0]?.outcome).toBe("unknown");
  });
});
