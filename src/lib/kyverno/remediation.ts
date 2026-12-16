import { CONTROLLERS } from "./engine-shared";
import type { L, ResourceResult, RuleResult } from "./types";

export interface RemediationHint {
  id: string;
  title: L;
  summary: L;
  yamlSnippet: string;
  pathHint?: string;
}

const l = (vi: string, en: string): L => ({ vi, en });

function podSpecPrefix(resource: ResourceResult): string {
  if (resource.kind === "CronJob") return "spec.jobTemplate.spec.template.spec";
  if (resource.viaTemplate || CONTROLLERS.includes(resource.kind)) return "spec.template.spec";
  return "spec";
}

function indentLines(lines: readonly string[], spaces: number): string {
  const pad = " ".repeat(spaces);
  return lines.map((line) => `${pad}${line}`).join("\n");
}

function wrapUnderSpec(prefix: string, innerLines: string[]): string {
  if (prefix === "spec.jobTemplate.spec.template.spec") {
    return [
      "spec:",
      "  jobTemplate:",
      "    spec:",
      "      template:",
      "        spec:",
      indentLines(innerLines, 10),
    ].join("\n");
  }
  if (prefix === "spec.template.spec") {
    return [
      "spec:",
      "  template:",
      "    spec:",
      indentLines(innerLines, 6),
    ].join("\n");
  }
  return ["spec:", indentLines(innerLines, 2)].join("\n");
}

function containerSecuritySnippet(prefix: string, containerFields: string[]): string {
  return wrapUnderSpec(prefix, [
    "containers:",
    "  - name: <container-name>",
    "    securityContext:",
    indentLines(containerFields, 6),
  ]);
}

function isSensitiveSecretPath(path: string | null | undefined): boolean {
  return Boolean(path && /(^|\.)(data|stringData)(\.|$)/.test(path));
}

