import { describe, expect, it } from "vitest";
import { runEngine } from "@/lib/kyverno/engine";
import type { Obj } from "@/lib/kyverno/types";

const c = (securityContext: Obj = {}, more: Obj = {}) => ({
  name: "web",
  image: "example/web:1",
  securityContext,
  ...more,
});
const clean = () => ({
  allowPrivilegeEscalation: false,
  capabilities: { drop: ["ALL"] },
  runAsNonRoot: true,
  seccompProfile: { type: "RuntimeDefault" },
});
const pod = (spec: Obj, metadata: Obj = {}) => ({
  apiVersion: "v1",
  kind: "Pod",
  metadata: { name: "web", ...metadata },
  spec: { containers: [c(clean())], ...spec },
});
function check(
  resource: Obj,
  options: Obj = {},
  action = "Enforce",
  kinds = ["Pod"],
  annotations: Obj = {},
) {
  const out = runEngine({
    context: "",
    resources: JSON.stringify(resource),
    policy: JSON.stringify({
      apiVersion: "kyverno.io/v1",
      kind: "ClusterPolicy",
      metadata: { name: "demo", annotations },
      spec: {
        validationFailureAction: action,
        rules: [
          {
            name: "pss",
            match: { any: [{ resources: { kinds } }] },
            validate: { podSecurity: { level: "baseline", version: "latest", ...options } },
          },
        ],
      },
    }),
  });
  if (!out.ok) throw new Error(JSON.stringify(out.errors));
  return { row: out.evaluation.resources[0]!, complete: out.evaluation.complete };
}
const baseline: [string, Obj, Obj][] = [
  ["Host Namespaces", { hostPID: true }, { hostPID: false }],
  [
    "Privileged Containers",
    { containers: [c({ privileged: true })] },
    { containers: [c({ privileged: false })] },
  ],
  [
    "Capabilities",
    { containers: [c({ capabilities: { add: ["NET_ADMIN"] } })] },
    { containers: [c({ capabilities: { add: ["CHOWN"] } })] },
  ],
  [
    "HostPath Volumes",
    { volumes: [{ name: "v", hostPath: { path: "/x" } }] },
    { volumes: [{ name: "v", emptyDir: {} }] },
  ],
  [
    "Host Ports",
    { containers: [c({}, { ports: [{ containerPort: 80, hostPort: 8080 }] })] },
    { containers: [c({}, { ports: [{ containerPort: 80 }] })] },
  ],
  [
    "AppArmor",
    { securityContext: { appArmorProfile: { type: "Unconfined" } } },
    { securityContext: { appArmorProfile: { type: "RuntimeDefault" } } },
  ],
  [
    "SELinux",
    { securityContext: { seLinuxOptions: { type: "container_engine_t" } } },
    { securityContext: { seLinuxOptions: { type: "container_t" } } },
  ],
  [
    "/proc Mount Type",
    { containers: [c({ procMount: "Unmasked" })] },
    { containers: [c({ procMount: "Default" })] },
  ],
  [
    "Seccomp",
    { securityContext: { seccompProfile: { type: "Unconfined" } } },
    { securityContext: { seccompProfile: { type: "RuntimeDefault" } } },
  ],
  [
    "Sysctls",
    { securityContext: { sysctls: [{ name: "kernel.hostname", value: "x" }] } },
    { securityContext: { sysctls: [{ name: "net.ipv4.tcp_keepalive_time", value: "60" }] } },
  ],
  [
    "HostProcess",
    { securityContext: { windowsOptions: { hostProcess: true } } },
    { securityContext: { windowsOptions: { hostProcess: false } } },
  ],
];
const restricted: [string, Obj, Obj][] = [
  [
    "Volume Types",
    { volumes: [{ name: "n", nfs: { server: "demo", path: "/x" } }] },
    { volumes: [{ name: "n", emptyDir: {} }] },
  ],
  [
    "Privilege Escalation",
    { containers: [c({ ...clean(), allowPrivilegeEscalation: true })] },
    { containers: [c(clean())] },
  ],
  [
    "Running as Non-root",
    { containers: [c({ ...clean(), runAsNonRoot: false })] },
    { securityContext: { runAsNonRoot: true } },
  ],
  [
    "Running as Non-root user",
    { securityContext: { runAsUser: 0 } },
    { securityContext: { runAsUser: 1000 } },
  ],
  [
    "Capabilities",
    { containers: [c({ ...clean(), capabilities: { drop: ["NET_RAW"] } })] },
    { containers: [c({ ...clean(), capabilities: { drop: ["ALL"], add: ["NET_BIND_SERVICE"] } })] },
  ],
  [
    "Seccomp",
    { containers: [c({ ...clean(), seccompProfile: undefined })] },
    {
      securityContext: { seccompProfile: { type: "Localhost", localhostProfile: "p" } },
      containers: [c({ ...clean(), seccompProfile: undefined })],
    },
  ],
];
describe("pinned pod security matrix", () => {
  for (const [level, rows] of [
    ["baseline", baseline],
    ["restricted", restricted],
  ] as const) {
    for (const [control, bad, good] of rows) {
      it(level + " checks " + control, () => {
        const { row, complete } = check(pod(bad), { level });
        expect(row.outcome).toBe("blocked");
        expect(complete).toBe(true);
        expect(row.results[0]?.message.en).toContain(control);
        expect(row.results[0]?.message.vi).toContain(control);
        expect(check(pod(good), { level }).row.outcome).toBe("passed");
      });
    }
  }
  it("does not lose baseline controls in restricted", () =>
    expect(check(pod({ hostNetwork: true }), { level: "restricted" }).row.outcome).toBe("blocked"));
  it("evaluates init and debug containers", () => {
    for (const key of ["initContainers", "ephemeralContainers"])
      expect(
        check(pod({ [key]: [{ ...c({ privileged: true }), name: "helper" }] })).row.outcome,
      ).toBe("blocked");
  });
  it("evaluates pod template annotations", () => {
    const p = pod(
      {},
      { annotations: { "container.apparmor.security.beta.kubernetes.io/web": "unconfined" } },
    );
    expect(
      check({
        apiVersion: "apps/v1",
        kind: "Deployment",
        metadata: { name: "web" },
        spec: { template: { metadata: p.metadata, spec: p.spec } },
      }).row.outcome,
    ).toBe("blocked");
  });
  it("reports invalid or unsupported input as unknown", () => {
    for (const [o, r] of [
      [{ version: "v1.33" }, pod({})],
      [{ level: "privileged" }, pod({})],
      [{ exclude: [{ controlName: "typo" }] }, pod({})],
      [{}, pod({ os: { name: "plan9" } })],
      [{}, pod({ containers: [] })],
      [{}, pod({ securityContext: "bad" })],
      [{}, pod({ initContainers: "bad" })],
      [{}, pod({ hostUsers: false })],
      [{}, pod({ volumes: [{ name: "bad", newVolumeKind: {} }] })],
    ] as const) {
      const e = check(r, o);
      expect(e.row.outcome).toBe("unknown");
      expect(e.complete).toBe(false);
    }
  });
  it("does not use Linux-only restricted requirements on Windows", () => {
    expect(
      check(pod({ os: { name: "windows" }, containers: [c({ runAsNonRoot: true })] }), {
        level: "restricted",
      }).row.outcome,
    ).toBe("passed");
  });
  it("allows a precise host namespace exemption, not another namespace field", () => {
    const options = {
      exclude: [
        { controlName: "Host Namespaces", restrictedField: "spec.hostIPC", values: ["true"] },
      ],
    };
    expect(check(pod({ hostIPC: true }), options).row.outcome).toBe("passed");
    expect(check(pod({ hostIPC: true, hostPID: true }), options).row.outcome).toBe("blocked");
  });
  it("only exempts the matching privileged container image", () => {
    const options = {
      exclude: [
        {
          controlName: "Privileged Containers",
          images: ["example/*"],
          restrictedField: "spec.containers[*].securityContext.privileged",
          values: ["true"],
        },
      ],
    };
    expect(check(pod({ containers: [c({ privileged: true })] }), options).row.outcome).toBe(
      "passed",
    );
    expect(
      check(
        pod({
          containers: [
            c({ privileged: true }),
            { ...c({ privileged: true }), name: "other", image: "other/app" },
          ],
        }),
        options,
      ).row.outcome,
    ).toBe("blocked");
  });
  it("respects Audit without claiming node enforcement", () =>
    expect(check(pod({ hostPID: true }), {}, "Audit").row.outcome).toBe("audited"));
});

