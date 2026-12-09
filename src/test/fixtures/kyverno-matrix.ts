// Versioned support-matrix fixtures for the browser simulator.
// These assert the simulator’s behavior, including conservative results for
// unsupported input. The static app evaluates these locally and never requires
// the Kyverno CLI at runtime.
import type { Outcome, RuleStatus } from "@/lib/kyverno/types";
import { stringify } from "yaml";

export interface MatrixCase {
  name: string;
  policy: string;
  resources: string;
  context?: string;
  /** Expected outcome of the first (only) resource in the fixture. */
  outcome: Outcome;
  /** Expected status of the first matching rule result, when asserted. */
  ruleStatus?: RuleStatus;
  /** True when the run must be marked incomplete (unsupported rule present). */
  incomplete?: boolean;
  /** Fragment of the English diagnostic, or the rendered failure message. */
  message?: string;
  /** The engine must not invent an admission action for this result. */
  withoutKnownAction?: boolean;
}

const POD = `apiVersion: v1
kind: Pod
metadata:
  name: web
  namespace: shop
spec:
  containers:
    - name: app
      image: nginx:latest
`;

const header = (action: string, body: string) => `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: matrix
spec:
  validationFailureAction: ${action}
  rules:
${body}`;

const podFilter = { resources: { kinds: ["Pod"] } };
const validatePod = { pattern: { metadata: { name: "web" } } };
const generate = { kind: "ConfigMap", name: "generated", namespace: "shop", data: {} };
const verifyImages = [{ imageReferences: ["nginx:*"] }];

function policyFor(rule: Record<string, unknown>, spec: Record<string, unknown> = {}): string {
  return stringify({
    apiVersion: "kyverno.io/v1",
    kind: "ClusterPolicy",
    metadata: { name: "matrix" },
    spec: {
      validationFailureAction: "Enforce",
      ...spec,
      rules: [{ name: "check", match: podFilter, ...rule }],
    },
  });
}

function unknown(
  name: string,
  policy: string,
  message: string,
  withoutKnownAction = false,
): MatrixCase {
  return {
    name,
    policy,
    message,
    resources: POD,
    outcome: "unknown",
    ruleStatus: "error",
    incomplete: true,
    withoutKnownAction,
  };
}

const selectorCases = [
  { field: "subjects", value: [{ kind: "User", name: "reviewer" }] },
  { field: "roles", value: ["shop:reviewer"] },
  { field: "clusterRoles", value: ["reviewer"] },
];

const nativePolicy = stringify({
  apiVersion: "admissionregistration.k8s.io/v1",
  kind: "ValidatingAdmissionPolicy",
  metadata: { name: "native-policy" },
  spec: {
    matchConstraints: {
      resourceRules: [
        { apiGroups: [""], apiVersions: ["v1"], resources: ["pods"], operations: ["CREATE"] },
      ],
    },
    validations: [{ expression: "false", message: "rejected by native policy" }],
  },
});
const nativeBinding = stringify({
  apiVersion: "admissionregistration.k8s.io/v1",
  kind: "ValidatingAdmissionPolicyBinding",
  metadata: { name: "native-policy-binding" },
  spec: { policyName: "native-policy", validationActions: ["Audit"] },
});

