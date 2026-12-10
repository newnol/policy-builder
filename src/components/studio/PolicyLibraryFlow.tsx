import {
  ArrowRight,
  Boxes,
  Cable,
  Container,
  Cpu,
  Fingerprint,
  HardDrive,
  HeartPulse,
  KeyRound,
  Network,
  Tag,
  Terminal,
  UserRound,
  ClipboardList,
  CopyPlus,
  FilePenLine,
  ScanLine,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type { RuleView } from "@/lib/kyverno/library";
import type { Lang } from "@/lib/kyverno/types";

const resourceIcons: Readonly<Record<string, { file: string; label: string }>> = {
  pod: { file: "pod", label: "Pod" },
  namespace: { file: "ns", label: "Namespace" },
  ingress: { file: "ing", label: "Ingress" },
  service: { file: "svc", label: "Service" },
  deployment: { file: "deploy", label: "Deployment" },
};

const behavior: Readonly<Record<string, LucideIcon>> = {
  Audit: ClipboardList,
  Deny: ShieldBan,
  Enforce: ShieldBan,
  Mutate: FilePenLine,
  Generate: CopyPlus,
  VerifyImages: ShieldCheck,
};

// These are catalog topics, not inferred verdicts. Match scopes and configured
// actions are still read from YAML above the optional full rule detail.
const topics: ReadonlyArray<{
  ids: string[];
  icon: LucideIcon;
  title: Record<Lang, string>;
}> = [
  {
    ids: [
      "disallow-host-path",
      "disallow-cri-sock-mount",
      "restrict-volume-types",
      "require-ro-rootfs",
    ],
    icon: HardDrive,
    title: { en: "Storage", vi: "Lưu trữ" },
  },
  {
    ids: [
      "pss-capabilities",
      "disallow-capabilities",
      "disallow-capabilities-strict",
      "require-drop-all",
      "require-drop-cap-net-raw",
      "disallow-privileged-containers",
      "disallow-privilege-escalation",
    ],
    icon: KeyRound,
    title: { en: "Privileges", vi: "Đặc quyền" },
  },
  {
    ids: ["disallow-host-namespaces", "disallow-default-namespace"],
    icon: Boxes,
    title: { en: "Isolation", vi: "Cách ly" },
  },
  {
    ids: ["disallow-host-process", "disallow-proc-mount", "disallow-proc-mount-strict"],
    icon: Terminal,
    title: { en: "Host access", vi: "Quyền vào host" },
  },
  {
    ids: ["disallow-host-ports", "restrict-node-port"],
    icon: Cable,
    title: { en: "Ports", vi: "Cổng mạng" },
  },
  {
    ids: ["disallow-empty-ingress-host", "restrict-service-external-ips"],
    icon: Network,
    title: { en: "Network", vi: "Mạng" },
  },
  {
    ids: ["disallow-host-probes", "require-probes"],
    icon: HeartPulse,
    title: { en: "Probes", vi: "Probes" },
  },
  {
    ids: ["disallow-selinux", "restrict-apparmor-profiles", "verify-images"],
    icon: Fingerprint,
    title: { en: "Security", vi: "Bảo mật" },
  },
  {
    ids: ["restrict-seccomp", "restrict-seccomp-strict"],
    icon: Terminal,
    title: { en: "Syscalls", vi: "Syscalls" },
  },
  {
    ids: ["require-run-as-non-root-user", "require-run-as-nonroot"],
    icon: UserRound,
    title: { en: "User ID", vi: "User ID" },
  },
  { ids: ["require-label", "require-labels"], icon: Tag, title: { en: "Labels", vi: "Label" } },
  {
    ids: ["disallow-latest", "disallow-latest-tag", "restrict-image-registries"],
    icon: Container,
    title: { en: "Image", vi: "Image" },
  },
  {
    ids: ["restrict-sysctls", "require-pod-requests-limits", "generate-defaults"],
    icon: Cpu,
    title: { en: "Configuration", vi: "Cấu hình" },
  },
];

function normalizedResource(kind: string) {
  const parts = kind.toLowerCase().split("/");
  // Classic may use group/version/Kind; ValidatingPolicy may use resource/subresource.
  const resource = parts[0] === "pods" ? "pods" : (parts.at(-1) ?? "");
  const singular: Readonly<Record<string, string>> = {
    pods: "pod",
    namespaces: "namespace",
    ingresses: "ingress",
    services: "service",
    deployments: "deployment",
  };
  return singular[resource] ?? resource;
}

function describeFlow(rules: readonly RuleView[]) {
  const kinds = [...new Set(rules.flatMap((rule) => rule.resourceKinds.map(normalizedResource)))];
  const resource =
    kinds.length === 1 && rules.every((rule) => rule.resourceKinds.length > 0)
      ? resourceIcons[kinds[0]!]
      : undefined;
  const actions = [...new Set(rules.map((rule) => rule.action.split(" · ")[0] ?? ""))];
  const action = actions.length === 1 ? actions[0]! : "";
  return { kinds, resource, actions, action };
}

function ruleDetails(rules: readonly RuleView[]) {
  const seen = new Map<string, number>();
  return rules.map((rule) => {
    const identity = JSON.stringify(rule);
    const occurrence = (seen.get(identity) ?? 0) + 1;
    seen.set(identity, occurrence);
    return { key: `${identity}:${occurrence}`, rule };
  });
}

export function PolicyLibraryFlow({
  rules,
  lang,
  policyId,
}: Readonly<{ rules: readonly RuleView[]; lang: Lang; policyId: string }>) {
  const tx = (en: string, vi: string) => (lang === "vi" ? vi : en);
  const { kinds, resource, actions, action } = describeFlow(rules);
  const ActionIcon = behavior[action] ?? ShieldAlert;
  const actionLabel = action || tx("Actions", "Hành động");
  const scopeLabel = resource?.label ?? tx("Resources", "Tài nguyên");
  const actionNames = actions.filter(Boolean).join(", ");
  const topic = topics.find(({ ids }) => ids.includes(policyId));
  const DefaultRuleIcon = rules.length > 1 ? Workflow : ScanLine;
  const RuleIcon = topic?.icon ?? DefaultRuleIcon;
  const defaultRuleLabel =
    rules.length > 1
      ? tx(`${rules.length} rules`, `${rules.length} quy tắc`)
      : tx("Rule", "Quy tắc");
  const ruleLabel = topic?.title[lang] ?? defaultRuleLabel;
  return (
    <figure className="mb-1 rounded-lg border">
      <figcaption className="sr-only">
        {tx("Declared policy flow", "Luồng policy khai báo")}
      </figcaption>
      <ol
        aria-label={tx("Scope, rule, action", "Phạm vi, quy tắc, hành động")}
        className="grid grid-cols-3 gap-1 px-2 pt-3 pb-2 text-center"
      >
        <li className="relative flex min-w-0 flex-col items-center gap-1 px-1">
          {resource ? (
            <img alt="" width={30} height={30} src={`/icons/kubernetes/${resource.file}.svg`} />
          ) : (
            <Boxes className="size-[30px] text-muted-foreground" strokeWidth={1.6} aria-hidden />
          )}
          <span className="break-words text-xs font-medium">{scopeLabel}</span>
          {!resource && kinds.length > 0 && <span className="sr-only">: {kinds.join(", ")}</span>}
          <ArrowRight
            className="absolute -right-2 top-2 size-4 text-muted-foreground"
            aria-hidden
          />
        </li>
        <li className="relative flex min-w-0 flex-col items-center gap-1 px-1">
          <RuleIcon className="size-[30px] text-muted-foreground" strokeWidth={1.6} aria-hidden />
          <span className="break-words text-xs font-medium">{ruleLabel}</span>
          <ArrowRight
            className="absolute -right-2 top-2 size-4 text-muted-foreground"
            aria-hidden
          />
        </li>
        <li className="flex min-w-0 flex-col items-center gap-1 px-1">
          <ActionIcon className="size-[30px] text-muted-foreground" strokeWidth={1.6} aria-hidden />
          <span className="break-words text-xs font-medium">{actionLabel}</span>
          {!action && actionNames && <span className="sr-only">: {actionNames}</span>}
        </li>
      </ol>
      <details className="mt-1 border-t px-3 py-1">
        <summary className="cursor-pointer rounded py-2 text-xs font-medium">
          {tx("Flow details", "Chi tiết sơ đồ")}
        </summary>
        <p className="mb-2 text-xs text-muted-foreground">
          {tx("From YAML, not a simulation result.", "Đọc từ YAML, không phải kết quả chạy.")}
        </p>
        {ruleDetails(rules).map(({ key, rule }, index) => (
          <div key={key} className="my-3">
            {rules.length > 1 && (
              <p className="mb-1 text-xs font-semibold">
                {tx("Rule", "Quy tắc")} {index + 1}
              </p>
            )}
            <dl className="space-y-1 text-xs">
              {[
                [tx("Scope", "Phạm vi"), rule.scope],
                [
                  rule.checkIsExpression ? tx("Expression", "Biểu thức") : tx("Check", "Kiểm tra"),
                  rule.check,
                ],
                [tx("Configured action", "Hành động khai báo"), rule.action],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="grid grid-cols-[6rem_minmax(0,1fr)] gap-2 rounded bg-muted/50 px-2 py-1.5"
                >
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="break-words">{value || tx("See YAML", "Xem YAML")}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
        {rules.some((rule) => rule.qualifiers) && (
          <p className="mb-2 text-xs text-muted-foreground">
            {tx(
              "Scope is partial. Check filters and exceptions in YAML.",
              "Phạm vi chỉ là tóm tắt. Xem bộ lọc và ngoại lệ trong YAML.",
            )}
          </p>
        )}
      </details>
    </figure>
  );
}
