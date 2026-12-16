import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseAllDocuments, stringify } from "yaml";
import { runEngine } from "@/lib/kyverno/engine";
import { TEMPLATE_PACKS } from "@/lib/kyverno/packs";
import {
  PARITY_LEDGER,
  canonicalizePolicyDoc,
  canonicalizePolicyYaml,
  extractPolicyDocsByKey,
  joinParityEvidence,
  matchPolicyProvenance,
  policyRevisionDigest,
  sha256Hex,
  type CliParityReportRow,
  type KindEvidenceEntry,
} from "@/lib/kyverno/parity-ledger";
import type { PolicyInfo } from "@/lib/kyverno/types";
import { AUDIT_REFERENCE_POLICY } from "./fixtures/kyverno-audit-reference";
import { PARITY_SCOPES, parityCelPolicy } from "./fixtures/kyverno-parity";
import { PACK_MATRIX } from "./fixtures/pack-matrix";
import checkLinkerdAuthzYaml from "./fixtures/resource-lists/check-linkerd-authorizationpolicy.yaml?raw";
import requireLinkerdServerYaml from "./fixtures/resource-lists/require-linkerd-server.yaml?raw";

const samplePolicyInfo = (kind: string, name: string): PolicyInfo => ({
  kind,
  name,
  rules: 1,
  actions: ["Audit"],
  types: ["validate"],
});

