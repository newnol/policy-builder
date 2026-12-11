import { describe, expect, it } from "vitest";
import { computeScore, filterPolicyDocs, listPolicies, plural, runEngine } from "@/lib/kyverno/engine";
import { glob, matchPattern, matchSelector, quantity } from "@/lib/kyverno/pattern";
import { SAMPLE_CONTEXT, SAMPLE_RESOURCES, TEMPLATES } from "@/lib/kyverno/samples";
import type { Evaluation } from "@/lib/kyverno/types";

const template = (id: string) => TEMPLATES.find((t) => t.id === id)?.yaml ?? "";
const runOnResources = (policy: string, resources: string, context = ""): Evaluation => {
  const out = runEngine({ policy, resources, context });
  if (!out.ok) throw new Error(out.errors.map((e) => e.message.en).join("; "));
  return out.evaluation;
};
const run = (policy: string): Evaluation => runOnResources(policy, SAMPLE_RESOURCES, SAMPLE_CONTEXT);
const outcome = (e: Evaluation, id: string) => e.resources.find((r) => r.id === id)?.outcome;

// The policy the project owner pasted: PSS capabilities, Deny, only inside kyverno-demo.
const PASTED = `# Homelab PSS Enforce (kyverno-demo ONLY)
apiVersion: policies.kyverno.io/v1
kind: ValidatingPolicy
metadata:
  name: vinsoc-pss-demo-capabilities
spec:
  validationActions: [Deny]
  failurePolicy: Fail
  evaluation:
    admission:
      enabled: true
    background:
      enabled: true
  matchConstraints:
    namespaceSelector:
      matchLabels:
        kubernetes.io/metadata.name: kyverno-demo
    resourceRules:
      - apiGroups: [""]
        apiVersions: ["v1"]
        operations: ["CREATE", "UPDATE"]
        resources: ["pods"]
  variables:
    - name: allContainers
      expression: "object.spec.containers + (has(object.spec.initContainers) ? object.spec.initContainers : []) + (has(object.spec.ephemeralContainers) ? object.spec.ephemeralContainers : [])"
  validations:
    - message: "Only capabilities from the PSS safe set may be added via capabilities.add."
      expression: "variables.allContainers.all(c, !has(c.securityContext) || !has(c.securityContext.capabilities) || !has(c.securityContext.capabilities.add) || c.securityContext.capabilities.add.all(cap, cap in ['AUDIT_WRITE','CHOWN','DAC_OVERRIDE','FOWNER','FSETID','KILL','MKNOD','NET_BIND_SERVICE','SETFCAP','SETGID','SETPCAP','SETUID','SYS_CHROOT']))"
`;

