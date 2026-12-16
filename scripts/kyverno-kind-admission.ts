import { spawnSync } from "node:child_process";
import { parseAllDocuments, stringify } from "yaml";
import {
  PARITY_RESOURCES,
  PARITY_SCOPES,
  PARITY_TARGETS,
  parityCelPolicy,
} from "../src/test/fixtures/kyverno-parity";

import { AUDIT_REFERENCE_CASES, AUDIT_REFERENCE_NAMESPACE, AUDIT_REFERENCE_POLICY } from "../src/test/fixtures/kyverno-audit-reference";
import {
  canonicalizePolicyDoc,
  canonicalizePolicyYaml,
  policyRevisionDigest,
  type KindAdmissionReport,
  type KindEvidenceEntry,
} from "../src/lib/kyverno/policy-canonical";

const config = process.env["KYVERNO_KIND_KUBECONFIG"];
const expectedContext = "kind-policy-builder-admission";
if (!config) throw new Error("A dedicated Kind kubeconfig is required");

const kubectl = (args: string[], input?: string) => {
  const result = spawnSync(
    "/usr/local/bin/policy-builder-kubectl",
    ["--kubeconfig", config, ...args],
    {
      input,
      encoding: "utf8",
      timeout: 20000,
      env: { ...process.env, PATH: "/usr/local/bin:/usr/bin:/bin" },
    },
  );
  if (result.error) throw result.error;
  return result;
};
const mustSucceed = (args: string[], input?: string) => {
  const result = kubectl(args, input);
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
};

if (mustSucceed(["config", "current-context"]).trim() !== expectedContext) {
  throw new Error("Refusing to run outside the dedicated Kind cluster");
}
const endpoint = mustSucceed([
  "config",
  "view",
  "--minify",
  "-o",
  "jsonpath={.clusters[0].cluster.server}",
]).trim();
if (!/^https:\/\/127\.0\.0\.1:\d+$/.test(endpoint)) {
  throw new Error("Refusing a non-loopback Kubernetes endpoint");
}

const resources = parseAllDocuments(PARITY_RESOURCES).map((doc) => doc.toJSON());
mustSucceed(
  ["create", "-f", "-"],
  resources
    .filter((r) => r.kind === "Namespace")
    .map((r) => stringify(r))
    .join("---\n"),
);
const id = (r: { kind: string; metadata: { namespace: string; name: string } }) =>
  `${r.kind}/${r.metadata.namespace}/${r.metadata.name}`;
const submit = (resourceId: string) => {
  const doc = resources.find((r) => id(r) === resourceId);
  if (!doc) throw new Error(`Unknown fixture: ${resourceId}`);
  return kubectl(["create", "--dry-run=server", "-f", "-", "-o", "name"], stringify(doc));
};
const isOurFinding = (result: ReturnType<typeof kubectl>) =>
  result.stderr.includes("team label is required");

// Deployment Ready is not proof that kube-apiserver can reach the webhook.
const applyPolicy = async (yaml: string) => {
  const deadline = Date.now() + 60_000;
  const transportNotReady = (stderr: string) =>
    stderr.includes('failed calling webhook "validate-policy.kyverno.svc"') &&
    (stderr.includes("connection refused") || stderr.includes("no endpoints available"));
  for (;;) {
    const result = kubectl(["apply", "-f", "-"], yaml);
    if (result.status === 0) return;
    if (!transportNotReady(result.stderr) || Date.now() >= deadline) {
      throw new Error(result.stderr || "Policy apply failed");
    }
    await Bun.sleep(750);
  }
};

type Admission = "deny" | "warn" | "allow";
const classify = (result: ReturnType<typeof kubectl>): Admission | "unexpected-error" => {
  if (result.status !== 0) return isOurFinding(result) ? "deny" : "unexpected-error";
  return isOurFinding(result) && /\bWarning:/i.test(result.stderr) ? "warn" : "allow";
};
const waitFor = async (resourceId: string, expected: Admission) => {
  const until = Date.now() + 60_000;
  do {
    if (classify(submit(resourceId)) === expected) return;
    await Bun.sleep(750);
  } while (Date.now() < until);
  throw new Error(`Policy did not converge: ${resourceId}, expected ${expected}`);
};

