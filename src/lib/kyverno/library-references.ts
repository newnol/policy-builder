type Reference = { label: { en: string; vi: string }; href: string };

const docs = (chapter: string, en: string, vi: string): Reference => ({
  label: { en, vi },
  href: "https://kubernetes.io/docs/" + chapter,
});
const concepts = (chapter: string, en: string, vi: string) => docs("concepts/" + chapter, en, vi);
const pss = (tier: string, en: string, vi: string) =>
  concepts("security/pod-security-standards/#" + tier, en, vi);
const baseline = pss(
  "baseline",
  "Pod Security Standards: Baseline",
  "Pod Security Standards: mức Baseline",
);
const restricted = pss(
  "restricted",
  "Pod Security Standards: Restricted",
  "Pod Security Standards: mức Restricted",
);
const claims = concepts(
  "configuration/manage-resources-containers/#requests-and-limits",
  "Container resource requests and limits",
  "Requests và limits của container",
);
const labels = concepts(
  "overview/working-with-objects/common-labels/",
  "Recommended labels",
  "Các label được khuyến nghị",
);
const tags = concepts(
  "containers/images/#image-names",
  "Image names, tags, and digests",
  "Tên, tag và digest của image",
);
const privileges = concepts(
  "security/pod-security-standards/#restricted",
  "Privilege escalation",
  "Leo thang đặc quyền",
);
const references = new Map<string, Reference>([
  [
    "require-qos-burstable",
    concepts("workloads/pods/pod-qos/", "Pod Quality of Service", "Chất lượng dịch vụ của Pod"),
  ],
  [
    "require-ingress-https",
    concepts("services-networking/ingress/#tls", "TLS on Ingress", "TLS trên Ingress"),
  ],
  [
    "restrict-ingress-defaultbackend",
    concepts(
      "services-networking/ingress/#default-backend",
      "Ingress default backend",
      "Backend mặc định của Ingress",
    ),
  ],
  [
    "pdb-maxunavailable",
    docs(
      "tasks/run-application/configure-pdb/#specifying-a-poddisruptionbudget",
      "PodDisruptionBudget limits",
      "Giới hạn của PodDisruptionBudget",
    ),
  ],
  [
    "topologyspreadconstraints-policy",
    concepts(
      "scheduling-eviction/topology-spread-constraints/",
      "Pod topology spread",
      "Phân tán Pod theo topology",
    ),
  ],
  [
    "restrict-clusterrole-nodesproxy",
    docs(
      "reference/access-authn-authz/rbac/",
      "RBAC resource and subresource rules",
      "Quy tắc resource và subresource trong RBAC",
    ),
  ],
  [
    "restrict-escalation-verbs-roles",
    docs(
      "reference/access-authn-authz/rbac/",
      "RBAC role escalation controls",
      "Kiểm soát leo thang quyền trong RBAC",
    ),
  ],
  [
    "restrict-secret-role-verbs",
    concepts(
      "security/rbac-good-practices/",
      "Least privilege for Secret access",
      "Quyền tối thiểu khi truy cập Secret",
    ),
  ],
  [
    "restrict-wildcard-verbs",
    concepts("security/rbac-good-practices/", "Avoid RBAC wildcards", "Tránh wildcard trong RBAC"),
  ],
  [
    "disallow-secrets-from-env-vars",
    concepts(
      "configuration/secret/#using-secrets-as-environment-variables",
      "Secrets as environment variables",
      "Secret qua biến môi trường",
    ),
  ],
  [
    "restrict-secrets-by-name",
    concepts(
      "configuration/secret/#using-a-secret",
      "Using Secrets",
      "Sử dụng Secret trong workload",
    ),
  ],
  [
    "application-field-validation",
    {
      href: "https://argo-cd.readthedocs.io/en/stable/user-guide/application-specification/",
      label: { en: "Argo CD Application specification", vi: "Đặc tả Application của Argo CD" },
    },
  ],
  [
    "applicationset-name-matches-project",
    {
      href: "https://argo-cd.readthedocs.io/en/stable/operator-manual/applicationset/Template/",
      label: { en: "Argo CD ApplicationSet templates", vi: "Mẫu ApplicationSet của Argo CD" },
    },
  ],
  [
    "appproject-clusterresourceblacklist",
    {
      href: "https://argo-cd.readthedocs.io/en/stable/user-guide/projects/",
      label: {
        en: "Argo CD project resource limits",
        vi: "Giới hạn tài nguyên theo project Argo CD",
      },
    },
  ],
  [
    "prevent-linkerd-pod-injection-override",
    {
      href: "https://linkerd.io/2/features/proxy-injection/",
      label: { en: "Linkerd proxy injection", vi: "Cách chèn proxy Linkerd" },
    },
  ],
  [
    "require-linkerd-mesh-injection",
    {
      href: "https://linkerd.io/2/features/proxy-injection/",
      label: { en: "Linkerd namespace injection", vi: "Chèn proxy Linkerd theo namespace" },
    },
  ],
  [
    "restrict-ingress-wildcard",
    concepts(
      "services-networking/ingress/#hostname-wildcards",
      "Ingress hostname wildcards",
      "Wildcard trong hostname của Ingress",
    ),
  ],
  [
    "restrict-binding-clusteradmin",
    docs(
      "reference/access-authn-authz/rbac/",
      "RBAC roles and bindings",
      "Role và binding trong RBAC",
    ),
  ],
  [
    "require-deployments-have-multiple-replicas",
    concepts(
      "workloads/controllers/deployment/",
      "Deployments and replicas",
      "Deployment và số replica",
    ),
  ],
  [
    "deny-secret-service-account-token-type",
    concepts(
      "configuration/secret/#serviceaccount-token-secrets",
      "ServiceAccount token Secrets",
      "Secret chứa token ServiceAccount",
    ),
  ],
  [
    "application-prevent-default-project",
    {
      href: "https://argo-cd.readthedocs.io/en/stable/user-guide/projects/",
      label: { en: "Argo CD Projects", vi: "Project trong Argo CD" },
    },
  ],
  [
    "prevent-linkerd-port-skipping",
    {
      href: "https://linkerd.io/2/reference/proxy-configuration/",
      label: { en: "Linkerd proxy configuration", vi: "Cấu hình proxy Linkerd" },
    },
  ],
  [
    "prevent-bare-pods",
    concepts("workloads/pods/", "Pods and workload controllers", "Pod và workload controller"),
  ],
  [
    "restrict-sa-automount-sa-token",
    concepts("security/service-accounts/", "Service Accounts", "ServiceAccount"),
  ],
  [
    "restrict-wildcard-resources",
    docs(
      "reference/access-authn-authz/rbac/",
      "RBAC roles and bindings",
      "Role và binding trong RBAC",
    ),
  ],
  [
    "verify-git-repositories",
    {
      href: "https://fluxcd.io/flux/components/source/gitrepositories/",
      label: { en: "Flux GitRepository sources", vi: "Nguồn GitRepository của Flux" },
    },
  ],
  ["pss-capabilities", baseline],
  ["disallow-latest", tags],
  ["require-label", labels],
  ["mutate-defaults", claims],
  [
    "generate-defaults",
    concepts(
      "policy/resource-quotas/",
      "Namespace resource quotas",
      "Quota tài nguyên trong namespace",
    ),
  ],
  [
    "verify-images",
    docs(
      "reference/access-authn-authz/admission-controllers/#imagepolicywebhook",
      "External image checks at admission",
      "Kiểm tra image bên ngoài tại admission",
    ),
  ],
  ["pod-baseline", baseline],
  [
    "check-deprecated-apis",
    docs(
      "reference/using-api/deprecation-guide/",
      "Deprecated Kubernetes APIs",
      "API Kubernetes đã lỗi thời",
    ),
  ],
  [
    "disallow-cri-sock-mount",
    concepts("storage/volumes/#hostpath", "hostPath mount risks", "Rủi ro khi mount hostPath"),
  ],
  [
    "disallow-default-namespace",
    concepts(
      "overview/working-with-objects/namespaces/#initial-namespaces",
      "Default and initial namespaces",
      "Namespace mặc định và các namespace khởi tạo",
    ),
  ],
  [
    "disallow-empty-ingress-host",
    concepts(
      "services-networking/ingress/#ingress-rules",
      "Ingress rules and host matching",
      "Quy tắc Ingress và so khớp host",
    ),
  ],
  [
    "disallow-helm-tiller",
    docs(
      "reference/access-authn-authz/rbac/",
      "Kubernetes RBAC",
      "Phân quyền RBAC trong Kubernetes",
    ),
  ],
  ["disallow-latest-tag", tags],
  ["require-drop-all", restricted],
  [
    "require-drop-cap-net-raw",
    concepts(
      "security/pod-security-standards/#baseline",
      "Baseline capabilities allowlist",
      "Danh sách capability cho phép ở mức Baseline",
    ),
  ],
  ["require-labels", labels],
  ["require-pod-requests-limits", claims],
  [
    "require-probes",
    concepts(
      "configuration/liveness-readiness-startup-probes/",
      "Liveness, readiness, and startup probes",
      "Probe liveness, readiness và startup",
    ),
  ],
  [
    "require-ro-rootfs",
    docs(
      "tasks/configure-pod-container/security-context/",
      "Container security context",
      "Security context của container",
    ),
  ],
  ["restrict-image-registries", tags],
  [
    "restrict-node-port",
    concepts(
      "services-networking/service/#type-nodeport",
      "NodePort Services",
      "Service loại NodePort",
    ),
  ],
  [
    "restrict-service-external-ips",
    concepts(
      "services-networking/service/#external-ips",
      "Service external IPs",
      "External IP của Service",
    ),
  ],
  ["disallow-capabilities", baseline],
  ["disallow-host-namespaces", baseline],
  [
    "disallow-host-path",
    concepts("storage/volumes/#hostpath", "hostPath volumes", "Volume hostPath"),
  ],
  [
    "disallow-host-ports",
    pss(
      "baseline",
      "Host ports in Pod Security Standards",
      "HostPort trong Pod Security Standards",
    ),
  ],
  [
    "disallow-host-probes",
    concepts(
      "configuration/liveness-readiness-startup-probes/",
      "Probe configuration",
      "Cấu hình probe",
    ),
  ],
  [
    "disallow-host-process",
    docs(
      "tasks/configure-pod-container/create-hostprocess-pod/",
      "Windows HostProcess Pods",
      "Pod Windows HostProcess",
    ),
  ],
  ["disallow-privileged-containers", baseline],
  [
    "disallow-proc-mount",
    docs(
      "tasks/configure-pod-container/security-context/#proc-access",
      "Container /proc mount settings",
      "Thiết lập mount /proc của container",
    ),
  ],
  [
    "disallow-selinux",
    docs(
      "tasks/configure-pod-container/security-context/#assign-selinux-labels-to-a-container",
      "SELinux labels",
      "Nhãn SELinux",
    ),
  ],
  [
    "restrict-apparmor-profiles",
    docs("tutorials/security/apparmor/", "AppArmor profiles", "Profile AppArmor"),
  ],
  ["restrict-seccomp", docs("tutorials/security/seccomp/", "Seccomp profiles", "Profile seccomp")],
  [
    "restrict-sysctls",
    docs(
      "tasks/administer-cluster/sysctl-cluster/#safe-and-unsafe-sysctls",
      "Safe and unsafe sysctls",
      "Sysctl an toàn và không an toàn",
    ),
  ],
  ["disallow-capabilities-strict", restricted],
  ["disallow-privilege-escalation", privileges],
  [
    "disallow-proc-mount-strict",
    docs(
      "tasks/configure-pod-container/security-context/#proc-access",
      "Container /proc mount settings",
      "Thiết lập mount /proc của container",
    ),
  ],
  ["require-run-as-non-root-user", restricted],
  ["require-run-as-nonroot", restricted],
  ["restrict-seccomp-strict", restricted],
  ["restrict-volume-types", restricted],
]);

export function policyReference(id: string): Reference | undefined {
  return references.get(id);
}