describe("Kyverno engine", () => {
  it("a pasted CEL ValidatingPolicy with Deny blocks only violating Pods in its namespace", () => {
    const e = run(PASTED);
    expect(outcome(e, "Pod/kyverno-demo/net-debug")).toBe("blocked");
    expect(outcome(e, "Pod/kyverno-demo/legacy-agent")).toBe("blocked");
    expect(outcome(e, "Pod/kyverno-demo/web")).toBe("passed");
    expect(outcome(e, "Pod/kyverno-demo/batch")).toBe("passed");
    // SYS_RESOURCE is outside the safe set, but the Pod lives in another namespace.
    expect(outcome(e, "Pod/shop/search")).toBe("unmatched");
    expect(e.resources.find((r) => r.id === "Pod/kyverno-demo/net-debug")?.results[0]?.message.en).toContain(
      "PSS safe set",
    );
  });

  it("validationActions [Audit] admits the Pod and reports it instead", () => {
    const e = run(PASTED.replace("[Deny]", "[Audit]"));
    expect(outcome(e, "Pod/kyverno-demo/net-debug")).toBe("audited");
    expect(e.score.blocked).toBe(0);
  });

  it("Enforce blocks and Audit reports for ClusterPolicy patterns", () => {
    const enforce = run(template("disallow-latest"));
    expect(outcome(enforce, "Pod/shop/catalog")).toBe("blocked");
    expect(outcome(enforce, "Pod/payments/tmp-shell")).toBe("blocked");
    expect(outcome(enforce, "Pod/shop/cart")).toBe("passed");
    const audit = run(template("require-label"));
    expect(outcome(audit, "Pod/payments/fraud-scan")).toBe("audited");
  });

  it("applies Pod rules to a Deployment's pod template", () => {
    expect(outcome(run(template("disallow-latest")), "Deployment/shop/checkout")).toBe("passed");
  });

  it("mutate runs before validate and generate fires per Namespace", () => {
    const base = run(template("pod-baseline"));
    const shell = base.resources.find((r) => r.id === "Pod/payments/tmp-shell");
    expect(shell?.mutated).toBe(true);
    expect(shell?.outcome).toBe("blocked");
    const gen = run(template("generate-defaults"));
    expect(gen.resources.find((r) => r.id === "Namespace//shop")?.generated.map((g) => g.kind)).toEqual([
      "NetworkPolicy",
      "ResourceQuota",
    ]);
    expect(gen.resources.find((r) => r.id === "Namespace//kyverno-demo")?.generated.map((g) => g.kind)).toEqual([
      "NetworkPolicy",
    ]);
  });

  it("verifyImages reports configured cryptographic verification as not simulated", () => {
    const e = run(template("verify-images"));
    expect(outcome(e, "Pod/payments/fraud-scan")).toBe("unknown");
    expect(outcome(e, "Pod/payments/ledger")).toBe("unknown");
    expect(e.resources.find((r) => r.id === "Pod/payments/ledger")?.results[0]?.message.en)
      .toContain("cryptographic verification");
  });

  it("verifyImages marks conflicting fixture actions as not simulated", () => {
    const policy = `
apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: mixed-images
spec:
  rules:
    - name: mixed
      match:
        any:
          - resources:
              kinds: [Pod]
      verifyImages:
        - imageReferences: ["*"]
          failureAction: Audit
        - imageReferences: ["*"]
          failureAction: Enforce
`;
    const resource = run(policy).resources.find((r) => r.id === "Pod/payments/ledger");
    expect(resource?.outcome).toBe("unknown");
    expect(resource?.results[0]).toMatchObject({ status: "error", action: null });
  });

  it("score is the share of in-scope resources with no violation", () => {
    expect(
      computeScore([
        { outcome: "passed" },
        { outcome: "passed" },
        { outcome: "passed" },
        { outcome: "blocked" },
        { outcome: "unmatched" },
      ]).value,
    ).toBe(75);
    expect(computeScore([{ outcome: "unmatched" }]).value).toBeNull();
    expect(run(PASTED).score.value).toBe(50);
  });

  it("reports YAML errors instead of results", () => {
    const out = runEngine({ policy: "kind: [oops", resources: SAMPLE_RESOURCES, context: SAMPLE_CONTEXT });
    expect(out.ok).toBe(false);
  });

  it("deselecting a policy document removes its findings after rerun", () => {
    const two = `${template("disallow-latest")}
---
apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: extra-rule
spec:
  validationFailureAction: Enforce
  rules:
    - name: require-team
      match:
        any:
          - resources:
              kinds: [Pod]
      validate:
        message: team label required
        pattern:
          metadata:
            labels:
              team: "?*"
`;
    const both = run(two);
    expect(both.policies.map((p) => p.name)).toContain("extra-rule");
    const filteredYaml = filterPolicyDocs(two, new Set(["ClusterPolicy/extra-rule"]));
    expect(listPolicies(two).map((p) => p.name)).toContain("extra-rule");
    const filtered = run(filteredYaml);
    expect(filtered.policies.map((p) => p.name)).not.toContain("extra-rule");
    const cart = filtered.resources.find((r) => r.id === "Pod/shop/cart");
    expect(cart?.results.some((r) => r.policy === "extra-rule")).toBe(false);
  });

  it("warns when two input documents share a resource identity", () => {
    const dup = `${SAMPLE_RESOURCES}
---
apiVersion: v1
kind: Pod
metadata:
  name: cart
  namespace: shop
spec:
  containers:
    - image: nginx:1.2
`;
    const out = runEngine({ policy: template("disallow-latest"), resources: dup, context: SAMPLE_CONTEXT });
    if (!out.ok) throw new Error(out.errors.map((e) => e.message.en).join("; "));
    expect(out.evaluation.warnings.some((w) => w.en.includes("Pod/shop/cart") && w.en.includes("2 times"))).toBe(true);
  });

  it("understands Kyverno pattern anchors and operators", () => {
    const pod = { spec: { containers: [{ image: "nginx:1.2", securityContext: { privileged: true } }] } };
    expect(matchPattern(pod, { spec: { containers: [{ image: "*:* & !*:latest" }] } }).ok).toBe(true);
    expect(
      matchPattern(pod, { spec: { containers: [{ "=(securityContext)": { "=(privileged)": "false" } }] } }).ok,
    ).toBe(false);
    expect(matchPattern(pod, { spec: { "=(hostNetwork)": "false" } }).ok).toBe(true);
    expect(matchPattern(pod, { spec: { "X(hostPID)": "null" } }).ok).toBe(true);
  });
});