export const MATRIX: MatrixCase[] = [
  {
    name: "enforce-pattern-blocks",
    policy: header(
      "Enforce",
      `    - name: require-tag
      match:
        any:
          - resources:
              kinds: [Pod]
      validate:
        message: missing label
        pattern:
          metadata:
            labels:
              team: "?*"
`,
    ),
    resources: POD,
    outcome: "blocked",
    ruleStatus: "fail",
  },
  {
    name: "audit-reports",
    policy: header(
      "Audit",
      `    - name: require-tag
      match:
        any:
          - resources:
              kinds: [Pod]
      validate:
        message: missing label
        pattern:
          metadata:
            labels:
              team: "?*"
`,
    ),
    resources: POD,
    outcome: "audited",
    ruleStatus: "fail",
  },
  {
    name: "warn-warns",
    policy: header(
      "Warn",
      `    - name: require-tag
      match:
        any:
          - resources:
              kinds: [Pod]
      validate:
        message: missing label
        pattern:
          metadata:
            labels:
              team: "?*"
`,
    ),
    resources: POD,
    outcome: "warned",
    ruleStatus: "fail",
  },
  {
    name: "mutate-runs-before-validate",
    policy: `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: matrix
spec:
  rules:
    - name: add-team
      match:
        any:
          - resources:
              kinds: [Pod]
      mutate:
        patchStrategicMerge:
          metadata:
            labels:
              team: platform
    - name: require-tag
      match:
        any:
          - resources:
              kinds: [Pod]
      validate:
        message: missing label
        pattern:
          metadata:
            labels:
              team: "?*"
`,
    resources: POD,
    outcome: "passed",
    ruleStatus: "mutated",
  },
  {
    name: "unsupported-mutate-is-not-a-pass",
    policy: `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: matrix
spec:
  rules:
    - name: json-patch
      match:
        any:
          - resources:
              kinds: [Pod]
      mutate:
        patchesJson6902:
          - path: /metadata/labels/team
            op: add
            value: platform
`,
    resources: POD,
    outcome: "unknown",
    ruleStatus: "error",
    incomplete: true,
  },
  ...["preconditions", "context", "celPreconditions"].flatMap((guard) => {
    const value =
      guard === "preconditions"
        ? { all: [{ key: "{{request.oldObject}}", operator: "Equals", value: "false" }] }
        : guard === "context"
          ? [{ name: "team", apiCall: { urlPath: "/api/v1/nodes" } }]
          : [{ name: "check", expression: "false" }];
    return [
      unknown(`generate-unavailable-${guard}-is-not-simulated`, policyFor({ generate, [guard]: value }), guard),
      unknown(
        `verify-images-unavailable-${guard}-is-not-simulated`,
        policyFor({ verifyImages, [guard]: value }),
        guard,
      ),
    ];
  }),
  unknown(
    "validate-cel-preconditions-is-not-simulated",
    policyFor({
      validate: validatePod,
      celPreconditions: [{ name: "check", expression: "false" }],
    }),
    "celPreconditions",
  ),
  unknown(
    "mutate-cel-preconditions-is-not-simulated",
    policyFor({
      mutate: { patchStrategicMerge: { metadata: { labels: { team: "platform" } } } },
      celPreconditions: [{ name: "check", expression: "false" }],
    }),
    "celPreconditions",
  ),
  ...selectorCases.flatMap(({ field, value }) => [
    unknown(
      `match-any-${field}-is-not-simulated`,
      policyFor({ match: { any: [{ ...podFilter, [field]: value }] }, validate: validatePod }),
      `match.${field}`,
    ),
    unknown(
      `exclude-all-${field}-is-not-simulated`,
      policyFor({
        exclude: { all: [{ ...podFilter }, { [field]: value }] },
        validate: validatePod,
      }),
      `exclude.${field}`,
    ),
  ]),
  {
    name: "user-filter-does-not-hide-deterministic-resource-exclusion",
    policy: policyFor({
      match: { ...podFilter, clusterRoles: ["reviewer"] },
      exclude: { all: [podFilter, { resources: { namespaces: ["shop"] } }] },
      validate: validatePod,
    }),
    resources: POD,
    outcome: "unmatched",
  },
  {
    name: "out-of-scope-user-exclusion-does-not-override-a-valid-rule",
    policy: policyFor({
      exclude: { any: [{ clusterRoles: ["reviewer"], resources: { namespaces: ["elsewhere"] } }] },
      validate: validatePod,
    }),
    resources: POD,
    outcome: "passed",
    ruleStatus: "pass",
  },
  unknown(
    "namespace-action-override-is-not-simulated",
    policyFor(
      { validate: { pattern: { metadata: { labels: { team: "platform" } } } } },
      { validationFailureActionOverrides: [{ action: "Audit", namespaces: ["shop"] }] },
    ),
    "validationFailureActionOverrides",
    true,
  ),
  unknown(
    "rule-namespace-action-override-is-not-simulated",
    policyFor({
      validate: {
        failureAction: "Audit",
        failureActionOverrides: [{ action: "Enforce", namespaces: ["shop"] }],
        pattern: { metadata: { labels: { team: "platform" } } },
      },
    }),
    "validate.failureActionOverrides",
    true,
  ),
  unknown(
    "image-check-namespace-action-override-is-not-simulated",
    policyFor(
      { verifyImages },
      { validationFailureActionOverrides: [{ action: "Audit", namespaces: ["shop"] }] },
    ),
    "validationFailureActionOverrides",
    true,
  ),
  unknown(
    "apply-rules-one-is-not-simulated",
    policyFor({ validate: validatePod }, { applyRules: "One" }),
    "applyRules",
  ),
  {
    name: "native-policy-without-binding-is-inactive", policy: nativePolicy,
    resources: POD, outcome: "unmatched",
  },
  {
    name: "native-policy-binding-takes-audit-action", policy: `${nativePolicy}---\n${nativeBinding}`,
    resources: POD, outcome: "audited", ruleStatus: "fail",
  },
  {
    name: "native-policy-outside-match-constraints-is-unmatched",
    policy: nativePolicy.replace("- pods", "- services"),
    resources: POD,
    outcome: "unmatched",
  },
  {
    name: "validate-message-substitutes-known-request-fields-only",
    policy: policyFor({
      validate: {
        pattern: { metadata: { labels: { team: "platform" } } },
        message:
          "Missing label on {{ request.object.metadata.name }} in {{ request.namespace }} ({{ request.operation }}, {{ other }})",
      },
    }),
    resources: POD,
    outcome: "blocked",
    ruleStatus: "fail",
    message: "Missing label on web in shop (CREATE, {{ other }})",
  },
  ...(["Enforce", "Audit", "Warn"] as const).map((action): MatrixCase => ({
    name: `literal-deny-condition-matches-${action.toLowerCase()}`,
    policy: policyFor({ validate: { failureAction: action, deny: {
      conditions: { any: [{ key: "subject", operator: "Equals", value: "subject" }] },
    } } }),
    resources: POD, outcome: action === "Enforce" ? "blocked" : action === "Audit" ? "audited" : "warned",
    ruleStatus: "fail", message: "deny conditions matched",
  })),
  {
    name: "literal-deny-condition-does-not-match",
    policy: policyFor({ validate: { deny: { conditions: [
      { key: "dev", operator: "Equals", value: "prod" },
    ] } } }),
    resources: POD, outcome: "passed", ruleStatus: "pass",
  },
  unknown("variable-deny-condition-is-not-simulated", policyFor({
    validate: { deny: { conditions: { any: [
      { key: "{{ custom.unknown }}", operator: "Equals", value: "subject" },
    ] } } },
  }), "validate.deny"),
];
