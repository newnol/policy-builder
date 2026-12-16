import { parseAllDocuments } from "yaml";
import { kindOf, nameOf } from "./engine-shared";
import { TEMPLATE_PACKS } from "./packs";
import { isObj } from "./pattern";
import {
  canonicalizePolicyDoc,
  type AdmissionOp,
  type KindEvidenceEntry,
  type ParityChannel,
  policyRevisionDigest,
} from "./policy-canonical";
import type { L, PolicyInfo } from "./types";

export {
  canonicalizeObject,
  canonicalizePolicyDoc,
  canonicalizePolicyYaml,
  compareStrings,
  policyRevisionDigest,
  sha256Hex,
  type AdmissionOp,
  type KindAdmissionReport,
  type KindEvidenceEntry,
  type ParityChannel,
} from "./policy-canonical";

export interface ParityChannelEvidence {
  channel: ParityChannel;
  operations: readonly AdmissionOp[];
  kyvernoVersion: string;
  kubernetesVersion?: string;
  status: "matched" | "partial-gap";
  summary: L;
  caveat?: L;
}

export interface ParityLedgerEntry {
  fixtureId: string;
  policyKey: string;
  title: string;
  revisions: readonly string[];
  cliPrefixes?: readonly string[];
  sourceCommit?: string;
  channels: readonly ParityChannelEvidence[];
  browserSupportNote?: L;
}

export type ProvenanceStatus =
  | "kind-verified"
  | "cli-verified"
  | "partial-gap"
  | "edited-reference"
  | "local-only";

export interface PolicyProvenance {
  policyKey: string;
  status: ProvenanceStatus;
  fixtureId?: string;
  revision?: string;
  exactRevisionMatch: boolean;
  operationMatched: boolean;
  channels: readonly ParityChannelEvidence[];
  kindEvidence: readonly KindEvidenceEntry[];
  mismatchReason?: "edited-yaml" | "operation-mismatch" | "partial-simulator-gap";
  caveat?: L;
}

export interface CliParityReportRow {
  name: string;
  simulator: string;
  cli: string;
}

export interface JoinedParityEntry {
  entry: ParityLedgerEntry;
  cliRows: readonly CliParityReportRow[];
  kindRows: readonly KindEvidenceEntry[];
  kindRevisionsMatched: boolean;
}

const PINNED_CLI_VERSION = "v1.20.0";
const PINNED_KIND_K8S = "v1.34.3";
const PACK_COMMIT = TEMPLATE_PACKS[0]?.source.commit ?? "39ad3cebdfcd9da4cd8129f36ae9b0f4016d5d27";

const l = (vi: string, en: string): L => ({ vi, en });

const DENY_SECRET_SA_TOKEN_NOTE = l(
  "Simulator trả unknown (chưa mô phỏng hết biểu thức CEL này) trên ca vi phạm; Kyverno CLI v1.20.0 trả fail. Không bao giờ báo pass giả.",
  "The browser simulator returns unknown (incomplete CEL support) on the violating case where Kyverno CLI v1.20.0 fails. Never reports a silent pass.",
);

const LINKERD_AUDIT_OVERRIDE_CAVEAT = l(
  "Kind v1.34.3 + Kyverno v1.20.0 mới thử CEL bằng Deny override để quan sát dry-run; chưa xác minh PolicyReport cho Audit.",
  "Kind v1.34.3 + Kyverno v1.20.0 dry-run tested CEL rules under a Deny override; Audit PolicyReport generation is not verified.",
);

function parseSinglePolicyDoc(yamlText: string): { policyKey: string; revision: string } | null {
  const docs = parseAllDocuments(yamlText);
  const objs: Record<string, unknown>[] = [];
  for (const doc of docs) {
    if (doc.errors.length > 0 || doc.contents === null) continue;
    const js: unknown = doc.toJS();
    if (isObj(js)) objs.push(js);
  }
  const primary = objs[0];
  if (objs.length !== 1 || !primary) return null;
  const kind = kindOf(primary);
  if (!kind) return null;
  const name = nameOf(primary) || "policy";
  const canonical = canonicalizePolicyDoc(primary);
  return { policyKey: `${kind}/${name}`, revision: policyRevisionDigest(canonical) };
}