describe("Incomplete policy evaluation", () => {
  it("does not report a resource as passed when another matching rule is unsupported", () => {
    const policy = `${template("disallow-latest")}
---
apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: unsupported-rule
spec:
  rules:
    - name: unsupported-context
      match:
        any:
          - resources:
              kinds: [Pod]
      context:
        - name: example
          apiCall:
            urlPath: /api/v1/nodes
      validate:
        message: example
        pattern:
          metadata:
            name: "*"
`;
    const result = run(policy);
    expect(outcome(result, "Pod/shop/cart")).toBe("unknown");
    expect(outcome(result, "Pod/shop/catalog")).toBe("blocked");
  });

  it("exposes separate completeness and known outcome for run and resource", () => {
    const policy = `${template("disallow-latest")}
---
apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: unsupported-rule
spec:
  rules:
    - name: unsupported-context
      match:
        any:
          - resources:
              kinds: [Pod]
      context:
        - name: example
          apiCall:
            urlPath: /api/v1/nodes
      validate:
        message: example
        pattern:
          metadata:
            name: "*"
`;
    const result = run(policy);
    const cart = result.resources.find((r) => r.id === "Pod/shop/cart");
    expect(cart?.outcome).toBe("unknown");
    expect(cart?.knownOutcome).toBe("passed");
    expect(cart?.unevaluated).toBe(1);
    expect(result.complete).toBe(false);
    expect(result.unevaluatedRules).toBeGreaterThan(0);
  });

  it("keeps a known Enforce violation blocked and counts the unevaluated rules", () => {
    const policy = `${template("disallow-latest")}
---
apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: unsupported-rule
spec:
  rules:
    - name: unsupported-context
      match:
        any:
          - resources:
              kinds: [Pod]
      context:
        - name: example
          apiCall:
            urlPath: /api/v1/nodes
      validate:
        message: example
        pattern:
          metadata:
            name: "*"
`;
    const result = run(policy);
    const catalog = result.resources.find((r) => r.id === "Pod/shop/catalog");
    expect(catalog?.outcome).toBe("blocked");
    expect(catalog?.knownOutcome).toBe("blocked");
    expect(catalog?.unevaluated).toBe(1);
  });

  it("keeps unsupported policy documents visible in warnings and marks the run incomplete", () => {
    const policy = `${template("disallow-latest")}
---
apiVersion: example.io/v1
kind: ExoticPolicy
metadata:
  name: not-simulated
spec:
  rules: []
`;
    const result = run(policy);
    expect(result.warnings.some((w) => w.en.includes("ExoticPolicy"))).toBe(true);
    expect(result.complete).toBe(false);
  });

  it("marks a fully simulated run as complete", () => {
    const result = run(template("disallow-latest"));
    expect(result.complete).toBe(true);
    expect(result.unevaluatedRules).toBe(0);
  });
});

describe("Node placement and templates", () => {
  const withNode = `${SAMPLE_RESOURCES}
---
kind: Node
metadata:
  name: worker-1
---
kind: Pod
metadata:
  name: ghost
  namespace: shop
spec:
  nodeName: gpu-9
  containers:
    - image: nginx:1.2
---
kind: Pod
metadata:
  name: landed
  namespace: shop
spec:
  nodeName: worker-1
  containers:
    - image: nginx:1.2
`;
  const runWith = (resources: string): Evaluation => {
    const out = runEngine({ policy: template("disallow-latest"), resources, context: SAMPLE_CONTEXT });
    if (!out.ok) throw new Error(out.errors.map((e) => e.message.en).join("; "));
    return out.evaluation;
  };

  it("marks controller pod templates so they are not shown as scheduled pods", () => {
    const result = runWith(SAMPLE_RESOURCES);
    const deployment = result.resources.find((r) => r.kind === "Deployment");
    expect(deployment?.viaTemplate).toBe(true);
    const pod = result.resources.find((r) => r.kind === "Pod");
    expect(pod?.viaTemplate).toBe(false);
  });

  it("distinguishes a node absent from the input from a scheduled node", () => {
    const result = runWith(withNode);
    const ghost = result.resources.find((r) => r.name === "ghost");
    expect(ghost?.nodeName).toBe("gpu-9");
    expect(ghost?.nodeMissing).toBe(true);
    const landed = result.resources.find((r) => r.name === "landed");
    expect(landed?.nodeMissing).toBe(false);
  });
});

describe("Per-resource rule trace", () => {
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
  const threePolicies = `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: policy-a
spec:
  rules:
    - name: add-label
      match:
        any:
          - resources:
              kinds: [Pod]
      mutate:
        patchStrategicMerge:
          metadata:
            labels:
              team: platform
---
apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: policy-b
spec:
  validationFailureAction: Enforce
  rules:
    - name: require-team
      match:
        any:
          - resources:
              kinds: [Pod]
      validate:
        message: team label required
        pattern:
          metadata:
            labels:
              team: "?*"
---
apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: policy-c
spec:
  validationFailureAction: Enforce
  rules:
    - name: no-latest
      match:
        any:
          - resources:
              kinds: [Pod]
      validate:
        message: latest tag not allowed
        pattern:
          spec:
            containers:
              - image: "!*:latest"
`;

  it("records matching rules in simulation phase order with the final outcome", () => {
    const out = runEngine({ policy: threePolicies, resources: POD, context: SAMPLE_CONTEXT });
    if (!out.ok) throw new Error(out.errors.map((e) => e.message.en).join("; "));
    const resource = out.evaluation.resources[0];
    expect(resource?.results.map((r) => `${r.policy}/${r.rule}`)).toEqual([
      "policy-a/add-label",
      "policy-b/require-team",
      "policy-c/no-latest",
    ]);
    expect(resource?.results.map((r) => r.status)).toEqual(["mutated", "pass", "fail"]);
    expect(resource?.outcome).toBe("blocked");
    expect(resource?.mutated).toBe(true);
  });
});