describe("field-specific exemptions use pinned control names, field, value and image scope", () => {
  const fixtures: [string, Obj, string, string[] | undefined, boolean, boolean?][] = [
    [
      "Host Ports",
      { containers: [c({}, { ports: [{ containerPort: 80, hostPort: 8080 }] })] },
      "spec.containers[*].ports[*].hostPort",
      ["8080"],
      true,
    ],
    [
      "/proc Mount Type",
      { containers: [c({ procMount: "Unmasked" })] },
      "spec.containers[*].securityContext.procMount",
      ["Unmasked"],
      true,
    ],
    [
      "HostPath Volumes",
      { volumes: [{ name: "v", hostPath: { path: "/logs" } }] },
      "spec.volumes[*].hostPath",
      ["/logs"],
      false,
    ],
    [
      "Sysctls",
      { securityContext: { sysctls: [{ name: "kernel.hostname", value: "x" }] } },
      "spec.securityContext.sysctls[*].name",
      ["kernel.hostname"],
      false,
    ],
    [
      "SELinux",
      { securityContext: { seLinuxOptions: { role: "custom_r" } } },
      "spec.securityContext.seLinuxOptions.role",
      ["custom_r"],
      false,
    ],
    [
      "HostProcess",
      { containers: [c({ windowsOptions: { hostProcess: true } })] },
      "spec.containers[*].securityContext.windowsOptions.hostProcess",
      ["true"],
      true,
    ],
    [
      "AppArmor",
      { securityContext: { appArmorProfile: { type: "Unconfined" } } },
      "spec.securityContext.appArmorProfile.type",
      ["Unconfined"],
      false,
    ],
    [
      "Seccomp",
      { securityContext: { seccompProfile: { type: "Unconfined" } } },
      "spec.securityContext.seccompProfile.type",
      ["Unconfined"],
      false,
    ],
    [
      "Running as Non-root user",
      { securityContext: { runAsUser: 0 } },
      "spec.securityContext.runAsUser",
      ["0"],
      false,
      true,
    ],
    [
      "Running as Non-root",
      { containers: [c({ ...clean(), runAsNonRoot: false })] },
      "spec.containers[*].securityContext.runAsNonRoot",
      ["false"],
      true,
      true,
    ],
    [
      "Privilege Escalation",
      { containers: [c({ ...clean(), allowPrivilegeEscalation: true })] },
      "spec.containers[*].securityContext.allowPrivilegeEscalation",
      ["true"],
      true,
      true,
    ],
    [
      "Volume Types",
      { volumes: [{ name: "v", nfs: { path: "/x", server: "demo" } }] },
      "spec.volumes[*].nfs",
      undefined,
      false,
      true,
    ],
    [
      "Capabilities",
      { containers: [c({ capabilities: { add: ["SYS_ADMIN", "NET_ADMIN"] } })] },
      "spec.containers[*].securityContext.capabilities.add",
      ["SYS_ADMIN", "NET_ADMIN"],
      true,
    ],
  ];
  for (const [controlName, spec, restrictedField, values, byImage, restricted] of fixtures)
    it(controlName, () => {
      const base = {
        controlName,
        ...(values ? { restrictedField } : {}),
        ...(byImage ? { images: ["example/*"] } : {}),
      };
      const options = { level: restricted ? "restricted" : "baseline" };
      expect(
        check(pod(spec), { ...options, exclude: [{ ...base, ...(values ? { values } : {}) }] }).row
          .outcome,
      ).toBe("passed");
      if (values)
        expect(
          check(pod(spec), { ...options, exclude: [{ ...base, values: ["different"] }] }).row
            .outcome,
        ).toBe("blocked");
    });
  it("does not grant a whole container's capabilities from one allowed value", () => {
    expect(
      check(pod({ containers: [c({ capabilities: { add: ["NET_ADMIN", "SYS_ADMIN"] } })] }), {
        exclude: [
          {
            controlName: "Capabilities",
            images: ["*"],
            restrictedField: "spec.containers[*].securityContext.capabilities.add",
            values: ["NET_ADMIN"],
          },
        ],
      }).row.outcome,
    ).toBe("blocked");
  });
});