function hintForPodSecurityControl(control: string, prefix: string): RemediationHint | null {
  switch (control) {
    case "Privileged Containers":
      return {
        id: "pss-privileged",
        title: l("Tắt chế độ privileged cho container", "Disable privileged container mode"),
        summary: l(
          "Đặt privileged: false trên từng container thay vì chạy với quyền hạt nhân đầy đủ.",
          "Set privileged: false on each container so it does not run with full host privileges.",
        ),
        yamlSnippet: containerSecuritySnippet(prefix, ["privileged: false"]),
        pathHint: `${prefix}.containers[*].securityContext.privileged`,
      };
    case "Privilege Escalation":
      return {
        id: "pss-allow-priv-esc",
        title: l("Chặn leo thang đặc quyền", "Disallow privilege escalation"),
        summary: l(
          "Restricted Pod Security yêu cầu allowPrivilegeEscalation: false cho mọi container.",
          "Restricted Pod Security requires allowPrivilegeEscalation: false on every container.",
        ),
        yamlSnippet: containerSecuritySnippet(prefix, ["allowPrivilegeEscalation: false"]),
        pathHint: `${prefix}.containers[*].securityContext.allowPrivilegeEscalation`,
      };
    case "Running as Non-root":
    case "Running as Non-root user":
      return {
        id: "pss-non-root",
        title: l("Chạy bằng user không phải root", "Require non-root execution"),
        summary: l(
          "Đặt runAsNonRoot: true (và runAsUser > 0 nếu chỉ định UID) ở cấp Pod hoặc container.",
          "Set runAsNonRoot: true (and a non-zero runAsUser when set) at pod or container securityContext.",
        ),
        yamlSnippet: wrapUnderSpec(prefix, [
          "securityContext:",
          "  runAsNonRoot: true",
          ...(control === "Running as Non-root user" ? ["  runAsUser: 1000"] : []),
        ]),
        pathHint: `${prefix}.securityContext.runAsNonRoot`,
      };
    case "Capabilities":
      return {
        id: "pss-capabilities",
        title: l("Bỏ toàn bộ Linux capabilities", "Drop disallowed Linux capabilities"),
        summary: l(
          "Loại bỏ capabilities thừa và chỉ giữ lại các capability tối thiểu được phép.",
          "Drop ALL capabilities on containers and add back only explicitly allowed capabilities.",
        ),
        yamlSnippet: containerSecuritySnippet(prefix, ["capabilities:", "  drop:", "    - ALL"]),
        pathHint: `${prefix}.containers[*].securityContext.capabilities.drop`,
      };
    case "Seccomp":
      return {
        id: "pss-seccomp",
        title: l("Bật seccompProfile RuntimeDefault", "Set RuntimeDefault seccomp profile"),
        summary: l(
          "Khai báo seccompProfile.type: RuntimeDefault hoặc Localhost ở Pod hoặc container.",
          "Configure seccompProfile.type as RuntimeDefault or Localhost at pod or container level.",
        ),
        yamlSnippet: wrapUnderSpec(prefix, [
          "securityContext:",
          "  seccompProfile:",
          "    type: RuntimeDefault",
        ]),
        pathHint: `${prefix}.securityContext.seccompProfile.type`,
      };
    case "Host Namespaces":
      return {
        id: "pss-host-namespaces",
        title: l("Tách khỏi namespace của host", "Disable host namespaces"),
        summary: l(
          "Không chia sẻ hostNetwork, hostIPC hoặc hostPID với node.",
          "Disable hostNetwork, hostIPC, and hostPID so the workload is isolated from the node.",
        ),
        yamlSnippet: wrapUnderSpec(prefix, [
          "hostNetwork: false",
          "hostIPC: false",
          "hostPID: false",
        ]),
        pathHint: prefix,
      };
    case "HostPath Volumes":
    case "Volume Types":
      return {
        id: "pss-volumes",
        title: l("Dùng volume chuẩn thay vì hostPath", "Use safe volume types instead of hostPath"),
        summary: l(
          "Thay thế volume gắn trực tiếp node bằng emptyDir, configMap, secret hoặc persistentVolumeClaim.",
          "Replace hostPath or restricted volumes with emptyDir, configMap, secret, or persistentVolumeClaim.",
        ),
        yamlSnippet: wrapUnderSpec(prefix, [
          "volumes:",
          "  - name: workdir",
          "    emptyDir: {}",
        ]),
        pathHint: `${prefix}.volumes`,
      };
    case "Host Ports":
      return {
        id: "pss-host-ports",
        title: l("Xóa hostPort trên container", "Remove container hostPort"),
        summary: l(
          "Chỉ khai báo containerPort và expose dịch vụ qua Service thay vì mở cổng trên host.",
          "Keep containerPort only and expose traffic via a Kubernetes Service instead of hostPort.",
        ),
        yamlSnippet: wrapUnderSpec(prefix, [
          "containers:",
          "  - name: <container-name>",
          "    ports:",
          "      - containerPort: 8080",
        ]),
        pathHint: `${prefix}.containers[*].ports`,
      };
    case "HostProcess":
      return {
        id: "pss-host-process",
        title: l("Tắt Windows HostProcess", "Disable Windows HostProcess"),
        summary: l(
          "Đảm bảo windowsOptions.hostProcess không bật để tránh chạy với quyền quản trị node.",
          "Ensure windowsOptions.hostProcess is false or omitted.",
        ),
        yamlSnippet: wrapUnderSpec(prefix, [
          "securityContext:",
          "  windowsOptions:",
          "    hostProcess: false",
        ]),
        pathHint: `${prefix}.securityContext.windowsOptions.hostProcess`,
      };
    case "/proc Mount Type":
      return {
        id: "pss-proc-mount",
        title: l("Giữ procMount mặc định", "Use Default procMount"),
        summary: l(
          "Xóa procMount: Unmasked hoặc đặt rõ procMount: Default.",
          "Remove procMount: Unmasked or explicitly set procMount: Default.",
        ),
        yamlSnippet: containerSecuritySnippet(prefix, ["procMount: Default"]),
        pathHint: `${prefix}.containers[*].securityContext.procMount`,
      };
    default:
      return null;
  }
}

function extractLabelKeyHint(text: string): string {
  const bracketMatch = /'([a-zA-Z0-9._/-]+)'\s+in\s+object\.metadata\.labels/.exec(text);
  if (bracketMatch?.[1]) return bracketMatch[1];
  const patternMatch = /metadata\.labels\.([a-zA-Z0-9._/-]+)/.exec(text);
  if (patternMatch?.[1]) return patternMatch[1];
  return "team";
}

