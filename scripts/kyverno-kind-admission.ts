import { spawnSync } from "node:child_process";
import { parseAllDocuments, stringify } from "yaml";
import {
  PARITY_RESOURCES,
  PARITY_SCOPES,
  PARITY_TARGETS,
  parityCelPolicy,
} from "../src/test/fixtures/kyverno-parity";

const config = process.env.KYVERNO_KIND_KUBECONFIG;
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

let checks = 0;
// Do not treat a successful dry-run as proof of Audit/report generation.
// Deny + Warn are observable in admission itself; Audit reports need storage.
for (const action of ["Deny", "Warn"] as const) {
  for (const scope of PARITY_SCOPES) {
    await applyPolicy(parityCelPolicy(action, scope.selector));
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
await applyPolicy(stringify({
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
}));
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
  console.log("UPDATE oldObject oracle: changed field denied, unchanged field and CREATE allowed");
} finally {
  mustSucceed(["delete", "configmap", updateOracleFixture.metadata.name, "-n", "shop", "--ignore-not-found"]);
}
console.log(
  `${checks} Kubernetes API dry-run assertions passed. The temporary ConfigMap baseline was removed.`,
);