describe("Before/after mutation preview", () => {
  const MUTATE_LABEL = `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: add-team
spec:
  rules:
    - name: add-team
      match:
        any:
          - resources:
              kinds: [Pod, Secret]
      mutate:
        patchStrategicMerge:
          metadata:
            labels:
              team: platform
`;
  const POD = `apiVersion: v1
kind: Pod
metadata:
  name: web
  namespace: shop
spec:
  containers:
    - name: app
      image: nginx:1.2
`;
  const SECRET = `apiVersion: v1
kind: Secret
metadata:
  name: db-creds
  namespace: shop
type: Opaque
data:
  password: c3VwZXItc2VjcmV0LXZhbHVl
`;

  it("exposes redacted before/after YAML only when the object changed", () => {
    const out = runEngine({ policy: MUTATE_LABEL, resources: `${POD}\n---\n${SECRET}`, context: "" });
    if (!out.ok) throw new Error(out.errors.map((e) => e.message.en).join("; "));
    const web = out.evaluation.resources.find((r) => r.name === "web");
    expect(web?.afterYaml).toContain("team: platform");
    expect(web?.beforeYaml).not.toContain("team: platform");
    const secret = out.evaluation.resources.find((r) => r.name === "db-creds");
    expect(secret?.afterYaml).toBeDefined();
    expect(secret?.afterYaml).not.toContain("c3VwZXItc2VjcmV0LXZhbHVl");
    expect(secret?.afterYaml).not.toMatch(/^data:/m);
  });

  it("leaves beforeYaml/afterYaml unset for unchanged resources", () => {
    const out = runEngine({ policy: MUTATE_LABEL, resources: SAMPLE_RESOURCES, context: SAMPLE_CONTEXT });
    if (!out.ok) throw new Error(out.errors.map((e) => e.message.en).join("; "));
    const untouched = out.evaluation.resources.filter((r) => !r.mutated);
    expect(untouched.length).toBeGreaterThan(0);
    for (const r of untouched) expect(r.afterYaml).toBeUndefined();
  });
});

describe("Input validation and silently dropped documents", () => {
  const withResources = (resources: string, policy = template("disallow-latest")) =>
    runEngine({ policy, resources, context: SAMPLE_CONTEXT });

  it("rejects an empty policy buffer", () => {
    expect(withResources(SAMPLE_RESOURCES, "").ok).toBe(false);
  });

  it("rejects a policy buffer with only unsupported kinds", () => {
    const out = withResources(
      SAMPLE_RESOURCES,
      `apiVersion: example.io/v1\nkind: Exotic\nmetadata:\n  name: x\n`,
    );
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.errors[0]?.message.en).toContain("No policy");
  });

  it("rejects empty resources and resource documents without kind or metadata.name", () => {
    expect(withResources("").ok).toBe(false);
    expect(withResources("just a string\n---\nnull\n").ok).toBe(false);
    expect(
      withResources(`apiVersion: v1\nkind: Pod\nmetadata:\n  namespace: shop\nspec:\n  containers:\n    - image: nginx:latest\n`).ok,
    ).toBe(false);
  });

  it("warns instead of silently dropping a nameless resource next to valid ones", () => {
    const out = withResources(
      `${SAMPLE_RESOURCES}\n---\napiVersion: v1\nkind: Pod\nmetadata:\n  namespace: shop\nspec:\n  containers:\n    - image: nginx:1.2\n`,
    );
    if (!out.ok) throw new Error("expected ok");
    expect(out.evaluation.score.total).toBe(14);
    expect(out.evaluation.warnings.some((w) => w.en.includes("no kind or metadata.name"))).toBe(true);
    expect(out.evaluation.complete).toBe(false);
  });

  it("reports non-object resource documents and List items alongside valid resources", () => {
    const out = withResources(`${SAMPLE_RESOURCES}\n---\ntext\n---\nkind: List\nitems: [null]\n`);
    if (!out.ok) throw new Error("expected ok");
    expect(out.evaluation.score.total).toBe(14);
    expect(out.evaluation.warnings.some((warning) => warning.en.includes("2 resource values"))).toBe(true);
    expect(out.evaluation.complete).toBe(false);
  });

  it("fails the whole run when any resource document has a YAML error", () => {
    const out = withResources(`${SAMPLE_RESOURCES}\n---\nkind: [oops`);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.errors.some((e) => e.source === "resources")).toBe(true);
  });
});