function hintForPatternOrCel(resource: ResourceResult, rule: RuleResult, text: string, path?: string | null): RemediationHint | null {
  if (resource.kind === "Secret" && isSensitiveSecretPath(path)) return null;
  const prefix = podSpecPrefix(resource);
  const specific = `${path ?? ""} ${text}`.toLowerCase();
  const combined = `${specific} ${rule.policy} ${rule.rule}`.toLowerCase();

  if (specific.includes(":latest") || (!specific.includes("metadata.labels") && combined.includes("disallow-latest")) || (path?.endsWith(".image") ?? false)) {
    return {
      id: "pinned-image-tag",
      title: l("Ghim phiên bản image cụ thể", "Pin an immutable image tag or digest"),
      summary: l(
        "Thay thẻ :latest (hoặc tag rỗng) bằng phiên bản ngữ nghĩa hoặc SHA digest cụ thể.",
        "Replace :latest (or an untagged image) with an explicit version tag or SHA-256 digest.",
      ),
      yamlSnippet: wrapUnderSpec(prefix, [
        "containers:",
        "  - name: <container-name>",
        "    image: <registry>/<repository>:v1.2.3",
      ]),
      pathHint: `${prefix}.containers[*].image`,
    };
  }

  if (combined.includes("metadata.labels") || combined.includes("require-label") || combined.includes("team label")) {
    const labelKey = extractLabelKeyHint(`${path ?? ""} ${text}`);
    return {
      id: "required-labels",
      title: l(`Bổ sung nhãn metadata.labels.${labelKey}`, `Add required metadata label (${labelKey})`),
      summary: l(
        "Khai báo đầy đủ các label bắt buộc trong metadata.labels để truy vết sở hữu.",
        "Specify the required labels under metadata.labels on the manifest.",
      ),
      yamlSnippet: `metadata:\n  labels:\n    ${labelKey}: "<value>"`,
      pathHint: `metadata.labels.${labelKey}`,
    };
  }

  if (combined.includes("default") && (combined.includes("namespace") || combined.includes("disallow-default-namespace"))) {
    return {
      id: "avoid-default-ns",
      title: l("Chuyển khỏi namespace default", "Move out of the default namespace"),
      summary: l(
        "Triển khai tài nguyên vào namespace riêng theo đội hoặc ứng dụng thay vì default.",
        "Target an application- or team-owned namespace instead of default.",
      ),
      yamlSnippet: 'metadata:\n  namespace: "<app-namespace>"',
      pathHint: "metadata.namespace",
    };
  }

  if (combined.includes("readonlyrootfilesystem") || combined.includes("ro-rootfs")) {
    return {
      id: "ro-rootfs",
      title: l("Bật hệ thống tệp gốc chỉ đọc", "Enable readOnlyRootFilesystem"),
      summary: l(
        "Đặt readOnlyRootFilesystem: true trên container và gắn emptyDir cho thư mục tạm cần ghi.",
        "Set readOnlyRootFilesystem: true on containers and mount emptyDir for writable scratch paths.",
      ),
      yamlSnippet: containerSecuritySnippet(prefix, ["readOnlyRootFilesystem: true"]),
      pathHint: `${prefix}.containers[*].securityContext.readOnlyRootFilesystem`,
    };
  }

  if (combined.includes("automountserviceaccounttoken")) {
    return {
      id: "disable-automount-token",
      title: l("Tắt tự động gắn ServiceAccount token", "Disable automountServiceAccountToken"),
      summary: l(
        "Đặt automountServiceAccountToken: false nếu workload không cần gọi Kubernetes API.",
        "Set automountServiceAccountToken: false when pods do not call the Kubernetes API.",
      ),
      yamlSnippet: resource.kind === "ServiceAccount"
        ? "automountServiceAccountToken: false"
        : wrapUnderSpec(prefix, ["automountServiceAccountToken: false"]),
      pathHint: resource.kind === "ServiceAccount" ? "automountServiceAccountToken" : `${prefix}.automountServiceAccountToken`,
    };
  }

  if (combined.includes("resources.limits") || combined.includes("resources.requests") || combined.includes("requests-limits")) {
    return {
      id: "resource-requests-limits",
      title: l("Khai báo CPU/memory requests & limits", "Set CPU and memory requests & limits"),
      summary: l(
        "Thêm định mức CPU và bộ nhớ tối thiểu/tối đa cho mọi container.",
        "Declare CPU and memory requests and limits on each container.",
      ),
      yamlSnippet: wrapUnderSpec(prefix, [
        "containers:",
        "  - name: <container-name>",
        "    resources:",
        "      requests:",
        "        cpu: 100m",
        "        memory: 128Mi",
        "      limits:",
        "        cpu: 500m",
        "        memory: 256Mi",
      ]),
      pathHint: `${prefix}.containers[*].resources`,
    };
  }

  if (combined.includes("livenessprobe") || combined.includes("readinessprobe") || combined.includes("require-probes")) {
    return {
      id: "add-probes",
      title: l("Bổ sung livenessProbe / readinessProbe", "Add livenessProbe and readinessProbe"),
      summary: l(
        "Khai báo kiểm tra sức khỏe container để Kubernetes khởi động lại và định tuyến traffic an toàn.",
        "Add readiness and liveness probes so Kubernetes checks container health safely.",
      ),
      yamlSnippet: wrapUnderSpec(prefix, [
        "containers:",
        "  - name: <container-name>",
        "    readinessProbe:",
        "      httpGet:",
        "        path: /healthz",
        "        port: 8080",
        "    livenessProbe:",
        "      httpGet:",
        "        path: /healthz",
        "        port: 8080",
      ]),
      pathHint: `${prefix}.containers[*]`,
    };
  }

  if (combined.includes("runasnonroot") || combined.includes("non-root") || combined.includes("nonroot")) {
    return hintForPodSecurityControl("Running as Non-root", prefix);
  }
  if (combined.includes("allowprivilegeescalation") || combined.includes("privilege-escalation")) {
    return hintForPodSecurityControl("Privilege Escalation", prefix);
  }
  if (combined.includes("privileged")) {
    return hintForPodSecurityControl("Privileged Containers", prefix);
  }
  if (combined.includes("capabilities") || combined.includes("drop-all") || combined.includes("net_raw")) {
    return hintForPodSecurityControl("Capabilities", prefix);
  }
  if (combined.includes("seccomp")) {
    return hintForPodSecurityControl("Seccomp", prefix);
  }

  return null;
}

