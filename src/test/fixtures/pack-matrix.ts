import { parseAllDocuments } from "yaml";
import { TEMPLATE_PACKS } from "@/lib/kyverno/packs";
import type { MatrixCase } from "./kyverno-matrix";

const controls = import.meta.glob<string>("./pack-controls/*/*.yaml", {
  eager: true,
  query: "?raw",
  import: "default",
});
const packs = TEMPLATE_PACKS;
const files = new Map(packs.flatMap((p) => p.files.map((f) => [f.path, f] as const)));
const demos = new Map(
  packs.flatMap((p) => (p.resources ?? []).map((f) => [f.path.split("/")[1]!, f.yaml] as const)),
);
const demoControls: Record<string, string> = {
  "pss-baseline": "disallow-host-probes",
  "pss-restricted": "disallow-proc-mount-strict",
  "best-practices": "require-labels",
  ingress: "restrict-ingress-wildcard",
  rbac: "restrict-binding-clusteradmin",
  reliability: "require-deployments-have-multiple-replicas",
  "service-accounts": "deny-secret-service-account-token-type",
  argo: "application-prevent-default-project",
  flux: "verify-git-repositories",
  linkerd: "prevent-linkerd-port-skipping",
};
export const PACK_MATRIX: MatrixCase[] = [...files.values()].flatMap(({ path, yaml: policy }) => {
  const [, group, file] = path.split("/") as [string, string, string];
  const slug = file.replace(/\.yaml$/, "");
  const fromDemo = demoControls[group] === slug;
  const fixture = fromDemo ? demos.get(group) : controls[`./pack-controls/${group}/${file}`];
  if (!fixture) throw new Error(`Missing pack fixture: ${path}`);
  const docs = parseAllDocuments(fixture);
  if (fromDemo && docs.length > 2) docs.splice(2);
  if (docs.length !== 2 || docs.some((d) => d.errors.length))
    throw new Error(`Invalid pack fixture: ${path}`);
  const resources = docs.map((d) => d.toString());
  const namespaceContext = (name: string) => slug === "disallow-default-namespace"
    ? { context: JSON.stringify({ apiVersion: "v1", kind: "Namespace", metadata: { name } }) }
    : {};
  const matched = slug !== "check-deprecated-apis";
  return [
    {
      name: `pack/${group}/${slug}: compliant`,
      policy,
      resources: resources[0]!,
      ...namespaceContext("foo"),
      outcome: matched ? "passed" : "unmatched",
      ...(matched ? { ruleStatus: "pass" as const } : {}),
    },
    {
      name: `pack/${group}/${slug}: violating`,
      policy,
      resources: resources[1]!,
      ...namespaceContext("default"),
      ...(slug === "deny-secret-service-account-token-type"
        ? { outcome: "unknown" as const, ruleStatus: "error" as const, incomplete: true }
        : {
            outcome: slug === "require-probes" ? ("blocked" as const) : ("audited" as const),
            ruleStatus: "fail" as const,
          }),
    },
  ];
});