describe("Match and exclude semantics", () => {
  const POD_POLICY = (extra: string, ruleExtra = "") => `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: p
spec:
  validationFailureAction: Enforce
  rules:
    - name: r
      match:
        any:
          - resources:
              kinds: [Pod]${extra}
      ${ruleExtra}validate:
        message: m
        pattern:
          metadata:
            labels:
              team: "?*"
`;

  it.each(["match", "exclude"])("reports an invalid selector under %s as unevaluated", (scope) => {
    const invalidSelector = `
              selector:
                matchExpressions:
                  - key: team
                    operator: Bogus`;
    const policy = scope === "match"
      ? POD_POLICY(invalidSelector)
      : POD_POLICY("", `exclude:
        any:
          - resources:
              kinds: [Pod]${invalidSelector}
      `);
    const evaluation = run(policy);
    const pod = evaluation.resources.find((resource) => resource.id === "Pod/payments/fraud-scan");
    expect(pod?.outcome).toBe("unknown");
    expect(pod?.results[0]).toMatchObject({
      status: "error",
      message: { en: expect.stringContaining(`${scope}.selector.matchExpressions.operator: Bogus`) },
    });
    expect(outcome(evaluation, "Namespace//shop")).toBe("unmatched");
    expect(evaluation.complete).toBe(false);
  });

  it("reports invalid CEL policy namespace selectors", () => {
    const evaluation = run(PASTED.replace(
      "matchLabels:\n        kubernetes.io/metadata.name: kyverno-demo",
      "matchExpressions: [{key: team, operator: Bogus}]",
    ));
    const pod = evaluation.resources.find((resource) => resource.id === "Pod/shop/cart");
    expect(pod?.outcome).toBe("unknown");
    expect(pod?.results[0]?.message.en).toContain("matchConstraints.namespaceSelector");
    expect(evaluation.complete).toBe(false);
  });

  it("exclude removes matching resources from the rule's scope", () => {
    const e = run(`apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: p
spec:
  validationFailureAction: Enforce
  rules:
    - name: r
      match:
        any:
          - resources:
              kinds: [Pod]
      exclude:
        any:
          - resources:
              namespaces: ["shop"]
      validate:
        message: m
        pattern:
          metadata:
            labels:
              team: "?*"
`);
    expect(outcome(e, "Pod/shop/cart")).toBe("unmatched");
    expect(outcome(e, "Pod/payments/fraud-scan")).toBe("blocked");
  });

  it("namespaces filters accept wildcards", () => {
    const e = run(POD_POLICY(`\n              namespaces: ["kyverno-*"]`));
    expect(outcome(e, "Pod/kyverno-demo/batch")).toBe("passed");
    expect(outcome(e, "Pod/shop/cart")).toBe("unmatched");
  });

  it("annotations filters only match resources carrying those annotations", () => {
    const e = run(POD_POLICY(`\n              annotations:\n                skip-policy: "true"`));
    expect(outcome(e, "Pod/shop/cart")).toBe("unmatched");
  });

  it("operations that do not include CREATE never fire (the engine simulates CREATE)", () => {
    const e = run(POD_POLICY(`\n              operations: [DELETE]`));
    expect(outcome(e, "Pod/shop/cart")).toBe("unmatched");
    expect(e.score.value).toBeNull();
  });

  it.each([
    {
      name: "anyPattern passes when any alternative matches",
      policy: `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: p
spec:
  validationFailureAction: Enforce
  rules:
    - name: r
      match:
        any:
          - resources:
              kinds: [Pod]
      validate:
        message: m
        anyPattern:
          - metadata:
              labels:
                team: "?*"
          - metadata:
              annotations:
                exempt: "true"
`,
      expected: [
        ["Pod/kyverno-demo/web", "passed"],
        ["Pod/payments/fraud-scan", "blocked"],
      ],
    },
    {
      name: "a namespaced Policy applies only inside its own namespace and never to Namespace objects",
      policy: `apiVersion: kyverno.io/v1
kind: Policy
metadata:
  name: p
  namespace: shop
spec:
  validationFailureAction: Enforce
  rules:
    - name: r
      match:
        any:
          - resources:
              kinds: [Pod, Namespace]
      validate:
        message: m
        pattern:
          metadata:
            labels:
              team: "?*"
`,
      expected: [
        ["Pod/shop/search", "blocked"],
        ["Pod/kyverno-demo/batch", "unmatched"],
        ["Namespace//shop", "unmatched"],
      ],
    },
    {
      name: "autogen-controllers: none keeps controller pod templates out of scope",
      policy: `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: p
  annotations:
    pod-policies.kyverno.io/autogen-controllers: none
spec:
  validationFailureAction: Enforce
  rules:
    - name: r
      match:
        any:
          - resources:
              kinds: [Pod]
      validate:
        message: m
        pattern:
          spec:
            containers:
              - image: "!*:latest"
`,
      expected: [
        ["Deployment/shop/checkout", "unmatched"],
        ["Pod/shop/catalog", "blocked"],
      ],
    },
    {
      name: "CEL policies autogen to pod controllers listed in spec.autogen",
      policy: `apiVersion: policies.kyverno.io/v1
kind: ValidatingPolicy
metadata:
  name: p
spec:
  validationActions: [Deny]
  autogen:
    podControllers:
      controllers: [deployments]
  matchConstraints:
    resourceRules:
      - apiGroups: [""]
        resources: ["pods"]
  validations:
    - message: no latest
      expression: "object.spec.containers.all(c, !c.image.endsWith(':latest'))"
`,
      expected: [
        ["Deployment/shop/checkout", "passed"],
        ["Pod/shop/catalog", "blocked"],
      ],
    },
  ] as const)("$name", ({ policy, expected }) => {
    const evaluation = run(policy);
    expect(expected.map(([id]) => [id, outcome(evaluation, id)])).toEqual(expected);
  });

  it("excludeResourceRules on a CEL policy carve out individual resource names", () => {
    const e = run(`apiVersion: policies.kyverno.io/v1
kind: ValidatingPolicy
metadata:
  name: p
spec:
  validationActions: [Deny]
  matchConstraints:
    resourceRules:
      - apiGroups: [""]
        resources: ["pods"]
    excludeResourceRules:
      - apiGroups: [""]
        resources: ["pods"]
        resourceNames: ["cart"]
  validations:
    - message: m
      expression: "false"
`);
    expect(outcome(e, "Pod/shop/cart")).toBe("unmatched");
    expect(outcome(e, "Pod/shop/catalog")).toBe("blocked");
  });

  it("namespaceSelector falls back to kubernetes.io/metadata.name when the Namespace object is absent", () => {
    const evaluation = runOnResources(
      `apiVersion: policies.kyverno.io/v1
kind: ValidatingPolicy
metadata:
  name: p
spec:
  validationActions: [Deny]
  matchConstraints:
    namespaceSelector:
      matchLabels:
        kubernetes.io/metadata.name: ghost-ns
    resourceRules:
      - apiGroups: [""]
        resources: ["pods"]
  validations:
    - message: m
      expression: "false"
`,
      `apiVersion: v1\nkind: Pod\nmetadata:\n  name: a\n  namespace: ghost-ns\nspec:\n  containers:\n    - image: nginx:1.2\n`,
    );
    expect(outcome(evaluation, "Pod/ghost-ns/a")).toBe("blocked");
  });
});