// Register early: webhook configuration propagates asynchronously.
mustSucceed(["create", "namespace", AUDIT_REFERENCE_NAMESPACE]);
await applyPolicy(stringify(AUDIT_REFERENCE_POLICY));
const evidence: KindEvidenceEntry[] = [];
let checks = 0;
try {
// Do not treat a successful dry-run as proof of Audit/report generation.
// Deny + Warn are observable in admission itself; Audit reports need storage.
for (const action of ["Deny", "Warn"] as const) {
  for (const scope of PARITY_SCOPES) {
    const policyYaml = parityCelPolicy(action, scope.selector);
    await applyPolicy(policyYaml);
    const expected = action === "Deny" ? "deny" : "warn";
    for (const namespace of ["shop", "payments", "ops"]) {
      await waitFor(
        `Pod/${namespace}/missing`,
        scope.selected.some((n) => n === namespace) ? expected : "allow",
      );
    }
    for (const target of PARITY_TARGETS) {
      const wanted =
        target.isPod && !target.compliant && scope.selected.some((ns) => ns === target.namespace)
          ? expected
          : "allow";
      const result = submit(target.id);
      const observed = classify(result);
      if (observed !== wanted) {
        throw new Error(
          `${action}/${scope.name}/${target.id}: expected ${wanted}, got ${observed}: ${result.stderr}`,
        );
      }
      checks += 1;
    }
    const canonical = canonicalizePolicyYaml(policyYaml);
    if (!canonical) throw new Error(`Cannot canonicalize parity policy for ${action}/${scope.name}`);
    evidence.push({
      fixtureId: "kind/parity-label",
      policyKey: "ValidatingPolicy/parity-label",
      revision: policyRevisionDigest(canonical),
      channel: "kind-dry-run",
      operation: "CREATE",
      actions: [action],
      kubernetesVersion: "v1.34.3",
      kyvernoVersion: "v1.20.0",
      assertions: PARITY_TARGETS.length,
      passed: true,
      note: scope.name,
    });
    console.log(
      `${action} | ${scope.name} | ${PARITY_TARGETS.length} Kubernetes server dry-runs matched`,
    );
  }
}
// A ConfigMap surrogate for the pinned Argo policy's oldObject equality:
// built-in GVK avoids CRD discovery/RBAC delays. Deny makes the result visible
// in admission; this does not claim that the original Audit report was stored.
const updateOracleFinding = "update oracle: project cannot change";
const updateOracleFixture = {
  apiVersion: "v1",
  kind: "ConfigMap",
  metadata: { name: "policy-builder-update-oracle", namespace: "shop" },
  data: { project: "initial" },
};
const updateOraclePolicy = {
  apiVersion: "policies.kyverno.io/v1",
  kind: "ValidatingPolicy",
  metadata: { name: "policy-builder-update-oracle" },
  spec: {
    validationActions: ["Deny"],
    evaluation: { background: { enabled: false } },
    matchConstraints: { resourceRules: [{
      apiGroups: [""], apiVersions: ["v1"], operations: ["UPDATE"], resources: ["configmaps"],
    }] },
    validations: [{ expression: "object.data.project == oldObject.data.project", message: updateOracleFinding }],
  },
};
await applyPolicy(stringify(updateOraclePolicy));
const original = JSON.parse(mustSucceed(["create", "-f", "-", "-o", "json"], stringify(updateOracleFixture)));
try {
  if (!original.metadata?.resourceVersion) throw new Error("Missing persisted object resourceVersion");
  // Exact server-returned resourceVersion plus replace ensures UPDATE, never an
  // apply/create fallback. The operation is dry-run and cannot persist the edit.
  const replace = (project: string) => kubectl(["replace", "--dry-run=server", "-f", "-", "-o", "name"],
    stringify({
      ...original,
      metadata: { ...original.metadata, labels: { "oracle-fixture": "edited" } },
      data: { ...original.data, project },
    }));
  const until = Date.now() + 60_000;
  for (;;) {
    const changed = replace("changed");
    if (changed.status !== 0 && changed.stderr.includes(updateOracleFinding)) break;
    if (changed.status !== 0 || Date.now() >= until) {
      throw new Error(`Changed-field UPDATE was not rejected by the expected rule: ${changed.stderr}`);
    }
    await Bun.sleep(750);
  }
  checks += 1;
  const unchanged = replace("initial");
  if (unchanged.status !== 0) throw new Error(`Same-field UPDATE was rejected: ${unchanged.stderr}`);
  checks += 1;
  // Only test CREATE after the denied UPDATE proves the webhook is active.
  mustSucceed(["create", "--dry-run=server", "-f", "-", "-o", "name"], stringify({
    ...updateOracleFixture,
    metadata: { ...updateOracleFixture.metadata, name: "policy-builder-create-oracle" },
    data: { project: "different" },
  }));
  checks += 1;
  evidence.push({
    fixtureId: "kind/update-oracle",
    policyKey: "ValidatingPolicy/policy-builder-update-oracle",
    revision: policyRevisionDigest(canonicalizePolicyDoc(updateOraclePolicy)),
    channel: "kind-dry-run",
    operation: "UPDATE",
    actions: ["Deny"],
    kubernetesVersion: "v1.34.3",
    kyvernoVersion: "v1.20.0",
    assertions: 3,
    passed: true,
    note: "Changed-field UPDATE denied; unchanged UPDATE and CREATE allowed",
  });
  console.log("UPDATE oldObject oracle: changed field denied, unchanged field and CREATE allowed");
} finally {
  mustSucceed(["delete", "configmap", updateOracleFixture.metadata.name, "-n", "shop", "--ignore-not-found"]);
}
// The pinned Linkerd Chainsaw also switches Audit to Deny to make its
// admission finding observable. Keep the upstream CEL and all its types intact.
const linkerdGroup = "policy.linkerd.io";
const linkerdNamespace = "shop";
const otherLinkerdNamespace = "payments";
const linkerdTypes = [
  { kind: "AuthorizationPolicy", resource: "authorizationpolicies", version: "v1alpha1" },
  { kind: "Server", resource: "servers", version: "v1beta1" },
  { kind: "HTTPRoute", resource: "httproutes", version: "v1beta1" },
] as const;
const linkerdManifest = (value: unknown) => mustSucceed(["create", "-f", "-", "-o", "name"], stringify(value));
for (const { kind, resource, version } of linkerdTypes) {
  const name = `${resource}.${linkerdGroup}`;
  linkerdManifest({
    apiVersion: "apiextensions.k8s.io/v1",
    kind: "CustomResourceDefinition",
    metadata: { name },
    spec: {
      group: linkerdGroup,
      scope: "Namespaced",
      names: { plural: resource, kind },
      versions: [{ name: version, served: true, storage: true, schema: {
        openAPIV3Schema: {
          type: "object",
          properties: { spec: { type: "object", properties: {
            podSelector: { type: "object", properties: {
              matchLabels: { type: "object", additionalProperties: { type: "string" } },
            } },
            targetRef: { type: "object", properties: {
              group: { type: "string" }, kind: { type: "string" }, name: { type: "string" },
            } },
          } } },
        },
      } }],
    },
  });
  mustSucceed(["wait", "--for=condition=Established", "--timeout=15s", "crd", name]);
}
for (const controller of ["admission-controller", "reports-controller"]) {
  linkerdManifest({
    apiVersion: "rbac.authorization.k8s.io/v1",
    kind: "ClusterRole",
    metadata: {
      name: `policy-builder-linkerd-oracle-${controller}`,
      labels: { [`rbac.kyverno.io/aggregate-to-${controller}`]: "true" },
    },
    rules: [{ apiGroups: [linkerdGroup], resources: linkerdTypes.map(({ resource }) => resource), verbs: ["get", "list", "watch"] }],
  });
}
const admissionAccount = mustSucceed([
  "-n", "kyverno", "get", "deployment", "kyverno-admission-controller",
  "-o", "jsonpath={.spec.template.spec.serviceAccountName}",
]).trim();
if (!admissionAccount) throw new Error("Cannot identify Kyverno admission service account");
const linkerdRbacDeadline = Date.now() + 60_000;
for (;;) {
  if (linkerdTypes.every(({ resource }) => {
    const check = kubectl(["auth", "can-i", "list", `${resource}.${linkerdGroup}`,
      "-n", linkerdNamespace, "--as", `system:serviceaccount:kyverno:${admissionAccount}`]);
    return check.status === 0 && check.stdout.trim() === "yes";
  })) break;
  if (Date.now() >= linkerdRbacDeadline) throw new Error("Linkerd resource-read RBAC did not propagate");
  await Bun.sleep(750);
}

const linkerdFixture = await Bun.file(new URL(
  "../src/test/fixtures/resource-lists/check-linkerd-authorizationpolicy.yaml", import.meta.url,
)).text();
const [linkerdPolicyDoc, ...extraLinkerdDocs] = parseAllDocuments(linkerdFixture);
if (!linkerdPolicyDoc || linkerdPolicyDoc.errors.length || extraLinkerdDocs.length)
  throw new Error("Invalid pinned Linkerd policy fixture");
const linkerdPolicy = linkerdPolicyDoc.toJSON();
if (linkerdPolicy.metadata.name !== "check-linkerd-authorizationpolicy" ||
    linkerdPolicy.spec.validationActions.join(",") !== "Audit") {
  throw new Error("Unexpected pinned Linkerd validation action");
}
linkerdPolicy.spec.validationActions = ["Deny"];
await applyPolicy(stringify(linkerdPolicy));
const linkerdSubmit = (name: string, target: string, kind = "Server") =>
  kubectl(["create", "--dry-run=server", "-f", "-", "-o", "name"], stringify({
    apiVersion: `${linkerdGroup}/v1alpha1`,
    kind: "AuthorizationPolicy",
    metadata: { name, namespace: linkerdNamespace },
    spec: { targetRef: { group: linkerdGroup, kind, name: target } },
  }));
const linkerdExpectedDeny = (result: ReturnType<typeof kubectl>, name: string) =>
  result.status !== 0 && result.stderr.includes(
    `named ${name} exists in Namespace ${linkerdNamespace}`,
  );
const linkerdPolicyDeadline = Date.now() + 60_000;
for (;;) {
  const empty = linkerdSubmit("oracle-empty", "linkerd-absent");
  if (linkerdExpectedDeny(empty, "linkerd-absent")) break;
  if (Date.now() >= linkerdPolicyDeadline) throw new Error(`Empty Linkerd lists did not deny: ${empty.stderr}`);
  await Bun.sleep(750);
}
checks += 1;
const addLinkerdTarget = (kind: "Server" | "HTTPRoute", name: string, namespace: string) =>
  linkerdManifest({ apiVersion: `${linkerdGroup}/v1beta1`, kind, metadata: { name, namespace } });
addLinkerdTarget("Server", "linkerd-other-namespace", otherLinkerdNamespace);
const outside = linkerdSubmit("oracle-other-namespace", "linkerd-other-namespace");
if (!linkerdExpectedDeny(outside, "linkerd-other-namespace"))
  throw new Error(`Cross-namespace target was not rejected by the Linkerd rule: ${outside.stderr}`);
checks += 1;
for (const kind of ["Server", "HTTPRoute"] as const) {
  const name = `linkerd-oracle-${kind.toLowerCase()}`;
  addLinkerdTarget(kind, name, linkerdNamespace);
  const result = linkerdSubmit(`oracle-${kind.toLowerCase()}`, name, kind);
  if (result.status !== 0) throw new Error(`Same-namespace Linkerd ${kind} was rejected: ${result.stderr}`);
  checks += 1;
}
evidence.push({
  fixtureId: "resource-lists/check-linkerd-authorizationpolicy",
  policyKey: "ValidatingPolicy/check-linkerd-authorizationpolicy",
  revision: policyRevisionDigest(canonicalizePolicyDoc(linkerdPolicy)),
  channel: "kind-dry-run",
  operation: "CREATE",
  actions: ["Deny"],
  kubernetesVersion: "v1.34.3",
  kyvernoVersion: "v1.20.0",
  assertions: 4,
  passed: true,
  note: "Audit overridden to Deny for dry-run observability",
});
console.log("Linkerd resource.List: empty and cross-namespace denied; same-namespace Server and HTTPRoute allowed");
// The shipped policy remains Audit; this copy changes only that action so the
// CREATE dry-run can prove the exact upstream CEL returned a violation.
// The authorization-policy cases above already seeded Server objects. Use a
// fresh namespace so the missing-target assertions really start from an empty list.
const serverOracleNamespace = "policy-builder-linkerd-server";
linkerdManifest({ apiVersion: "v1", kind: "Namespace", metadata: { name: serverOracleNamespace } });
const serverFixture = await Bun.file(new URL(
  "../src/test/fixtures/resource-lists/require-linkerd-server.yaml", import.meta.url,
)).text();
const [serverPolicyDoc, ...extraServerDocs] = parseAllDocuments(serverFixture);
if (!serverPolicyDoc || serverPolicyDoc.errors.length || extraServerDocs.length)
  throw new Error("Invalid pinned Linkerd Server policy fixture");
const serverPolicy = serverPolicyDoc.toJSON();
if (serverPolicy.metadata.name !== "require-linkerd-server" ||
    serverPolicy.spec.validationActions.join(",") !== "Audit")
  throw new Error("Unexpected pinned Linkerd Server validation action");
serverPolicy.spec.validationActions = ["Deny"];
await applyPolicy(stringify(serverPolicy));
const serverLabels = { app: "linkerd-oracle", tier: "api" };
const submitServerDeployment = (hasPorts: boolean) =>
  kubectl(["create", "--dry-run=server", "-f", "-", "-o", "name"], stringify({
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name: "linkerd-server-oracle", namespace: serverOracleNamespace },
    spec: { selector: { matchLabels: serverLabels }, template: {
      metadata: { labels: serverLabels }, spec: { containers: [{ name: "app", image: "nginx:1.27",
        ...(hasPorts ? { ports: [{ containerPort: 80 }] } : {}) }] },
    } },
  }));
