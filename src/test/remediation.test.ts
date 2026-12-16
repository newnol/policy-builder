import { describe, expect, it } from "vitest";
import { suggestRemediation } from "@/lib/kyverno/remediation";
import type { ResourceResult, RuleResult } from "@/lib/kyverno/types";

const baseResource = (overrides: Partial<ResourceResult> = {}): ResourceResult => ({
  id: "Pod/shop/web",
  kind: "Pod",
  name: "web",
  namespace: "shop",
  outcome: "blocked",
  knownOutcome: "blocked",
  unevaluated: 0,
  mutated: false,
  generated: [],
  results: [],
  images: ["nginx:latest"],
  viaTemplate: false,
  nodeMissing: false,
  ...overrides,
});

const baseRule = (overrides: Partial<RuleResult> = {}): RuleResult => ({
  policy: "disallow-latest-tag",
  rule: "require-image-tag",
  type: "validate",
  action: "Enforce",
  status: "fail",
  message: { vi: "Không dùng :latest", en: "Avoid :latest tag" },
  changes: [],
  ...overrides,
});

describe("Remediation suggestion heuristics", () => {
  it("returns null for passing, skipped, mutated, and unsimulated error rules", () => {
    const pod = baseResource();
    expect(suggestRemediation(pod, baseRule({ status: "pass" }))).toBeNull();
    expect(suggestRemediation(pod, baseRule({ status: "skipped" }))).toBeNull();
    expect(suggestRemediation(pod, baseRule({ status: "mutated", type: "mutate" }))).toBeNull();
    expect(suggestRemediation(pod, baseRule({ status: "error" }))).toBeNull();
  });

  it("formats Pod, Deployment template, and CronJob jobTemplate remediation paths accurately", () => {
    const pssRule = baseRule({
      policy: "pss-restricted",
      rule: "restricted",
      evidence: {
        kind: "podSecurity",
        findings: [{ control: "Capabilities", field: "spec.containers[0].securityContext.capabilities.drop" }],
      },
    });

    const podHint = suggestRemediation(baseResource(), pssRule);
    expect(podHint?.id).toBe("pss-capabilities");
    expect(podHint?.yamlSnippet).toContain("spec:\n  containers:");
    expect(podHint?.yamlSnippet).toContain("- ALL");

    const deployHint = suggestRemediation(
      baseResource({ kind: "Deployment", id: "Deployment/shop/api", viaTemplate: true }),
      pssRule,
    );
    expect(deployHint?.yamlSnippet).toContain("spec:\n  template:\n    spec:");

    const cronHint = suggestRemediation(
      baseResource({ kind: "CronJob", id: "CronJob/shop/nightly", viaTemplate: true }),
      pssRule,
    );
    expect(cronHint?.yamlSnippet).toContain("spec:\n  jobTemplate:\n    spec:\n      template:\n        spec:");
  });

  it("covers CEL image tag, missing label, limits, and verifyImages rules", () => {
    const latestHint = suggestRemediation(
      baseResource(),
      baseRule({
        evidence: {
          kind: "cel",
          validationIndex: 0,
          expression: "!object.spec.containers.exists(c, c.image.endsWith(':latest'))",
        },
      }),
    );
    expect(latestHint?.id).toBe("pinned-image-tag");

    const labelHint = suggestRemediation(
      baseResource(),
      baseRule({
        policy: "require-team",
        rule: "require-team-label",
        message: { vi: "Thiếu nhãn team", en: "team label required" },
        evidence: {
          kind: "cel",
          validationIndex: 0,
          expression: "has(object.metadata.labels) && 'team' in object.metadata.labels",
        },
      }),
    );
    expect(labelHint?.yamlSnippet).toContain('team: "<value>"');

    const verifyHint = suggestRemediation(
      baseResource({ images: ["ghcr.io/acme/web:1.0.0"] }),
      baseRule({ policy: "verify-sig", type: "verifyImages" }),
    );
    expect(verifyHint?.id).toBe("verify-images-sign");
    expect(verifyHint?.yamlSnippet).toContain("signedImages:");
  });

  it("never suggests or exposes Secret data/stringData paths or values", () => {
    const secret = baseResource({
      kind: "Secret",
      id: "Secret/shop/tls",
      name: "tls",
      images: [],
    });
    const secretPatternRule = baseRule({
      policy: "check-secret",
      evidence: {
        kind: "pattern",
        failures: [{ index: 0, path: "data.FAKE_SECRET_KEY" }],
      },
    });
    expect(suggestRemediation(secret, secretPatternRule)).toBeNull();

    const secretStringDataRule = baseRule({
      policy: "check-secret",
      evidence: {
        kind: "pattern",
        failures: [{ index: 0, path: "stringData.token" }],
      },
    });
    expect(suggestRemediation(secret, secretStringDataRule)).toBeNull();
  });
});