function buildVendoredPackLedger(): ParityLedgerEntry[] {
  const entries: ParityLedgerEntry[] = [];
  const seenKeys = new Set<string>();

  for (const pack of TEMPLATE_PACKS) {
    for (const file of pack.files) {
      const parsed = parseSinglePolicyDoc(file.yaml);
      if (!parsed || seenKeys.has(parsed.policyKey)) continue;
      seenKeys.add(parsed.policyKey);

      const cleanPath = file.path.replace(/^policies\//, "").replace(/\.yaml$/, "");
      const [group = pack.id, slug = cleanPath] = cleanPath.split("/");
      const fixtureId = `pack/${group}/${slug}`;
      const isPartial = slug === "deny-secret-service-account-token-type";

      const extraNote =
        slug === "require-labels"
          ? l(
              "Đã đối chiếu thêm demo CEL PolicyException (có và không có exception) trên Kyverno CLI v1.20.0.",
              "Also cross-checked with the pinned CEL PolicyException demo (with and without exception) on Kyverno CLI v1.20.0.",
            )
          : isPartial
            ? DENY_SECRET_SA_TOKEN_NOTE
            : undefined;

      entries.push({
        fixtureId,
        policyKey: parsed.policyKey,
        title: slug,
        revisions: [parsed.revision],
        cliPrefixes: [`${fixtureId}: `],
        sourceCommit: PACK_COMMIT,
        channels: [
          {
            channel: "cli",
            operations: ["CREATE"],
            kyvernoVersion: PINNED_CLI_VERSION,
            status: isPartial ? "partial-gap" : "matched",
            summary: isPartial
              ? l(
                  "Kyverno CLI v1.20.0 (CREATE): ca hợp lệ khớp pass; ca vi phạm CLI báo fail còn simulator giữ unknown.",
                  "Kyverno CLI v1.20.0 (CREATE): compliant fixture matches pass; violating case fails on CLI while simulator keeps unknown.",
                )
              : l(
                  "Khớp 2 ca đối chiếu (compliant + violating) trên Kyverno CLI v1.20.0 cho CREATE.",
                  "Matched 2 fixture cases (compliant + violating) against Kyverno CLI v1.20.0 for CREATE.",
                ),
            ...(extraNote ? { caveat: extraNote } : {}),
          },
        ],
        ...(extraNote ? { browserSupportNote: extraNote } : {}),
      });
    }
  }

  return entries;
}

const REFERENCE_KIND_ENTRIES: readonly ParityLedgerEntry[] = [
  {
    fixtureId: "kind/parity-label",
    policyKey: "ValidatingPolicy/parity-label",
    title: "parity-label (Deny / Warn)",
    revisions: [
      // Deny across 5 namespace scopes
      "sha256:fb296e60f7f777eae06036cbc3af2ae243eb9b2df090ba5fbe3ba1c11ddd5526",
      "sha256:729a6232f18c7ab8965f1f810adf041383014527569c6c7f09d96b2ec83c5d10",
      "sha256:08a0ce0d93d57115ab73575a154577b66f3d70466144c7e8521e9acd80df1b5b",
      "sha256:c8f8cc901988ea549572c25a52a13aa7246b60cb39e6093f03d9b9379b21673a",
      "sha256:c8d7a96367f1ffa087548635e04986dd110e15a424a8a81f513e6b71551c1c1e",
      // Warn across 5 namespace scopes
      "sha256:66357b53e63897bc57c801e857cc4513902b17cb0fdfad60596b97afd6309968",
      "sha256:f1fa82b862501241109ea180ffddf0b6bb683ed9089149922b85996b70ea448a",
      "sha256:6f2a9f4137e51c767c494de510540eb677d51ebd3e3008bdc644510d2806cddc",
      "sha256:16467ab13d8b93e6fca39a77dd070ef47a81ce68400ac6d480a90f03064cd21d",
      "sha256:2aa8821f28ef04db0b4594ae1558bafd0dd1ccf89585d7223d1eb2a2d546f77a",
    ],
    cliPrefixes: ["Deny/", "Warn/"],
    channels: [
      {
        channel: "cli",
        operations: ["CREATE"],
        kyvernoVersion: PINNED_CLI_VERSION,
        status: "matched",
        summary: l(
          "120 ca đối chiếu (Deny + Warn × 5 selector phạm vi namespace) trên Kyverno CLI v1.20.0.",
          "120 comparison cases (Deny + Warn across 5 namespace selectors) on Kyverno CLI v1.20.0.",
        ),
      },
      {
        channel: "kind-dry-run",
        operations: ["CREATE"],
        kyvernoVersion: PINNED_CLI_VERSION,
        kubernetesVersion: PINNED_KIND_K8S,
        status: "matched",
        summary: l(
          "120 lệnh server-side dry-run trên Kind Kubernetes v1.34.3 + Kyverno v1.20.0 khớp Deny/Warn.",
          "120 Kubernetes v1.34.3 + Kyverno v1.20.0 server-side dry-runs matched Deny/Warn.",
        ),
      },
    ],
  },
  {
    fixtureId: "kind/parity-label-audit",
    policyKey: "ValidatingPolicy/parity-label",
    title: "parity-label (Audit)",
    revisions: [
      "sha256:3d8f50e88359fbb50f57abc90d274ee2aff851d74f61e3afbdec895e841520d8",
      "sha256:6479692bd9f8691f4c1eab47cca6b603a66951ac7d5bb74a9dfc45ffbcf92b55",
      "sha256:0271f7935a0210ef071094035173a5da3186ba097e268c09339591b8f67f475b",
      "sha256:86ebc0d0c53b37f26fe3ebf3a39748d5c891832b86de2d1c7181e95f91f00928",
      "sha256:cd5ad2a447458e30d68fe9f09eace63c8e45b281ad5a5db5acd821004c736ebf",
    ],
    cliPrefixes: ["Audit/"],
    channels: [
      {
        channel: "cli",
        operations: ["CREATE"],
        kyvernoVersion: PINNED_CLI_VERSION,
        status: "matched",
        summary: l(
          "60 ca đối chiếu chế độ Audit trên Kyverno CLI v1.20.0 (dry-run cluster không chứng minh lưu PolicyReport).",
          "60 Audit comparison cases on Kyverno CLI v1.20.0 (cluster dry-run does not prove PolicyReport storage).",
        ),
      },
    ],
  },
  {
    fixtureId: "kind/audit-configmap-team",
    policyKey: "ValidatingPolicy/audit-configmap-team",
    title: "audit-configmap-team",
    revisions: ["sha256:b14c0103b325162dd393bc019f00171a7100d82474f4d535e88ae790d18eed06"],
    channels: [
      {
        channel: "kind-live-audit",
        operations: ["CREATE"],
        kyvernoVersion: PINNED_CLI_VERSION,
        kubernetesVersion: PINNED_KIND_K8S,
        status: "matched",
        summary: l(
          "CREATE thật trên Kind v1.34.3 + Kyverno v1.20.0: 3 ConfigMap được nhận và PolicyReport khớp UID (pass/fail/ngoài phạm vi).",
          "Real CREATE on Kind v1.34.3 + Kyverno v1.20.0: 3 ConfigMaps admitted and PolicyReport matched UIDs (pass/fail/out-of-scope).",
        ),
        caveat: l(
          "Đây là đối chiếu một fixture Audit với Kyverno 1.20.0, không bảo đảm mọi policy Audit đều khớp.",
          "Covers this single Audit reference fixture with Kyverno 1.20.0; does not prove every Audit policy.",
        ),
      },
    ],
  },
  {
    fixtureId: "kind/update-oracle",
    policyKey: "ValidatingPolicy/policy-builder-update-oracle",
    title: "policy-builder-update-oracle",
    revisions: ["sha256:5d6c533698cad40dc1c037403bc93bff764b37a3fce385f84214e4b1ac69ffc5"],
    channels: [
      {
        channel: "kind-dry-run",
        operations: ["UPDATE", "CREATE"],
        kyvernoVersion: PINNED_CLI_VERSION,
        kubernetesVersion: PINNED_KIND_K8S,
        status: "matched",
        summary: l(
          "Kiểm thử oldObject trên Kind v1.34.3 + Kyverno v1.20.0: chặn đổi trường trong UPDATE, cho qua UPDATE giữ nguyên và CREATE.",
          "Kind v1.34.3 + Kyverno v1.20.0 oldObject oracle: denies changed-field UPDATE, allows unchanged UPDATE and CREATE.",
        ),
      },
    ],
  },
  {
    fixtureId: "resource-lists/check-linkerd-authorizationpolicy",
    policyKey: "ValidatingPolicy/check-linkerd-authorizationpolicy",
    title: "check-linkerd-authorizationpolicy (Deny dry-run)",
    revisions: ["sha256:67a70ae1d44ae1c2270c6ef411542cadebd521a2c20662b99419e195e6cab7dd"],
    sourceCommit: PACK_COMMIT,
    channels: [
      {
        channel: "kind-dry-run",
        operations: ["CREATE"],
        kyvernoVersion: PINNED_CLI_VERSION,
        kubernetesVersion: PINNED_KIND_K8S,
        status: "matched",
        summary: l(
          "4 dry-run CREATE trên Kind v1.34.3 + Kyverno v1.20.0 với resource.List (rỗng, khác namespace, Server/HTTPRoute cùng namespace).",
          "4 CREATE dry-runs on Kind v1.34.3 + Kyverno v1.20.0 with resource.List (empty, cross-namespace, matching Server/HTTPRoute).",
        ),
      },
    ],
  },
  {
    fixtureId: "resource-lists/check-linkerd-authorizationpolicy-audit",
    policyKey: "ValidatingPolicy/check-linkerd-authorizationpolicy",
    title: "check-linkerd-authorizationpolicy (upstream Audit)",
    revisions: ["sha256:42b28a6f9a6d36ee659a9b57d30bc7329dcaf88cce1d55970ac252f19718a964"],
    sourceCommit: PACK_COMMIT,
    channels: [
      {
        channel: "kind-dry-run",
        operations: ["CREATE"],
        kyvernoVersion: PINNED_CLI_VERSION,
        kubernetesVersion: PINNED_KIND_K8S,
        status: "partial-gap",
        summary: l(
          "Biểu thức CEL và resource.List được kiểm trên Kind (đổi Audit -> Deny để thấy lỗi khi dry-run).",
          "CEL and resource.List checks ran in Kind dry-run under a temporary Audit -> Deny override.",
        ),
        caveat: LINKERD_AUDIT_OVERRIDE_CAVEAT,
      },
    ],
    browserSupportNote: LINKERD_AUDIT_OVERRIDE_CAVEAT,
  },
  {
    fixtureId: "resource-lists/require-linkerd-server",
    policyKey: "ValidatingPolicy/require-linkerd-server",
    title: "require-linkerd-server (Deny dry-run)",
    revisions: ["sha256:d6369b41bcf7c0de9a8be6482f0e3754d6723b0c2c9f23d85de9a4daff4ed3fa"],
    sourceCommit: PACK_COMMIT,
    channels: [
      {
        channel: "kind-dry-run",
        operations: ["CREATE"],
        kyvernoVersion: PINNED_CLI_VERSION,
        kubernetesVersion: PINNED_KIND_K8S,
        status: "matched",
        summary: l(
          "7 dry-run CREATE trên Kind v1.34.3 + Kyverno v1.20.0 kiểm chọn label Service/Deployment theo Server trong cùng namespace.",
          "7 CREATE dry-runs on Kind v1.34.3 + Kyverno v1.20.0 verifying same-namespace Server label selection for Service/Deployment.",
        ),
      },
    ],
  },
  {
    fixtureId: "resource-lists/require-linkerd-server-audit",
    policyKey: "ValidatingPolicy/require-linkerd-server",
    title: "require-linkerd-server (upstream Audit)",
    revisions: ["sha256:b1a542c87932639fae295ac3328508003a6a2a06500730cd84f548eb3caa2dda"],
    sourceCommit: PACK_COMMIT,
    channels: [
      {
        channel: "kind-dry-run",
        operations: ["CREATE"],
        kyvernoVersion: PINNED_CLI_VERSION,
        kubernetesVersion: PINNED_KIND_K8S,
        status: "partial-gap",
        summary: l(
          "Biểu thức CEL kiểm Server được thử trên Kind dry-run với Audit -> Deny override; bản gốc dùng Audit.",
          "Server selector CEL rules ran in Kind dry-run with an Audit -> Deny override; upstream file uses Audit.",
        ),
        caveat: LINKERD_AUDIT_OVERRIDE_CAVEAT,
      },
    ],
    browserSupportNote: LINKERD_AUDIT_OVERRIDE_CAVEAT,
  },
];

export const PARITY_LEDGER: readonly ParityLedgerEntry[] = [
  ...buildVendoredPackLedger(),
  ...REFERENCE_KIND_ENTRIES,
];

/**
 * Extracts `policyKey -> revisionDigest` across the active workspace policy YAML.
 * When multiple documents share the same `kind/name`, stores `""` so provenance
 * never verifies an ambiguous identity.
 */
export function extractPolicyDocsByKey(policyYaml: string): Map<string, string> {
  const byKey = new Map<string, string>();
  const duplicates = new Set<string>();

  for (const doc of parseAllDocuments(policyYaml)) {
    if (doc.errors.length > 0 || doc.contents === null) continue;
    const js: unknown = doc.toJS();
    if (!isObj(js)) continue;
    const kind = kindOf(js);
    if (!kind) continue;
    const key = `${kind}/${nameOf(js) || "policy"}`;
    if (duplicates.has(key) || byKey.has(key)) {
      duplicates.add(key);
      byKey.set(key, "");
      continue;
    }
    byKey.set(key, policyRevisionDigest(canonicalizePolicyDoc(js)));
  }

  return byKey;
}

function findLedgerMatch(
  policyKey: string,
  revision: string | undefined,
  ledger: readonly ParityLedgerEntry[],
): { entry: ParityLedgerEntry; exactRevisionMatch: boolean } | null {
  if (revision) {
    const exact = ledger.find((entry) => entry.revisions.includes(revision));
    if (exact) return { entry: exact, exactRevisionMatch: true };
  }
  const byKey = ledger.find((entry) => entry.policyKey === policyKey);
  return byKey ? { entry: byKey, exactRevisionMatch: false } : null;
}

function supportedOperationsOf(entry: ParityLedgerEntry): AdmissionOp[] {
  const ops = new Set<AdmissionOp>();
  for (const ch of entry.channels) {
    for (const op of ch.operations) ops.add(op);
  }
  return [...ops];
}

export function matchPolicyProvenance(input: {
  policy: PolicyInfo;
  revision?: string | undefined;
  operation: AdmissionOp;
  ledger?: readonly ParityLedgerEntry[] | undefined;
  kindReport?: readonly KindEvidenceEntry[] | undefined;
}): PolicyProvenance {
  const policyKey = `${input.policy.kind}/${input.policy.name}`;
  const ledger = input.ledger ?? PARITY_LEDGER;
  const matched = findLedgerMatch(policyKey, input.revision, ledger);

  const kindEvidence = (input.kindReport ?? []).filter(
    (row) =>
      row.policyKey === policyKey ||
      (matched !== null && (row.fixtureId === matched.entry.fixtureId || matched.entry.revisions.includes(row.revision))),
  );

  if (!matched) {
    return {
      policyKey,
      status: "local-only",
      exactRevisionMatch: false,
      operationMatched: false,
      channels: [],
      kindEvidence,
      ...(input.revision ? { revision: input.revision } : {}),
    };
  }

  const { entry, exactRevisionMatch } = matched;

  if (!exactRevisionMatch) {
    return {
      policyKey,
      status: "edited-reference",
      fixtureId: entry.fixtureId,
      exactRevisionMatch: false,
      operationMatched: false,
      channels: entry.channels,
      kindEvidence,
      mismatchReason: "edited-yaml",
      caveat: l(
        "YAML đã khác bản fixture gốc; huy hiệu chỉ là đối chiếu tham khảo, không xác minh bản chỉnh sửa.",
        "YAML differs from the reference fixture; badge links the example for reference only, not verification of this edit.",
      ),
      ...(input.revision ? { revision: input.revision } : {}),
    };
  }

  const opChannels = entry.channels.filter((ch) => ch.operations.includes(input.operation));
  if (opChannels.length === 0) {
    const opsLabel = supportedOperationsOf(entry).join("/") || "CREATE";
    return {
      policyKey,
      status: "edited-reference",
      fixtureId: entry.fixtureId,
      exactRevisionMatch: true,
      operationMatched: false,
      channels: entry.channels,
      kindEvidence,
      mismatchReason: "operation-mismatch",
      caveat: l(
        `Đối chiếu hiện có cho ${opsLabel}, chưa xác minh cho ${input.operation}.`,
        `Reference evidence covers ${opsLabel} only; not verified for ${input.operation}.`,
      ),
      ...(input.revision ? { revision: input.revision } : {}),
    };
  }

  const hasPartialGap = opChannels.some((ch) => ch.status === "partial-gap");
  const hasVerifiedKind = opChannels.some(
    (ch) => (ch.channel === "kind-dry-run" || ch.channel === "kind-live-audit") && ch.status === "matched",
  );
  const firstCaveat = opChannels.find((ch) => ch.caveat)?.caveat ?? entry.browserSupportNote;

  if (hasPartialGap && !hasVerifiedKind) {
    return {
      policyKey,
      status: "partial-gap",
      fixtureId: entry.fixtureId,
      exactRevisionMatch: true,
      operationMatched: true,
      channels: opChannels,
      kindEvidence,
      mismatchReason: "partial-simulator-gap",
      ...(firstCaveat ? { caveat: firstCaveat } : {}),
      ...(input.revision ? { revision: input.revision } : {}),
    };
  }

  return {
    policyKey,
    status: hasVerifiedKind ? "kind-verified" : "cli-verified",
    fixtureId: entry.fixtureId,
    exactRevisionMatch: true,
    operationMatched: true,
    channels: opChannels,
    kindEvidence,
    ...(firstCaveat ? { caveat: firstCaveat } : {}),
    ...(input.revision ? { revision: input.revision } : {}),
  };
}

export function joinParityEvidence(input: {
  ledger?: readonly ParityLedgerEntry[] | undefined;
  cliReport?: readonly CliParityReportRow[] | undefined;
  kindReport?: readonly KindEvidenceEntry[] | undefined;
}): JoinedParityEntry[] {
  const ledger = input.ledger ?? PARITY_LEDGER;
  const cliReport = input.cliReport ?? [];
  const kindReport = input.kindReport ?? [];

  return ledger.map((entry) => {
    const cliRows = entry.cliPrefixes?.length
      ? cliReport.filter((row) => entry.cliPrefixes!.some((prefix) => row.name.startsWith(prefix)))
      : [];
    const kindRows = kindReport.filter(
      (row) => row.fixtureId === entry.fixtureId || entry.revisions.includes(row.revision),
    );
    const kindRevisionsMatched =
      kindRows.length > 0 && kindRows.every((row) => row.passed && entry.revisions.includes(row.revision));
    return { entry, cliRows, kindRows, kindRevisionsMatched };
  });
}
