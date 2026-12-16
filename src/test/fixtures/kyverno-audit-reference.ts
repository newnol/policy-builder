export const AUDIT_REFERENCE_NAMESPACE = "policy-builder-audit";
export const AUDIT_REFERENCE_POLICY = {
  apiVersion: "policies.kyverno.io/v1", kind: "ValidatingPolicy",
  metadata: { name: "audit-configmap-team" },
  spec: {
    validationActions: ["Audit"],
    evaluation: { admission: { enabled: true }, background: { enabled: false } },
    matchConstraints: {
      namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": AUDIT_REFERENCE_NAMESPACE } },
      resourceRules: [{ apiGroups: [""], apiVersions: ["v1"], operations: ["CREATE"], resources: ["configmaps"] }],
    },
    validations: [{ expression: "has(object.metadata.labels) && 'team' in object.metadata.labels", message: "team label is required" }],
  },
};
const configMap = (name: string, namespace: string, team = false) => ({
  apiVersion: "v1", kind: "ConfigMap", metadata: { name, namespace, ...(team ? { labels: { team: "demo" } } : {}) },
});
export const AUDIT_REFERENCE_CASES = [
  { resource: configMap("audit-good", AUDIT_REFERENCE_NAMESPACE, true), simulated: "passed", report: "pass" },
  { resource: configMap("audit-bad", AUDIT_REFERENCE_NAMESPACE), simulated: "audited", report: "fail" },
  { resource: configMap("audit-outside", "ops"), simulated: "unmatched", report: null },
] as const;