export function suggestRemediation(resource: ResourceResult, rule: RuleResult): RemediationHint | null {
  if (rule.status !== "fail") return null;

  if (rule.type === "verifyImages") {
    const sampleImage = resource.images[0] ?? "<registry>/<image>:<tag>";
    return {
      id: "verify-images-sign",
      title: l("Ký image hoặc khai báo digest đã xác thực", "Sign image or add verified entry in Context"),
      summary: l(
        "Ký image bằng cosign/attestor phù hợp; trong mô phỏng offline, thêm image vào signedImages của tab Context.",
        "Sign the image with the matching key/attestor; for offline simulation, add it under signedImages in the Context tab.",
      ),
      yamlSnippet: `# Context tab (offline test only)\nsignedImages:\n  - ${sampleImage}`,
      pathHint: "signedImages",
    };
  }

  const prefix = podSpecPrefix(resource);

  if (rule.evidence?.kind === "podSecurity") {
    const first = rule.evidence.findings[0];
    if (first) {
      const hint = hintForPodSecurityControl(first.control, prefix);
      if (hint) return hint;
    }
  }

  if (rule.evidence?.kind === "pattern" || rule.evidence?.kind === "anyPattern") {
    const first = rule.evidence.failures[0];
    if (isSensitiveSecretPath(first?.path)) return null;
    const hint = hintForPatternOrCel(resource, rule, `${rule.message.en} ${first?.path ?? ""}`, first?.path);
    if (hint) return hint;
  }

  if (rule.evidence?.kind === "cel") {
    return hintForPatternOrCel(resource, rule, `${rule.evidence.expression} ${rule.message.en}`, null);
  }

  if (rule.evidence?.kind === "deny") {
    return hintForPatternOrCel(resource, rule, `${rule.evidence.messages.join(" ")} ${rule.message.en}`, null);
  }

  return hintForPatternOrCel(resource, rule, rule.message.en, null);
}
