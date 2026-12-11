import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseAllDocuments, stringify } from "yaml";
import { runPinnedRequireLabelsDemo } from "@/lib/kyverno/demos/pinned-require-labels";
import labelsPolicy from "@/lib/kyverno/packs/vendor/best-practices/require-labels.yaml?raw";
import labelsResources from "@/lib/kyverno/demos/require-labels/resource.yaml?raw";
import labelsException from "@/lib/kyverno/demos/require-labels/exceptions.yaml?raw";
import { runEngine } from "@/lib/kyverno/engine";
import type { ResourceResult } from "@/lib/kyverno/types";
import { MATRIX } from "./fixtures/kyverno-matrix";
import { PACK_MATRIX } from "./fixtures/pack-matrix";
import {
  PARITY_RESOURCES,
  PARITY_SCOPES,
  PARITY_TARGETS,
  parityCelPolicy,
} from "./fixtures/kyverno-parity";

const celCli = process.env["KYVERNO_PARITY_CLI"];
const legacyCli = process.env["KYVERNO_PARITY_LEGACY_CLI"];

interface CliRow {
  policy: string;
  rule: string;
  result: "pass" | "fail" | "warn" | "skip" | "error";
  resources: { kind: string; namespace?: string; name: string }[];
}

function createValues(resources: string) {
  const namespaces = parseAllDocuments(resources)
    .map((doc) => doc.toJSON())
    .filter((doc) => doc?.apiVersion === "v1" && doc?.kind === "Namespace")
    .map((doc) => ({ name: doc.metadata.name, labels: doc.metadata.labels ?? {} }));
  return stringify({
    apiVersion: "cli.kyverno.io/v1alpha1",
    kind: "Values",
    metadata: { name: "parity" },
    namespaceSelector: namespaces,
  });
}