describe("Actions, outcomes and score edges", () => {
  it("failureAction Warn admits and reports as warned", () => {
    const e = run(template("disallow-latest").replace("failureAction: Enforce", "failureAction: Warn"));
    expect(outcome(e, "Pod/shop/catalog")).toBe("warned");
    expect(e.score.warned).toBeGreaterThan(0);
    expect(e.score.blocked).toBe(0);
  });

  it("CEL validationActions [Warn] reports as warned", () => {
    const e = run(PASTED.replace("[Deny]", "[Warn]"));
    expect(outcome(e, "Pod/kyverno-demo/net-debug")).toBe("warned");
    expect(e.score.blocked).toBe(0);
  });

  it("verifyImages with non-matching imageReferences leaves the resource untouched", () => {
    const e = run(template("verify-images").replace('imageReferences: ["*"]', 'imageReferences: ["python:*"]'));
    expect(outcome(e, "Pod/payments/fraud-scan")).toBe("unknown");
    expect(outcome(e, "Pod/shop/cart")).toBe("unmatched");
  });

  it("generate rules do not fire for a resource an Enforce rule already blocked", () => {
    const evaluation = runOnResources(
      `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: p
spec:
  validationFailureAction: Enforce
  rules:
    - name: block
      match:
        any:
          - resources:
              kinds: [Namespace]
      validate:
        message: m
        pattern:
          metadata:
            labels:
              blocked: "true"
    - name: gen
      match:
        any:
          - resources:
              kinds: [Namespace]
      generate:
        kind: NetworkPolicy
        name: x
`,
      `apiVersion: v1\nkind: Namespace\nmetadata:\n  name: shop\n`,
    );
    const ns = evaluation.resources[0];
    expect(ns?.outcome).toBe("blocked");
    expect(ns?.generated).toEqual([]);
  });

  it("unknown outcomes count as in scope but never as passed in the score", () => {
    const e = run(`${template("disallow-latest")}
---
apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: broken
spec:
  rules:
    - name: r
      match:
        any:
          - resources:
              kinds: [Pod]
      context:
        - name: c
          apiCall:
            urlPath: /api/v1/nodes
      validate:
        message: m
        pattern:
          metadata:
            name: "*"
`);
    expect(e.score.unknown).toBeGreaterThan(0);
    expect(e.score.inScope).toBe(e.score.passed + e.score.blocked + e.score.audited + e.score.warned + e.score.unknown);
    expect(e.score.value).toBeLessThanOrEqual(100);
  });
});

describe("CEL failure safety", () => {
  const celPolicy = (expression: string, extra = "") => `apiVersion: policies.kyverno.io/v1
kind: ValidatingPolicy
metadata:
  name: p
spec:
  validationActions: [Deny]
  matchConstraints:
    resourceRules:
      - apiGroups: [""]
        resources: ["pods"]
  ${extra}validations:
    - message: m
      expression: "${expression}"
`;

  it("an unguarded reference to a missing field errors instead of silently passing", () => {
    const e = run(celPolicy("object.spec.hostNetwork == false"));
    const web = e.resources.find((r) => r.id === "Pod/kyverno-demo/web");
    expect(web?.results[0]?.status).toBe("error");
    expect(web?.outcome).toBe("unknown");
    expect(e.complete).toBe(false);
  });

  it("a CEL syntax error surfaces as error results and never crashes the run", () => {
    const e = run(celPolicy("object.spec.containers["));
    expect(e.complete).toBe(false);
    expect(e.resources.filter((r) => r.kind === "Pod").every((r) => r.results[0]?.status === "error")).toBe(true);
  });

  it("matchConditions evaluating to false keeps the rule out of scope", () => {
    const e = run(celPolicy("false", `matchConditions:
    - name: c
      expression: "object.metadata.name == 'never'"
  `));
    expect(e.resources.every((r) => r.outcome === "unmatched")).toBe(true);
    expect(e.score.value).toBeNull();
  });

  it("a broken matchConditions expression is an error, not a silent skip", () => {
    const e = run(celPolicy("false", `matchConditions:
    - name: c
      expression: "object.spec["
  `));
    const web = e.resources.find((r) => r.id === "Pod/kyverno-demo/web");
    expect(web?.results[0]?.status).toBe("error");
    expect(web?.outcome).toBe("unknown");
  });
});

