import { isObj } from "./pattern";
import type { L, Obj, RuleResult } from "./types";

type Result = { status: "pass" | "fail" | "error"; message: L; evidence?: NonNullable<RuleResult["evidence"]> };
type Finding = {
  control: string;
  field: string;
  value: string | string[] | undefined;
  image: string | undefined;
};
const containerLists = ["containers", "initContainers", "ephemeralContainers"];
const profileTypes = ["RuntimeDefault", "Localhost"];
const caps = new Set(
  "AUDIT_WRITE CHOWN DAC_OVERRIDE FOWNER FSETID KILL MKNOD NET_BIND_SERVICE SETFCAP SETGID SETPCAP SETUID SYS_CHROOT".split(
    " ",
  ),
);
const sysctls = new Set(
  "kernel.shm_rmid_forced net.ipv4.ip_local_port_range net.ipv4.tcp_syncookies net.ipv4.ping_group_range net.ipv4.ip_unprivileged_port_start net.ipv4.ip_local_reserved_ports net.ipv4.tcp_keepalive_time net.ipv4.tcp_fin_timeout net.ipv4.tcp_keepalive_intvl net.ipv4.tcp_keepalive_probes".split(
    " ",
  ),
);
const restrictedVolumes = new Set(
  "configMap csi downwardAPI emptyDir ephemeral persistentVolumeClaim projected secret".split(" "),
);
const volumeTypes = new Set([
  ...restrictedVolumes,
  ..."hostPath gcePersistentDisk awsElasticBlockStore gitRepo nfs iscsi glusterfs rbd flexVolume cinder cephfs flocker fc azureFile vsphereVolume quobyte azureDisk photonPersistentDisk portworxVolume scaleIO storageos".split(
    " ",
  ),
]);
const hostFields = ["hostNetwork", "hostIPC", "hostPID"];
const notSimulated = (detail: string): Result => ({
  status: "error",
  message: {
    vi: "Chưa mô phỏng được validate.podSecurity: " + detail + ".",
    en: "Not simulated: validate.podSecurity: " + detail + ".",
  },
});
class Unsupported extends Error {}
function unsupported(detail: string): never {
  throw new Unsupported(detail);
}
function record(v: unknown, path: string): Obj {
  return isObj(v) ? v : unsupported(path);
}
function optRecord(o: Obj, k: string): Obj {
  return o[k] === undefined ? {} : record(o[k], k);
}
function arr(o: Obj, k: string): unknown[] {
  return o[k] === undefined ? [] : Array.isArray(o[k]) ? o[k] : unsupported(k);
}
function str(v: unknown, path: string): string {
  return typeof v === "string" ? v : unsupported(path);
}
function optStr(o: Obj, k: string) {
  return o[k] === undefined ? undefined : str(o[k], k);
}
function bool(o: Obj, k: string) {
  const v = o[k];
  return v === undefined || typeof v === "boolean" ? v : unsupported(k);
}
function int(o: Obj, k: string) {
  const v = o[k];
  return v === undefined
    ? undefined
    : typeof v === "number" && Number.isSafeInteger(v)
      ? v
      : unsupported(k);
}
function only(o: Obj, keys: string[], path: string) {
  for (const k of Object.keys(o)) if (!keys.includes(k)) unsupported(path + "." + k);
}
function wildcard(pattern: string, value: string): boolean {
  const [a, b] = pattern.split("*");
  return b === undefined
    ? pattern === value
    : value.startsWith(a!) && value.endsWith(b) && value.length >= a!.length + b.length;
}
// Kyverno v1.13.4 evaluates pod-level and matching-image exclusions separately.
// These paths mirror the pinned fork's field.Error paths, not today's PSS website.
const podPath = (s: string) => "spec.securityContext." + s;
const cPaths = (s: string) => containerLists.map((k) => "spec." + k + "[*]." + s);
const contexts = (s: string) => [podPath(s), ...cPaths("securityContext." + s)];
const exclusionFields: Record<string, string[]> = {
  "Host Namespaces": hostFields.map((k) => "spec." + k),
  "Privileged Containers": cPaths("securityContext.privileged"),
  HostProcess: contexts("windowsOptions.hostProcess"),
  "HostPath Volumes": ["spec.volumes[*].hostPath"],
  "Host Ports": cPaths("ports[*].hostPort"),
  Capabilities: [
    ...cPaths("securityContext.capabilities.add"),
    ...cPaths("securityContext.capabilities.drop"),
  ],
  "/proc Mount Type": cPaths("securityContext.procMount"),
  AppArmor: contexts("appArmorProfile.type"),
  SELinux: ["type", "user", "role"].flatMap((k) => contexts("seLinuxOptions." + k)),
  Seccomp: contexts("seccompProfile.type"),
  Sysctls: [podPath("sysctls[*].name")],
  "Volume Types": [...volumeTypes]
    .filter((k) => !restrictedVolumes.has(k))
    .map((k) => "spec.volumes[*]." + k),
  "Running as Non-root": contexts("runAsNonRoot"),
  "Running as Non-root user": contexts("runAsUser"),
  "Privilege Escalation": cPaths("securityContext.allowPrivilegeEscalation"),
};
const containerField = (p: string) =>
  containerLists.some((k) => p.startsWith("spec." + k + "[*]."));
