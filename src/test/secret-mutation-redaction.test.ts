import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { runEngine } from "@/lib/kyverno/engine";
import type { Obj } from "@/lib/kyverno/types";

const fixtures = {
  dataKey: "FAKE_DATA_KEY",
  extraDataKey: "FAKE_EXTRA_DATA_KEY",
  textKey: "FAKE_STRING_DATA_KEY",
  oldData: "RkFLRV9PTERfREFUQQ==",
  newData: "RkFLRV9ORVdfREFUQQ==",
  oldText: "FAKE_OLD_STRING_DATA",
  newText: "FAKE_NEW_STRING_DATA",
};
const data = { [fixtures.dataKey]: fixtures.newData, [fixtures.extraDataKey]: fixtures.newData };
const stringData = { [fixtures.textKey]: fixtures.newText };

function simulate(kind: string, patch: Obj, initialPayload: Obj, checkPayload = false) {
  const resource = {
    apiVersion: "v1",
    kind,
    metadata: { name: "test-resource", namespace: "test", labels: { team: "old" } },
    ...initialPayload,
  };
  const match = { resources: { kinds: [kind] } };
  const out = runEngine({
    policy: stringify({
      apiVersion: "kyverno.io/v1",
      kind: "ClusterPolicy",
      metadata: { name: "test-mutation" },
      spec: {
        validationFailureAction: "Enforce",
        rules: [
          { name: "mutate", match, mutate: { patchStrategicMerge: patch } },
          ...(checkPayload
            ? [
                {
                  name: "check-written-payload",
                  match,
                  validate: { pattern: { data, stringData } },
                },
              ]
            : []),
        ],
      },
    }),
    resources: stringify(resource),
    context: "",
  });
  if (!out.ok) throw new Error("Unexpected invalid fixture");
  return out.evaluation.resources[0]!;
}

function expectHidden(row: ReturnType<typeof simulate>) {
  const preview = JSON.stringify(row);
  for (const fixture of Object.values(fixtures)) expect(preview).not.toContain(fixture);
  expect(row.beforeYaml).toBeDefined();
  expect(row.afterYaml).toBeDefined();
  expect(row.beforeYaml).not.toMatch(/^(?:data|stringData):/m);
  expect(row.afterYaml).not.toMatch(/^(?:data|stringData):/m);
  expect(row.results[0]?.status).toBe("mutated");
}

describe("Secret mutation result redaction", () => {
  it("redacts old/new payloads and payload keys but preserves metadata change details", () => {
    const row = simulate(
      "Secret",
      { data, stringData, metadata: { labels: { team: "reviewed" } } },
      {
        data: { [fixtures.dataKey]: fixtures.oldData },
        stringData: { [fixtures.textKey]: fixtures.oldText },
      },
      true,
    );
    expectHidden(row);
    expect(row.results[0]?.changes).toEqual([
      "data",
      "stringData",
      'metadata.labels.team: "reviewed"',
    ]);
    expect(row.afterYaml).toContain("team: reviewed");
    expect(row.results[1]?.status).toBe("pass"); // Redaction must not alter simulated objects.
  });

  it("redacts an add-anchor that writes a whole payload map at once", () => {
    const row = simulate("Secret", { "+(data)": data, "+(stringData)": stringData }, {});
    expectHidden(row);
    expect(row.results[0]?.changes).toEqual(["data", "stringData"]);
  });

  it("does not expose the payload when a simulated patch would change Secret kind", () => {
    const row = simulate("Secret", { kind: "ConfigMap", data, stringData }, {});
    expectHidden(row);
    expect(row.afterYaml).toContain("kind: ConfigMap");
  });

  it("redacts previews if the hypothetical result has become a Secret", () => {
    const row = simulate("ConfigMap", { kind: "Secret", data }, { data });
    expectHidden(row);
    expect(row.afterYaml).toContain("kind: Secret");
  });

  it("does not redact ConfigMap data", () => {
    const row = simulate("ConfigMap", { data }, { data: { [fixtures.dataKey]: fixtures.oldData } });
    expect(row.beforeYaml).toContain(fixtures.oldData);
    expect(row.afterYaml).toContain(fixtures.newData);
    expect(row.results[0]?.changes).toEqual([
      `data.${fixtures.dataKey}: "${fixtures.newData}"`,
      `data.${fixtures.extraDataKey}: "${fixtures.newData}"`,
    ]);
  });
});