const submitServerService = (app: string) =>
  kubectl(["create", "--dry-run=server", "-f", "-", "-o", "name"], stringify({
    apiVersion: "v1", kind: "Service",
    metadata: { name: "linkerd-server-service-oracle", namespace: serverOracleNamespace },
    spec: { selector: { ...serverLabels, app }, ports: [{ port: 80 }] },
  }));
const expectedServerDeny = (result: ReturnType<typeof kubectl>, type: "Service" | "Deployment") =>
  result.status !== 0 && result.stderr.includes(
    type === "Service" ? "Every Service requires a matching Server" : "Every Deployment declaring ports requires a matching Server",
  );
const serverDeadline = Date.now() + 60_000;
while (true) {
  const empty = submitServerDeployment(true);
  if (expectedServerDeny(empty, "Deployment")) break;
  if (Date.now() >= serverDeadline) throw new Error(`Missing Linkerd Server did not deny Deployment: ${empty.stderr}`);
  await Bun.sleep(1500);
}
checks += 1;
if (!expectedServerDeny(submitServerService(serverLabels.app), "Service"))
  throw new Error("Missing Linkerd Server did not deny Service");
checks += 1;
if (submitServerDeployment(false).status !== 0)
  throw new Error("Linkerd denied Deployment without configured ports");