describe("conservative exclusion boundaries", () => {
  it.each([
    { controlName: "Volume Types", restrictedField: "spec.volumes[*].nfs" },
    { controlName: "AppArmor", images: ["*"] },
    { controlName: "Privileged Containers", images: ["*"], values: ["true"] },
    { controlName: "Sysctls", images: ["*"] },
    {
      controlName: "Seccomp",
      restrictedField: "spec.securityContext.seccompProfile.typ",
      values: ["Unconfined"],
    },
    { controlName: "Running as Non-root" },
  ])("never accepts malformed/unsupported scopes", (e) => {
    const r = check(pod({}), { level: "restricted", exclude: [e] });
    expect(r.row.outcome).toBe("unknown");
    expect(r.complete).toBe(false);
  });
  it("does not infer a value for a missing required field", () => {
    const r = check(pod({ containers: [c({ ...clean(), capabilities: {} })] }), {
      level: "restricted",
      exclude: [
        {
          controlName: "Capabilities",
          images: ["*"],
          restrictedField: "spec.containers[*].securityContext.capabilities.drop",
          values: ["NET_RAW"],
        },
      ],
    });
    expect(r.row.outcome).toBe("unknown");
  });
  it("does not guess which repeated hostPort a scoped value exemption removed", () => {
    const r = check(
      pod({
        containers: [
          c(
            {},
            {
              ports: [
                { containerPort: 80, hostPort: 8000 },
                { containerPort: 81, hostPort: 8100 },
              ],
            },
          ),
        ],
      }),
      {
        exclude: [
          {
            controlName: "Host Ports",
            images: ["*"],
            restrictedField: "spec.containers[*].ports[*].hostPort",
            values: ["8000"],
          },
        ],
      },
    );
    expect(r.row.outcome).toBe("unknown");
  });
  it("requires explicit values when selecting a restrictedField", () => {
    expect(
      check(pod({ hostPID: true }), {
        exclude: [{ controlName: "Host Namespaces", restrictedField: "spec.hostPID" }],
      }).row.outcome,
    ).toBe("unknown");
  });
});