function exemptions(options: Obj): (f: Finding) => boolean {
  const entries = arr(options, "exclude").map((raw) => {
    const e = record(raw, "exclude[]");
    only(e, ["controlName", "images", "restrictedField", "values"], "exclude");
    const control = str(e["controlName"], "exclude.controlName");
    if (!Object.hasOwn(exclusionFields, control)) unsupported("exclude.controlName: " + control);
    const fields = exclusionFields[control]!;
    const field = optStr(e, "restrictedField");
    if (field !== undefined && !fields.includes(field)) unsupported("exclude.restrictedField");
    const patterns = (key: string) =>
      arr(e, key).map((x) => {
        const p = str(x, key);
        if (!p || p.includes("?") || p.includes("{{") || p.split("*").length > 2)
          unsupported("exclude." + key);
        return p;
      });
    const images = patterns("images"),
      values = patterns("values");
    const thisScope = fields.filter((p) => containerField(p) === Boolean(images.length));
    if (!thisScope.length || (field && !thisScope.includes(field)))
      unsupported("exclude.images/restrictedField: " + control);
    if (Boolean(values.length) !== Boolean(field))
      unsupported("exclude.restrictedField and values must be supplied together");
    if (control === "AppArmor" && images.length) unsupported("exclude.images: AppArmor");
    if (
      options["level"] === "baseline" &&
      [
        "Running as Non-root",
        "Running as Non-root user",
        "Volume Types",
        "Privilege Escalation",
      ].includes(control)
    )
      unsupported("exclude.controlName outside baseline: " + control);

    // Upstream uses a synthetic container to evaluate no-image exclusions. For
    // required/inherited restricted fields only simulate explicitly scoped pod exclusions.
    if (
      !images.length &&
      !field &&
      options["level"] === "restricted" &&
      ["Seccomp", "Running as Non-root"].includes(control)
    )
      unsupported("exclude.restrictedField: " + control);
    return (f: Finding) => {
      if (
        f.control !== control ||
        Boolean(f.image) !== Boolean(images.length) ||
        (field && f.field !== field)
      )
        return false;
      if (f.image !== undefined && !images.some((p) => wildcard(p, f.image!))) return false;
      if (!values.length) return true;
      if (f.value === undefined)
        unsupported("exclude.values on required or valueless field: " + f.field);
      const bad = Array.isArray(f.value) ? f.value : [f.value];
      return bad.every((v) => values.some((p) => wildcard(p, v)));
    };
  });
  return (f) => entries.some((match) => match(f));
}
function evaluate(policy: unknown, pod: Obj): Result {
  const options = record(policy, "policy");
  only(options, ["level", "version", "exclude"], "podSecurity");
  const { level, version } = options;
  if (level !== "baseline" && level !== "restricted") unsupported("level");
  if (version !== undefined && version !== "" && version !== "latest")
    unsupported("version: " + String(version));
  const restricted = level === "restricted",
    exempt = exemptions(options);
  if (pod["kind"] !== "Pod" || pod["apiVersion"] !== "v1") unsupported("core/v1 Pod");
  const spec = record(pod["spec"], "spec"),
    meta = record(pod["metadata"], "metadata"),
    podSC = optRecord(spec, "securityContext");
  const os =
    spec["os"] === undefined ? "linux" : str(record(spec["os"], "spec.os")["name"], "spec.os.name");
  if (os !== "linux" && os !== "windows") unsupported("spec.os.name");
  if (bool(spec, "hostUsers") === false) unsupported("spec.hostUsers: false");
  const findings: Finding[] = [];
  const add = (control: string, field: string, value?: string | string[], image?: string) => {
    findings.push({ control, field, value, image });
  };
  for (const k of hostFields) if (bool(spec, k)) add("Host Namespaces", "spec." + k, "true");
  for (const [key, val] of Object.entries(optRecord(meta, "annotations"))) {
    const v = str(val, "metadata.annotations");
    if (
      key.startsWith("container.apparmor.security.beta.kubernetes.io/") &&
      v !== "" &&
      v !== "runtime/default" &&
      !v.startsWith("localhost/")
    )
      add("AppArmor", "metadata.annotations." + key);
  }
  for (const item of arr(spec, "volumes")) {
    const v = record(item, "volume"),
      types = Object.keys(v).filter((k) => k !== "name");
    const type = types[0];
    if (types.length !== 1 || !type || !volumeTypes.has(type) || !isObj(v[type]))
      unsupported("spec.volumes[].volumeSource");
    if (type === "hostPath")
      add(
        "HostPath Volumes",
        "spec.volumes[*].hostPath",
        str(record(v[type], "hostPath")["path"], "hostPath.path"),
      );
    if (restricted && !restrictedVolumes.has(type)) add("Volume Types", "spec.volumes[*]." + type);
  }
  for (const item of arr(podSC, "sysctls")) {
    const s = record(item, "sysctl");
    if (!sysctls.has(str(s["name"], "sysctl.name")))
      add("Sysctls", "spec.securityContext.sysctls[*].name", str(s["name"], "sysctl.name"));
  }
  function context(sc: Obj, path: string, image?: string) {
    if (bool(optRecord(sc, "windowsOptions"), "hostProcess"))
      add("HostProcess", path + ".windowsOptions.hostProcess", "true", image);
    const se = optRecord(sc, "seLinuxOptions");
    for (const k of ["type", "user", "role"]) {
      const value = optStr(se, k);
      if (
        value &&
        (k !== "type" || !["container_t", "container_init_t", "container_kvm_t"].includes(value))
      )
        add("SELinux", path + ".seLinuxOptions." + k, value, image);
    }
    for (const [field, control] of [
      ["appArmorProfile", "AppArmor"],
      ["seccompProfile", "Seccomp"],
    ] as const) {
      if (sc[field] !== undefined) {
        const p = record(sc[field], field);
        if (!profileTypes.includes(str(p["type"], field + ".type")))
          add(control, path + "." + field + ".type", str(p["type"], field + ".type"), image);
      }
    }
    if (restricted && int(sc, "runAsUser") === 0)
      add("Running as Non-root user", path + ".runAsUser", "0", image);
    if (restricted && bool(sc, "runAsNonRoot") === false)
      add("Running as Non-root", path + ".runAsNonRoot", "false", image);
  }
  context(podSC, "spec.securityContext");
  if (!arr(spec, "containers").length) unsupported("spec.containers");
  const names = new Set<string>();
  for (const list of containerLists) {
    const path = "spec." + list + "[*]";
    for (const raw of arr(spec, list)) {
      const c = record(raw, path),
        name = str(c["name"], path + ".name"),
        image = str(c["image"], path + ".image");
      if (!name || !image || names.has(name)) unsupported(path + ".name/image");
      names.add(name);
      const sc = optRecord(c, "securityContext"),
        scPath = path + ".securityContext";
      context(sc, scPath, image);
      if (bool(sc, "privileged"))
        add("Privileged Containers", scPath + ".privileged", "true", image);
      for (const p of arr(c, "ports")) {
        const port = int(record(p, "port"), "hostPort");
        if (port !== undefined && port !== 0)
          add("Host Ports", path + ".ports[*].hostPort", String(port), image);
      }
      const proc = optStr(sc, "procMount");
      if (proc !== undefined && proc !== "Default")
        add("/proc Mount Type", scPath + ".procMount", proc, image);
      const cap = optRecord(sc, "capabilities"),
        extra = arr(cap, "add").map((x) => str(x, "capabilities.add")),
        drop = arr(cap, "drop").map((x) => str(x, "capabilities.drop"));
      if (extra.some((s) => !caps.has(s)))
        add(
          "Capabilities",
          scPath + ".capabilities.add",
          extra.filter((s) => !caps.has(s)),
          image,
        );
      if (restricted) {
        if (sc["runAsNonRoot"] === undefined && podSC["runAsNonRoot"] !== true)
          add("Running as Non-root", scPath + ".runAsNonRoot", undefined, image);
        if (os !== "windows") {
          if (bool(sc, "allowPrivilegeEscalation") !== false)
            add(
              "Privilege Escalation",
              scPath + ".allowPrivilegeEscalation",
              sc["allowPrivilegeEscalation"] === true
                ? "true"
                : c["securityContext"] === undefined
                  ? undefined
                  : "nil",
              image,
            );
          if (!drop.includes("ALL"))
            add(
              "Capabilities",
              scPath + ".capabilities.drop",
              drop.length ? drop : undefined,
              image,
            );
          if (extra.some((s) => s !== "NET_BIND_SERVICE"))
            add(
              "Capabilities",
              scPath + ".capabilities.add",
              extra.filter((s) => s !== "NET_BIND_SERVICE"),
              image,
            );
          if (
            sc["seccompProfile"] === undefined &&
            (podSC["seccompProfile"] === undefined ||
              !profileTypes.includes(
                str(
                  record(podSC["seccompProfile"], "seccompProfile")["type"],
                  "seccompProfile.type",
                ),
              ))
          )
            add("Seccomp", scPath + ".seccompProfile.type", undefined, image);
        }
      }
    }
  }
  // Pinned field-error matching normalizes array indices. Avoid claiming exact
  // value-scoped exclusions where multiple entries can map to that same path.
  if (
    arr(options, "exclude").some(
      (e) =>
        isObj(e) &&
        Array.isArray(e["values"]) &&
        e["values"].length &&
        typeof e["restrictedField"] === "string" &&
        /volumes|ports|sysctls/.test(e["restrictedField"] as string),
    )
  ) {
    const seen = new Set<string>();
    for (const f of findings.filter((f) => /volumes|ports|sysctls/.test(f.field))) {
      const k = JSON.stringify([f.control, f.field, f.image]);
      if (seen.has(k)) unsupported("exclude.values on repeated array field: " + f.field);
      seen.add(k);
    }
  }
  const failed = findings.filter((f) => !exempt(f));
  if (!failed.length)
    return {
      status: "pass",
      message: {
        vi: "Đạt các kiểm tra PSS (" + level + ").",
        en: "Passed PSS checks (" + level + ").",
      },
    };
  const detail = [...new Set(failed.map((f) => f.control + " (" + f.field + ")"))].join("; ");
  return {
    status: "fail",
    evidence: { kind: "podSecurity", findings: failed.map(({ control, field }) => ({ control, field })) },
    message: {
      vi: "Vi phạm kiểm soát PSS: " + detail + ".",
      en: "Failed PSS controls: " + detail + ".",
    },
  };
}
export function evaluatePodSecurity(policy: unknown, pod: Obj, engine = "Kyverno validate.podSecurity"): Result {
  try {
    return evaluate(policy, pod);
  } catch (e) {
    if (e instanceof Unsupported) {
      if (engine === "Kyverno validate.podSecurity") return notSimulated(e.message);
      return { status: "error", message: { vi: `Chưa mô phỏng được ${engine}: ${e.message}.`, en: `Not simulated: ${engine}: ${e.message}.` } };
    }
    throw e;
  }
}