checks += 1;
const addOracleServer = (namespace: string) => linkerdManifest({
  apiVersion: `${linkerdGroup}/v1beta1`, kind: "Server",
  metadata: { name: "server-label-oracle", namespace },
  spec: { podSelector: { matchLabels: { app: serverLabels.app } } },
});
addOracleServer(otherLinkerdNamespace);
if (!expectedServerDeny(submitServerService(serverLabels.app), "Service"))
  throw new Error("Server in another namespace incorrectly satisfied Service selector");
checks += 1;
addOracleServer(serverOracleNamespace);
for (const result of [submitServerDeployment(true), submitServerService(serverLabels.app)]) {
  if (result.status !== 0) throw new Error(`Matching Linkerd Server did not allow workload: ${result.stderr}`);
  checks += 1;
}
if (!expectedServerDeny(submitServerService("nonmatching-label"), "Service"))
  throw new Error("Server with a mismatching selection did not deny Service");
checks += 1;
evidence.push({
  fixtureId: "resource-lists/require-linkerd-server",
  policyKey: "ValidatingPolicy/require-linkerd-server",
  revision: policyRevisionDigest(canonicalizePolicyDoc(serverPolicy)),
  channel: "kind-dry-run",
  operation: "CREATE",
  actions: ["Deny"],
  kubernetesVersion: "v1.34.3",
  kyvernoVersion: "v1.20.0",
  assertions: 7,
  passed: true,
  note: "Audit overridden to Deny for dry-run observability",
});
console.log("Linkerd Server selection: absent/mismatched/cross-namespace denied, matching and portless Deployment allowed");
console.log(
  `${checks} Kubernetes API dry-run assertions passed. All persistent fixtures are confined to the disposable cluster.`,
);