describe("Kyverno parity ledger & provenance", () => {
  it("computes standard FIPS 180-4 SHA-256 matching node:crypto across edge cases", () => {
    for (const input of ["", "abc", "x".repeat(55), "x".repeat(56), "x".repeat(128), "Tiếng Việt 🚀"]) {
      const expected = createHash("sha256").update(input).digest("hex");
      expect(sha256Hex(input)).toBe(expected);
    }
  });

  it("covers all 60 unique vendored pack policies with unique fixtureIds and comment-insensitive revisions", () => {
    const ledgerIds = PARITY_LEDGER.map((e) => e.fixtureId);
    expect(new Set(ledgerIds).size).toBe(ledgerIds.length);

    const uniquePackFiles = new Map<string, string>();
    for (const pack of TEMPLATE_PACKS) {
      for (const file of pack.files) {
        const doc = parseAllDocuments(file.yaml)[0]?.toJSON() as { kind: string; metadata: { name: string } };
        const key = `${doc.kind}/${doc.metadata.name}`;
        if (!uniquePackFiles.has(key)) uniquePackFiles.set(key, file.yaml);
      }
    }
    expect(uniquePackFiles.size).toBe(60);

    for (const [policyKey, yaml] of uniquePackFiles) {
      const entry = PARITY_LEDGER.find((item) => item.policyKey === policyKey && item.fixtureId.startsWith("pack/"));
      expect(entry, `Missing ledger entry for ${policyKey}`).toBeDefined();

      const stripped = yaml.split("\n").slice(2).join("\n");
      const rawDigest = policyRevisionDigest(canonicalizePolicyYaml(yaml)!);
      const strippedDigest = policyRevisionDigest(canonicalizePolicyYaml(stripped)!);
      expect(rawDigest).toBe(strippedDigest);
      expect(entry!.revisions).toContain(rawDigest);
    }
  });

  it("matches exact canonical hashes for all Kind admission and Linkerd reference fixtures", () => {
    const auditEntry = PARITY_LEDGER.find((e) => e.fixtureId === "kind/audit-configmap-team")!;
    expect(auditEntry.revisions).toContain(policyRevisionDigest(canonicalizePolicyDoc(AUDIT_REFERENCE_POLICY)));

    const parityEntry = PARITY_LEDGER.find((e) => e.fixtureId === "kind/parity-label")!;
    const parityAuditEntry = PARITY_LEDGER.find((e) => e.fixtureId === "kind/parity-label-audit")!;
    for (const scope of PARITY_SCOPES) {
      for (const action of ["Deny", "Warn"] as const) {
        const digest = policyRevisionDigest(canonicalizePolicyYaml(parityCelPolicy(action, scope.selector))!);
        expect(parityEntry.revisions).toContain(digest);
      }
      const auditDigest = policyRevisionDigest(canonicalizePolicyYaml(parityCelPolicy("Audit", scope.selector))!);
      expect(parityAuditEntry.revisions).toContain(auditDigest);
    }

    for (const [id, yaml] of [
      ["resource-lists/check-linkerd-authorizationpolicy", checkLinkerdAuthzYaml],
      ["resource-lists/require-linkerd-server", requireLinkerdServerYaml],
    ] as const) {
      const auditRef = PARITY_LEDGER.find((e) => e.fixtureId === `${id}-audit`)!;
      const denyRef = PARITY_LEDGER.find((e) => e.fixtureId === id)!;
      expect(auditRef.revisions).toContain(policyRevisionDigest(canonicalizePolicyYaml(yaml)!));

      const doc = parseAllDocuments(yaml)[0]!.toJSON() as { spec: { validationActions: string[] } };
      doc.spec.validationActions = ["Deny"];
      expect(denyRef.revisions).toContain(policyRevisionDigest(canonicalizePolicyDoc(doc)));
    }
  });

  it("evaluates verified, partial-gap, edited-yaml, operation-mismatch, duplicate, and local-only provenance honestly", () => {
    const baselineFile = TEMPLATE_PACKS[0]!.files[0]!;
    const revs = extractPolicyDocsByKey(baselineFile.yaml);
    const parsedDoc = parseAllDocuments(baselineFile.yaml)[0]!.toJSON() as { kind: string; metadata: { name: string } };
    const info = samplePolicyInfo(parsedDoc.kind, parsedDoc.metadata.name);

    const exact = matchPolicyProvenance({
      policy: info,
      revision: revs.get(`${info.kind}/${info.name}`),
      operation: "CREATE",
    });
    expect(exact.status).toBe("cli-verified");
    expect(exact.exactRevisionMatch).toBe(true);
    expect(exact.operationMatched).toBe(true);

    const wrongOp = matchPolicyProvenance({
      policy: info,
      revision: revs.get(`${info.kind}/${info.name}`),
      operation: "UPDATE",
    });
    expect(wrongOp.status).toBe("edited-reference");
    expect(wrongOp.mismatchReason).toBe("operation-mismatch");
    expect(wrongOp.operationMatched).toBe(false);

    const editedYaml = baselineFile.yaml.replace("Audit", "Deny");
    const editedRevs = extractPolicyDocsByKey(editedYaml);
    const edited = matchPolicyProvenance({
      policy: info,
      revision: editedRevs.get(`${info.kind}/${info.name}`),
      operation: "CREATE",
    });
    expect(edited.status).toBe("edited-reference");
    expect(edited.exactRevisionMatch).toBe(false);
    expect(edited.mismatchReason).toBe("edited-yaml");

    const saPack = TEMPLATE_PACKS.find((p) => p.id === "service-accounts")!;
    const partialFile = saPack.files.find((f) => f.path.includes("deny-secret-service-account-token-type"))!;
    const partialRevs = extractPolicyDocsByKey(partialFile.yaml);
    const partialProv = matchPolicyProvenance({
      policy: samplePolicyInfo("ValidatingPolicy", "deny-secret-service-account-token-type"),
      revision: partialRevs.get("ValidatingPolicy/deny-secret-service-account-token-type"),
      operation: "CREATE",
    });
    expect(partialProv.status).toBe("partial-gap");
    expect(partialProv.mismatchReason).toBe("partial-simulator-gap");

    const liveAuditProv = matchPolicyProvenance({
      policy: samplePolicyInfo("ValidatingPolicy", "audit-configmap-team"),
      revision: policyRevisionDigest(canonicalizePolicyDoc(AUDIT_REFERENCE_POLICY)),
      operation: "CREATE",
    });
    expect(liveAuditProv.status).toBe("kind-verified");

    const custom = matchPolicyProvenance({
      policy: samplePolicyInfo("ClusterPolicy", "custom-local-rule"),
      revision: "sha256:0000",
      operation: "CREATE",
    });
    expect(custom.status).toBe("local-only");

    const duplicateRevs = extractPolicyDocsByKey(`${baselineFile.yaml}\n---\n${baselineFile.yaml}`);
    expect(duplicateRevs.get(`${info.kind}/${info.name}`)).toBe("");
    const dupProv = matchPolicyProvenance({
      policy: info,
      revision: duplicateRevs.get(`${info.kind}/${info.name}`),
      operation: "CREATE",
    });
    expect(dupProv.status).toBe("edited-reference");
    expect(dupProv.exactRevisionMatch).toBe(false);
  });

  it("joins PACK_MATRIX CLI rows and structured Kind evidence by fixtureId and revision", () => {
    const cliReport: CliParityReportRow[] = PACK_MATRIX.map((row) => ({
      name: row.name,
      simulator: row.outcome,
      cli: row.name.endsWith(": violating") ? "fail" : "pass",
    }));

    const kindReport: KindEvidenceEntry[] = [
      {
        fixtureId: "kind/audit-configmap-team",
        policyKey: "ValidatingPolicy/audit-configmap-team",
        revision: policyRevisionDigest(canonicalizePolicyDoc(AUDIT_REFERENCE_POLICY)),
        channel: "kind-live-audit",
        operation: "CREATE",
        actions: ["Audit"],
        kubernetesVersion: "v1.34.3",
        kyvernoVersion: "v1.20.0",
        assertions: 3,
        passed: true,
      },
      {
        fixtureId: "resource-lists/require-linkerd-server",
        policyKey: "ValidatingPolicy/require-linkerd-server",
        revision: "sha256:drifted-digest",
        channel: "kind-dry-run",
        operation: "CREATE",
        actions: ["Deny"],
        kubernetesVersion: "v1.34.3",
        kyvernoVersion: "v1.20.0",
        assertions: 7,
        passed: true,
      },
    ];

    const joined = joinParityEvidence({ cliReport, kindReport });
    const packJoined = joined.filter((j) => j.entry.fixtureId.startsWith("pack/"));
    expect(packJoined).toHaveLength(60);
    for (const item of packJoined) {
      expect(item.cliRows).toHaveLength(2);
    }

    const auditJoined = joined.find((j) => j.entry.fixtureId === "kind/audit-configmap-team")!;
    expect(auditJoined.kindRows).toHaveLength(1);
    expect(auditJoined.kindRevisionsMatched).toBe(true);

    const driftedLinkerd = joined.find((j) => j.entry.fixtureId === "resource-lists/require-linkerd-server")!;
    expect(driftedLinkerd.kindRows).toHaveLength(1);
    expect(driftedLinkerd.kindRevisionsMatched).toBe(false);

    // Ensure update-oracle runs cleanly in local engine too
    const updateRes = runEngine({
      policy: stringify(AUDIT_REFERENCE_POLICY),
      resources: stringify({ apiVersion: "v1", kind: "ConfigMap", metadata: { name: "x", namespace: "policy-builder-audit" } }),
      context: "",
    });
    expect(updateRes.ok).toBe(true);
  });
});