describe("PSS controller projection", () => {
  const tpl = { metadata: { name: "work" }, spec: { hostIPC: true, containers: [c(clean())] } };
  it("uses an explicitly matched CronJob's job template", () =>
    expect(
      check(
        {
          kind: "CronJob",
          apiVersion: "batch/v1",
          metadata: { name: "cron" },
          spec: { jobTemplate: { spec: { template: tpl } } },
        },
        {},
        "Enforce",
        ["CronJob"],
      ).row.outcome,
    ).toBe("blocked"));
  it("does not treat a custom resource with kind Deployment as apps/v1", () =>
    expect(
      check({
        kind: "Deployment",
        apiVersion: "example.dev/v1",
        metadata: { name: "custom" },
        spec: { template: tpl },
      }).row.outcome,
    ).toBe("unknown"));
  it("leaves controllers outside the autogen annotation selection out of scope", () =>
    expect(
      check(
        {
          kind: "Deployment",
          apiVersion: "apps/v1",
          metadata: { name: "deploy" },
          spec: { template: tpl },
        },
        {},
        "Enforce",
        ["Pod"],
        { "pod-policies.kyverno.io/autogen-controllers": "Job" },
      ).row.outcome,
    ).toBe("unmatched"));
  it("never confuses Pod and container exemptions", () => {
    const resource = pod({
      securityContext: { seLinuxOptions: { role: "custom_r" } },
      containers: [c({ seLinuxOptions: { role: "custom_r" } })],
    });
    expect(
      check(resource, { exclude: [{ controlName: "SELinux", images: ["*"] }] }).row.outcome,
    ).toBe("blocked");
    expect(check(resource, { exclude: [{ controlName: "SELinux" }] }).row.outcome).toBe("blocked");
  });
});
