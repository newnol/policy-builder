import { stringify } from "yaml";

/** Synthetic CREATE inputs only. No workloads are applied to a cluster. */
const namespaces = [
  { name: "shop", tier: "app" },
  { name: "payments", tier: "app" },
  { name: "ops", tier: "infra" },
];
const cases = [
  { name: "good", team: "platform" },
  { name: "empty", team: "" },
  { name: "missing" },
] as const;
const yaml = (docs: unknown[]) => docs.map((doc) => stringify(doc)).join("---\n");

export const PARITY_RESOURCES = yaml(
  namespaces.flatMap(({ name, tier }) => [
    {
      apiVersion: "v1",
      kind: "Namespace",
      metadata: { name, labels: { tier, "kubernetes.io/metadata.name": name } },
    },
    ...cases.map((entry) => ({
      apiVersion: "v1",
      kind: "Pod",
      metadata: {
        name: entry.name,
        namespace: name,
        ...("team" in entry ? { labels: { team: entry.team } } : {}),
      },
      spec: { containers: [{ name: "web", image: "example.invalid/web:v1" }] },
    })),
    {
      apiVersion: "v1",
      kind: "ConfigMap",
      metadata: { name: "not-a-pod", namespace: name },
    },
  ]),
);

export const PARITY_SCOPES = [
  {
    name: "omitted namespace selector",
    selector: undefined,
    selected: ["shop", "payments", "ops"],
  },
  { name: "empty namespace selector", selector: {}, selected: ["shop", "payments", "ops"] },
  {
    name: "namespace name label",
    selector: { matchLabels: { "kubernetes.io/metadata.name": "shop" } },
    selected: ["shop"],
  },
  {
    name: "namespace labels supplied in manifest",
    selector: { matchLabels: { tier: "app" } },
    selected: ["shop", "payments"],
  },
  {
    name: "namespace selector with no matches",
    selector: { matchLabels: { "kubernetes.io/metadata.name": "absent" } },
    selected: [],
  },
] as const;

export const PARITY_TARGETS = namespaces.flatMap(({ name }) => [
  ...cases.map((entry) => ({
    id: `Pod/${name}/${entry.name}`,
    namespace: name,
    isPod: true,
    compliant: entry.name === "good",
  })),
  { id: `ConfigMap/${name}/not-a-pod`, namespace: name, isPod: false, compliant: false },
]);

export const parityCelPolicy = (
  action: "Deny" | "Audit" | "Warn",
  selector: (typeof PARITY_SCOPES)[number]["selector"],
) =>
  stringify({
    apiVersion: "policies.kyverno.io/v1",
    kind: "ValidatingPolicy",
    metadata: { name: "parity-label" },
    spec: {
      validationActions: [action],
      matchConstraints: {
        ...(selector === undefined ? {} : { namespaceSelector: selector }),
        resourceRules: [
          { apiGroups: [""], apiVersions: ["v1"], operations: ["CREATE"], resources: ["pods"] },
        ],
      },
      validations: [
        {
          expression:
            "has(object.metadata.labels) && 'team' in object.metadata.labels && object.metadata.labels.team != ''",
          message: "team label is required",
        },
      ],
    },
  });