function apply(
  cli: string,
  policy: string,
  resources: string,
  mockNamespaces = true,
  exception?: string,
): CliRow[] {
  const dir = mkdtempSync(join(tmpdir(), "kyverno-offline-parity-"));
  try {
    writeFileSync(join(dir, "policy.yaml"), policy);
    writeFileSync(join(dir, "resources.yaml"), resources);
    if (mockNamespaces) writeFileSync(join(dir, "values.yaml"), createValues(resources));
    if (exception) writeFileSync(join(dir, "exception.yaml"), exception);
    const result = spawnSync(
      cli,
      [
        "apply",
        "policy.yaml",
        "--resource",
        "resources.yaml",
        "--policy-report",
        "--output-format",
        "json",
        ...(mockNamespaces ? ["--values-file", "values.yaml"] : []),
        ...(exception ? ["--exceptions", "exception.yaml"] : []),
      ],
      {
        cwd: dir,
        encoding: "utf-8",
        timeout: 20000,
        env: { ...process.env, KUBECONFIG: join(dir, "no-cluster.config") },
      },
    );
    const out = result.stdout
      ?.split(/\r?\n/)
      .filter(
        (line) => !/^Warning: policy\.yaml: kyverno\.io\/v1 ClusterPolicy is deprecated/.test(line),
      )
      .join("\n")
      .trim();
    if (result.error || ![0, 1].includes(result.status ?? -1) || (!out && result.status !== 0)) {
      throw new Error(
        `Kyverno apply failed: ${result.error?.message ?? result.stderr ?? result.status}`,
      );
    }
    // Kyverno apply emits no JSON on an unmatched input and exits zero. An
    // out-of-scope expectation has positive controls using the same fixture.
    if (!out) {
      if (/\b(error|failed)\b/i.test(result.stderr ?? "")) throw new Error(result.stderr);
      return [];
    }
    const report: { summary?: object; results?: CliRow[] } = JSON.parse(out);
    if (!report.summary || !Array.isArray(report.results))
      throw new Error("Expected a Kyverno JSON report");
    return report.results;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const byResource = (rows: CliRow[], id: string) =>
  rows.filter((row) =>
    row.resources.some((r) => `${r.kind}/${r.namespace ?? ""}/${r.name}` === id),
  );

const offline = (policy: string, resources: string, context = ""): ResourceResult[] => {
  const result = runEngine({ policy, resources, context });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.evaluation.resources;
};

const validateVersion = (cli: string, version: string) => {
  const output = execFileSync(cli, ["version"], { encoding: "utf-8", timeout: 10000 });
  expect(
    output
      .split(/\r?\n/)
      .find((line) => line.startsWith("Version:"))
      ?.replace(/^Version: v?/, ""),
  ).toBe(version);
};

const labelFixture = stringify({
  apiVersion: "v1",
  kind: "Pod",
  metadata: { name: "label-probe", namespace: "shop", labels: { "team-owner": "platform" } },
  spec: { containers: [{ name: "app", image: "example.invalid/web:v1" }] },
});
const podRule = {
  apiGroups: [""],
  apiVersions: ["v1"],
  operations: ["CREATE"],
  resources: ["pods"],
};

describe.skipIf(!celCli)("Kyverno v1.20.0 offline comparison", () => {
  const catalog: { name: string; simulator: string; cli: string }[] = [];
  beforeAll(() => validateVersion(celCli!, "1.20.0"));
  afterAll(() => {
    const file = process.env["KYVERNO_PARITY_REPORT"];
    if (file) writeFileSync(file, JSON.stringify(catalog, null, 2) + "\n");
  });

  it.each([
    ["only the status subresource", [{ ...podRule, resources: ["pods/status"] }], [], []],
    ["a different exact API version", [{ ...podRule, apiVersions: ["v9"] }], [], []],
    ["cluster scope", [{ ...podRule, scope: "Cluster" }], [], []],
    [
      "exclude only the status subresource",
      [podRule],
      [{ ...podRule, resources: ["pods/status"] }],
      ["fail"],
    ],
  ] as const)("root CREATE with %s", (_, resources, exclude, expected) => {
    const policy = stringify({
      apiVersion: "policies.kyverno.io/v1",
      kind: "ValidatingPolicy",
      metadata: { name: "scope-probe" },
      spec: {
        validationActions: ["Deny"],
        matchConstraints: {
          matchPolicy: "Exact",
          resourceRules: resources,
          ...(exclude.length ? { excludeResourceRules: exclude } : {}),
        },
        validations: [{ expression: "false", message: "scope probe" }],
      },
    });
    const simulator = offline(policy, labelFixture)[0]!;
    expect(simulator.outcome).toBe(expected.length ? "blocked" : "unmatched");
    expect(
      byResource(apply(celCli!, policy, labelFixture), simulator.id).map((r) => r.result),
    ).toEqual(expected);
  });

  for (const action of ["Deny", "Audit", "Warn"] as const) {
    for (const scope of PARITY_SCOPES) {
      it(`${action}: ${scope.name}`, () => {
        const policy = parityCelPolicy(action, scope.selector);
        const rows = apply(celCli!, policy, PARITY_RESOURCES);
        if (scope.name === "namespace labels supplied in manifest") {
          // `apply -r` alone does not load Namespace labels into its mock lister.
          expect(apply(celCli!, policy, PARITY_RESOURCES, false)).toEqual([]);
        }
        const sim = offline(policy, PARITY_RESOURCES);
        for (const target of PARITY_TARGETS) {
          const selected = target.isPod && scope.selected.some((ns) => ns === target.namespace);
          const expected = selected ? (target.compliant ? "pass" : "fail") : undefined;
          const row = sim.find((r) => r.id === target.id);
          const simulator = row?.results[0]?.status;
          const matches = byResource(rows, target.id)
            .map((r) => r.result)
            .filter((r) => r !== "skip");
          // A CLI failure is not evidence of rejection: it is a rule verdict,
          // not the API server's admission response. Keep actions separate.
          // Compare Warn's failed validation as a predicate, regardless of
          // whether the CLI classifies it as fail or warn in a report.
          catalog.push({
            name: `${action}/${scope.name}/${target.id}`,
            simulator: simulator ?? "unmatched",
            cli: matches.join(",") || "unmatched",
          });
          expect(simulator, target.id).toBe(expected);
          expect(
            matches.map((r) => (r === "warn" ? "fail" : r)),
            target.id,
          ).toEqual(expected ? [expected] : []);
          expect(row?.outcome, target.id).toBe(
            !selected
              ? "unmatched"
              : target.compliant
                ? "passed"
                : { Deny: "blocked", Audit: "audited", Warn: "warned" }[action],
          );
        }
      });
    }
  }

  for (const mode of ["none", "upstream-example"] as const) {
    it(`pinned require-labels demo: ${mode}`, () => {
      const rows = apply(
        celCli!,
        labelsPolicy,
        labelsResources,
        true,
        mode === "upstream-example" ? labelsException : undefined,
      );
      const simulator = runPinnedRequireLabelsDemo(mode);
      expect(simulator).toHaveLength(6);
      for (const pod of simulator) {
        const id = `Pod/${pod.namespace}/${pod.name}`;
        const verdict = pod.outcome === "passed" ? "pass" : "fail";
        const matches = byResource(rows, id).map((row) => row.result);
        catalog.push({
          name: `pinned demo/${mode}/${id}`,
          simulator: pod.outcome,
          cli: matches.join(","),
        });
        expect(pod.outcome, id).not.toBe("unknown");
        expect(matches, id).toEqual([verdict]);
      }
      expect(simulator.filter((r) => r.matchingExceptionChangedOutcome).map((r) => r.name)).toEqual(
        mode === "upstream-example" ? ["exception-labels"] : [],
      );
    });
  }

  for (const fixture of MATRIX.filter((f) => f.name.startsWith("native-policy-"))) {
    it(fixture.name, () => {
      const sim = offline(fixture.policy, fixture.resources)[0]!;
      const rows = byResource(apply(celCli!, fixture.policy, fixture.resources), sim.id);
      // CLI also evaluates an unbound native policy; Kubernetes admission
      // requires a binding. Keep that discrepancy visible instead of treating
      // the CLI predicate as the native API server's actual decision.
      const expected =
        fixture.name === "native-policy-outside-match-constraints-is-unmatched" ? [] : ["fail"];
      catalog.push({
        name: fixture.name,
        simulator: sim.outcome,
        cli: rows.map((r) => r.result).join(",") || "unmatched",
      });
      expect(sim.outcome).toBe(fixture.outcome);
      expect(rows.map((row) => row.result)).toEqual(expected);
    });
  }

  for (const fixture of PACK_MATRIX) {
    it(fixture.name, () => {
      const needsNamespace = fixture.name.includes("/disallow-default-namespace:");
      const pod = parseAllDocuments(fixture.resources)[0]?.toJSON();
      const resources = needsNamespace
        ? fixture.resources.trimEnd() +
          "\n---\n" +
          stringify({
            apiVersion: "v1",
            kind: "Namespace",
            metadata: { name: pod.metadata.namespace },
          })
        : fixture.resources;
      const results = apply(celCli!, fixture.policy, resources);
      const sim = offline(fixture.policy, resources, fixture.context)[0]!;
      if (needsNamespace) {
        const withoutContext = byResource(
          apply(celCli!, fixture.policy, fixture.resources, false),
          sim.id,
        );
        expect(withoutContext.map((r) => r.result)).toEqual(["error"]);
      }
      const cli = byResource(results, sim.id)
        .map((r) => r.result)
        .filter((r) => r !== "skip");
      catalog.push({
        name: fixture.name,
        simulator: sim.outcome,
        cli: cli.join(",") || "unmatched",
      });
      expect(sim.outcome).toBe(fixture.outcome);
      if (cli.includes("fail")) {
        expect(
          sim.outcome,
          "A Kyverno violation must not become a simulator pass or vanish from scope",
        ).not.toMatch(/^(passed|unmatched)$/);
      }
      // Preserve real disagreements in the report. Unknown does not mean pass.
      const intendedCli = fixture.name.endsWith(": violating")
        ? "fail"
        : fixture.outcome === "unmatched"
          ? undefined
          : "pass";
      expect(cli).toEqual(intendedCli ? [intendedCli] : []);
    });
  }
});

describe.skipIf(!legacyCli)("Kyverno v1.19.1 legacy offline comparison", () => {
  beforeAll(() => validateVersion(legacyCli!, "1.19.1"));
  it.each([
    ["team-*", "?*", "pass", "passed"],
    ["=(team-*)", "ops", "fail", "blocked"],
  ] as const)("classic wildcard %s matches real CLI", (key, value, verdict, outcome) => {
    const policy = stringify({
      apiVersion: "kyverno.io/v1",
      kind: "ClusterPolicy",
      metadata: { name: "wildcard-probe" },
      spec: {
        validationFailureAction: "Enforce",
        rules: [
          {
            name: "labels",
            match: { any: [{ resources: { kinds: ["Pod"] } }] },
            validate: {
              message: "label probe",
              pattern: { metadata: { labels: { [key]: value } } },
            },
          },
        ],
      },
    });
    const simulator = offline(policy, labelFixture)[0]!;
    expect(simulator.outcome).toBe(outcome);
    expect(
      byResource(apply(legacyCli!, policy, labelFixture), simulator.id).map((r) => r.result),
    ).toEqual([verdict]);
  });

  it("mutation produces the same object before validation", () => {
    const fixture = MATRIX.find((f) => f.name === "mutate-runs-before-validate")!;
    const sim = offline(fixture.policy, fixture.resources)[0]!;
    expect(sim.mutated).toBe(true);
    expect(sim.outcome).toBe("passed");
    const dir = mkdtempSync(join(tmpdir(), "kyverno-mutation-parity-"));
    try {
      writeFileSync(join(dir, "policy.yaml"), fixture.policy);
      writeFileSync(join(dir, "pod.yaml"), fixture.resources);
      execFileSync(
        legacyCli!,
        ["apply", "policy.yaml", "--resource", "pod.yaml", "-o", "mutated.yaml"],
        {
          cwd: dir,
          timeout: 20000,
          env: { ...process.env, KUBECONFIG: join(dir, "no-cluster.config") },
          stdio: "pipe",
        },
      );
      const objects = (yaml: string) =>
        parseAllDocuments(yaml)
          .map((doc) => doc.toJSON())
          .filter(Boolean);
      expect(objects(readFileSync(join(dir, "mutated.yaml"), "utf8"))).toEqual(
        objects(sim.afterYaml!),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const fixtures = MATRIX.filter((f) =>
    /^(enforce-pattern|audit-reports|literal-deny-condition-(matches-enforce|matches-audit|does-not-match))/.test(
      f.name,
    ),
  );
  for (const fixture of fixtures) {
    it(fixture.name, () => {
      const sim = offline(fixture.policy, fixture.resources, fixture.context)[0]!;
      const rows = apply(legacyCli!, fixture.policy, fixture.resources);
      expect(sim.outcome).toBe(fixture.outcome);
      expect(byResource(rows, sim.id).map((r) => r.result)).toEqual([
        fixture.outcome === "passed" ? "pass" : "fail",
      ]);
    });
  }
});