describe("Unsupported constructs stay visible as errors", () => {
  it("patterns requiring unavailable admission data are reported as not simulated", () => {
    const e = run(`apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: p
spec:
  validationFailureAction: Enforce
  rules:
    - name: r
      match:
        any:
          - resources:
              kinds: [Pod]
      validate:
        message: m
        pattern:
          metadata:
            labels:
              team: "{{request.userInfo.username}}"
`);
    expect(outcome(e, "Pod/shop/cart")).toBe("unknown");
    expect(e.complete).toBe(false);
    expect(e.resources.find((r) => r.id === "Pod/shop/cart")?.results[0]?.message.en).toContain("Not simulated");
  });

  it("mutate.patchesJson6902 is reported as not simulated", () => {
    const e = run(`apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: p
spec:
  rules:
    - name: r
      match:
        any:
          - resources:
              kinds: [Pod]
      mutate:
        patchesJson6902:
          - path: /metadata/labels
            op: add
            value: {}
`);
    const cart = e.resources.find((r) => r.id === "Pod/shop/cart");
    expect(cart?.results[0]?.status).toBe("error");
    expect(cart?.outcome).toBe("unknown");
  });
});

describe("Resource shapes", () => {
  it("expands v1 List documents into individual resources", () => {
    const evaluation = runOnResources(
      template("disallow-latest"),
      `apiVersion: v1
kind: List
items:
  - apiVersion: v1
    kind: Pod
    metadata:
      name: a
      namespace: shop
    spec:
      containers:
        - image: nginx:latest
  - apiVersion: v1
    kind: Pod
    metadata:
      name: b
      namespace: shop
    spec:
      containers:
        - image: nginx:1.2
`,
    );
    expect(evaluation.resources.map((r) => `${r.id}=${r.outcome}`)).toEqual([
      "Pod/shop/a=blocked",
      "Pod/shop/b=passed",
    ]);
  });

  it("treats cluster-scoped kinds as namespace-less and still applies rules to them", () => {
    const evaluation = runOnResources(
      `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: p
spec:
  validationFailureAction: Enforce
  rules:
    - name: r
      match:
        any:
          - resources:
              kinds: [ClusterRole]
      validate:
        message: m
        pattern:
          metadata:
            labels:
              x: "?*"
`,
      `apiVersion: rbac.authorization.k8s.io/v1\nkind: ClusterRole\nmetadata:\n  name: admin\n`,
    );
    expect(evaluation.resources[0]?.id).toBe("ClusterRole//admin");
    expect(evaluation.resources[0]?.outcome).toBe("blocked");
  });

  it("defaults a missing namespace to default", () => {
    const evaluation = runOnResources(
      template("disallow-latest"),
      `apiVersion: v1\nkind: Pod\nmetadata:\n  name: lonely\nspec:\n  containers:\n    - image: nginx:1.2\n`,
    );
    expect(evaluation.resources[0]?.id).toBe("Pod/default/lonely");
  });

  it("exposes ownerReferences as owners", () => {
    const evaluation = runOnResources(
      template("disallow-latest"),
      `apiVersion: v1
kind: Pod
metadata:
  name: owned
  namespace: shop
  ownerReferences:
    - apiVersion: apps/v1
      kind: ReplicaSet
      name: rs-1
spec:
  containers:
    - image: nginx:1.2
`,
    );
    expect(evaluation.resources[0]?.owners).toEqual([{ kind: "ReplicaSet", name: "rs-1" }]);
  });

  it("evaluates a CronJob's job template as a Pod", () => {
    const evaluation = runOnResources(
      template("disallow-latest"),
      `apiVersion: batch/v1
kind: CronJob
metadata:
  name: cj
  namespace: shop
spec:
  schedule: "* * * * *"
  jobTemplate:
    spec:
      template:
        spec:
          containers:
            - name: c
              image: busybox:latest
`,
    );
    const cj = evaluation.resources[0];
    expect(cj?.viaTemplate).toBe(true);
    expect(cj?.outcome).toBe("blocked");
  });

  it("verifyImages checks a Deployment's container images and lists them on the result", () => {
    const evaluation = runOnResources(
      template("verify-images"),
      `apiVersion: apps/v1
kind: Deployment
metadata:
  name: d
  namespace: shop
spec:
  template:
    spec:
      containers:
        - name: c
          image: docker.io/library/nginx:latest
`,
      SAMPLE_CONTEXT,
    );
    const d = evaluation.resources[0];
    expect(d?.images).toEqual(["docker.io/library/nginx:latest"]);
    expect(d?.outcome).toBe("unknown");
  });
});