// Unlike the matrix above, these are actual CREATEs. Only the disposable
// loopback cluster accepted by the guard at the top can receive these writes.
type Report = { scope?: { uid?: string }; results?: {
  source?: string; policy?: string; rule?: string; result?: string; properties?: { process?: string };
}[] };
const pending = new Map<string, { name: string; expected: string }>();
for (const { resource, report } of AUDIT_REFERENCE_CASES) {
  const { name, namespace } = resource.metadata;
  const uid = mustSucceed(["create", "-f", "-", "-o", "jsonpath={.metadata.uid}"], stringify(resource)).trim();
  if (!uid || mustSucceed(["get", "configmap", name, "-n", namespace, "-o", "jsonpath={.metadata.uid}"]).trim() !== uid)
    throw new Error(`Audit fixture not persisted: ${namespace}/${name}`);
  if (report) pending.set(uid, { name, expected: report });
  else if (namespace === AUDIT_REFERENCE_NAMESPACE) throw new Error("Invalid out-of-scope control");
  console.log(`Audit CREATE persisted: ${namespace}/${name} uid=${uid}`);
}
// Do not treat a missing report as either pass or proof of exclusion.
const reportDeadline = Date.now() + 120_000;
while (pending.size) {
  const { items }: { items: Report[] } = JSON.parse(mustSucceed([
    "get", "policyreports.wgpolicyk8s.io", "-n", AUDIT_REFERENCE_NAMESPACE, "-o", "json",
  ]));
  for (const { scope, results } of items) {
    const uid = scope?.uid;
    const fixture = uid && pending.get(uid);
    if (!uid || !fixture) continue;
    const rows = (results ?? []).filter(r => r.policy === AUDIT_REFERENCE_POLICY.metadata.name &&
      r.rule === "validation" && r.source === "KyvernoValidatingPolicy" && r.properties?.process === "admission review");
    if (!rows.length) continue;
    if (rows.length !== 1 || rows[0]?.result !== fixture.expected)
      throw new Error(`Unexpected report for ${fixture.name}: ${JSON.stringify(rows)}`);
    console.log(`Audit admission report: ${fixture.name} uid=${uid} result=${rows[0]?.result}`);
    pending.delete(uid);
  }
  if (pending.size && Date.now() >= reportDeadline)
    throw new Error(`Audit report unverified (timeout): ${JSON.stringify([...pending])}`);
  if (pending.size) await Bun.sleep(1000);
}
evidence.push({
  fixtureId: "kind/audit-configmap-team",
  policyKey: "ValidatingPolicy/audit-configmap-team",
  revision: policyRevisionDigest(canonicalizePolicyDoc(AUDIT_REFERENCE_POLICY)),
  channel: "kind-live-audit",
  operation: "CREATE",
  actions: ["Audit"],
  kubernetesVersion: "v1.34.3",
  kyvernoVersion: "v1.20.0",
  assertions: AUDIT_REFERENCE_CASES.length,
  passed: true,
  note: "Real CREATE + PolicyReport UID verification",
});
} finally {
  const reportPath = process.env["KYVERNO_KIND_REPORT"]?.trim();
  if (reportPath) {
    const report: KindAdmissionReport = {
      schemaVersion: 1,
      kubernetesVersion: "v1.34.3",
      kyvernoVersion: "v1.20.0",
      generatedAt: new Date().toISOString(),
      entries: evidence,
    };
    await Bun.write(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  }
}