describe("Mutate and generate details", () => {
  it("the + anchor never overwrites an existing label", () => {
    const evaluation = runOnResources(
      template("mutate-defaults"),
      `apiVersion: v1
kind: Pod
metadata:
  name: a
  namespace: shop
  labels:
    team: storefront
spec:
  containers:
    - name: a
      image: nginx:1.2
`,
    );
    const a = evaluation.resources[0];
    expect(a?.afterYaml).toContain("team: storefront");
    expect(a?.results.find((r) => r.rule === "add-team-label")?.status).toBe("pass");
  });

  it("substitutes {{request.object.metadata.name}} and {{request.namespace}} in generate targets", () => {
    const evaluation = runOnResources(
      `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: p
spec:
  rules:
    - name: g
      match:
        any:
          - resources:
              kinds: [Pod]
      generate:
        kind: Secret
        name: "{{request.object.metadata.name}}-creds"
        namespace: "{{request.namespace}}"
`,
      `apiVersion: v1\nkind: Pod\nmetadata:\n  name: web\n  namespace: shop\nspec:\n  containers:\n    - image: nginx:1.2\n`,
    );
    const web = evaluation.resources[0];
    expect(web?.generated).toEqual([{ kind: "Secret", name: "web-creds" }]);
    expect(web?.results[0]?.message.en).toContain("namespace shop");
  });

  it.each([
    ['name: "{{request.object.metadata.name}}-{{suffix}}"'],
    ['namespace: "{{suffix}}"'],
    ['name: ["{{suffix}}"]'],
    ['kind: "{{suffix}}"'],
    ['data: {value: "{{suffix}}"}'],
    ['data: {"{{suffix}}": literal}'],
    [String.raw`name: '\{{request.object.metadata.name}}'`],
  ])("reports unsupported generate substitutions as unknown: %s", (field) => {
    const evaluation = runOnResources(
      `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: test-generate
spec:
  rules:
    - name: generate-config
      match:
        any:
          - resources:
              kinds: [Pod]
      context:
        - name: suffix
          variable:
            value: sample
      generate:
        apiVersion: v1
        ${field}
`,
      `apiVersion: v1
kind: Pod
metadata: {name: web, namespace: shop}
`,
    );
    const web = evaluation.resources[0];
    expect(web?.outcome).toBe("unknown");
    expect(web?.generated).toEqual([]);
    expect(web?.results[0]).toMatchObject({ status: "error", type: "generate" });
    expect(web?.results[0]?.message.en).toContain("generate");
    expect(evaluation.complete).toBe(false);
  });

  it("redacts stringData from Secret mutation previews too", () => {
    const evaluation = runOnResources(
      `apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: p
spec:
  rules:
    - name: r
      match:
        any:
          - resources:
              kinds: [Secret]
      mutate:
        patchStrategicMerge:
          metadata:
            labels:
              x: "1"
`,
      `apiVersion: v1\nkind: Secret\nmetadata:\n  name: s\n  namespace: shop\nstringData:\n  password: hunter2\n`,
    );
    const s = evaluation.resources[0];
    expect(s?.afterYaml).toBeDefined();
    expect(s?.afterYaml).not.toContain("hunter2");
    expect(s?.afterYaml).not.toMatch(/^stringData:/m);
  });
});

describe("Helper units", () => {
  it("plural() maps kinds to API resource plurals", () => {
    expect(plural("Pod")).toBe("pods");
    expect(plural("Ingress")).toBe("ingresses");
    expect(plural("NetworkPolicy")).toBe("networkpolicies");
    expect(plural("Policy")).toBe("policies");
    expect(plural("Endpoints")).toBe("endpoints");
    expect(plural("Namespace")).toBe("namespaces");
  });

  it("matchSelector supports all four operators and wildcards in matchLabels", () => {
    const labels = { env: "prod", team: "storefront" };
    expect(matchSelector({ matchLabels: { env: "pr*" } }, labels)).toBe(true);
    expect(matchSelector({ matchExpressions: [{ key: "env", operator: "In", values: ["prod", "dev"] }] }, labels)).toBe(true);
    expect(matchSelector({ matchExpressions: [{ key: "env", operator: "NotIn", values: ["dev"] }] }, labels)).toBe(true);
    expect(matchSelector({ matchExpressions: [{ key: "env", operator: "Exists" }] }, labels)).toBe(true);
    expect(matchSelector({ matchExpressions: [{ key: "missing", operator: "DoesNotExist" }] }, labels)).toBe(true);
    expect(matchSelector({ matchExpressions: [{ key: "env", operator: "In", values: ["dev"] }] }, labels)).toBe(false);
  });

  it("matchSelector fails closed on an unknown operator instead of ignoring it", () => {
    expect(
      matchSelector({ matchExpressions: [{ key: "env", operator: "Bogus", values: ["prod"] }] }, { env: "prod" }),
    ).toBe(false);
  });

  it("glob and quantity handle wildcard and quantity edge cases", () => {
    expect(glob("*", "")).toBe(true);
    expect(glob("a?c", "abc")).toBe(true);
    expect(glob("a?c", "ac")).toBe(false);
    expect(quantity("100m")).toBeCloseTo(0.1);
    expect(quantity("128Mi")).toBe(128 * 1024 * 1024);
    expect(Number.isNaN(quantity("bogus"))).toBe(true);
  });

  it("listPolicies returns no entries for unparseable YAML and filterPolicyDocs is a no-op without disabled docs", () => {
    expect(listPolicies("kind: [oops")).toEqual([]);
    const yaml = template("disallow-latest");
    expect(filterPolicyDocs(yaml, new Set())).toBe(yaml);
  });
});
