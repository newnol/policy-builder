import type { TemplatePack } from "./samples";
import type { WorkspaceEntry } from "../workspace";

const COMMIT = "39ad3cebdfcd9da4cd8129f36ae9b0f4016d5d27";
const upstream = `https://github.com/kyverno/policies/tree/${COMMIT}`;
const policies = import.meta.glob<string>("./packs/vendor/*/*.yaml", {
  eager: true,
  query: "?raw",
  import: "default",
});
const demos = import.meta.glob<string>("./packs/demos/*.yaml", {
  eager: true,
  query: "?raw",
  import: "default",
});

const filesFor = (id: string) =>
  Object.entries(policies)
    .filter(([key]) => key.startsWith(`./packs/vendor/${id}/`))
    .map(([key, yaml]) => ({ path: key.replace("./packs/vendor/", "policies/"), yaml }));
const demoFor = (id: string) => ({
  path: `resources/${id}/examples.yaml`,
  yaml: demos[`./packs/demos/${id}.yaml`]!,
});

const previewPack = (
  id: string,
  en: string,
  vi: string,
  source: string,
  audited: boolean,
): TemplatePack => ({
  id,
  title: { en: en + " (Preview)", vi: vi + " (Xem trước)" },
  desc: {
    en: audited
      ? "Violation fixture: 1/1 Audit; 0 Not simulated."
      : "Violation fixture: 0/1 Audit; 1 Not simulated. Read the policy; do not use this preview to verify admission.",
    vi: audited
      ? "Ca vi phạm: 1/1 Audit; 0 ca chưa mô phỏng."
      : "Ca vi phạm: 0/1 Audit; 1 ca chưa mô phỏng. Chỉ dùng để đọc policy, không dùng để xác nhận admission.",
  },
  source: { url: `${upstream}/${source}`, commit: COMMIT },
  files: filesFor(id),
  resources: [demoFor(id)],
});
const baseline = filesFor("pss-baseline");
export const TEMPLATE_PACKS: TemplatePack[] = [
  {
    id: "pss-baseline",
    title: { en: "PSS Baseline", vi: "PSS Cơ bản (Baseline)" },
    desc: {
      en: "Violation fixtures: 12/12 reported as Audit findings; 0 Not simulated. Includes two example Pods.",
      vi: "Ca mẫu vi phạm: phát hiện 12/12 (Audit); 0 ca chưa mô phỏng. Kèm hai Pod mẫu.",
    },
    source: { url: `${upstream}/pod-security-vpol/baseline`, commit: COMMIT },
    files: baseline,
    resources: [demoFor("pss-baseline")],
  },
  {
    id: "pss-restricted",
    title: { en: "PSS Restricted", vi: "PSS Hạn chế (Restricted)" },
    desc: {
      en: "Violation fixtures: 19/19 reported as Audit findings; 0 Not simulated. Includes Baseline.",
      vi: "Ca mẫu vi phạm: phát hiện 19/19 (Audit); 0 ca chưa mô phỏng. Đã tính cả Baseline.",
    },
    source: { url: `${upstream}/pod-security-vpol`, commit: COMMIT },
    files: [...baseline, ...filesFor("pss-restricted")],
    resources: [demoFor("pss-baseline"), demoFor("pss-restricted")],
  },
  {
    id: "best-practices",
    title: { en: "Best Practices", vi: "Thực hành tốt (Best Practices)" },
    desc: {
      en: "Violation fixtures: 15/15 reported (14 Audit, 1 Deny); 0 Not simulated. Use this pack to read policies, not to verify admission.",
      vi: "Ca mẫu vi phạm: phát hiện 15/15 (14 Audit, 1 Deny); 0 ca chưa mô phỏng. Dùng gói này để đọc policy, không dùng để xác nhận Pod được phép chạy.",
    },
    source: { url: `${upstream}/best-practices-vpol`, commit: COMMIT },
    files: filesFor("best-practices"),
    resources: [demoFor("best-practices")],
  },
  previewPack("ingress", "Ingress", "Ingress", "other-vpol", true),
  previewPack("rbac", "RBAC hardening", "Siết quyền RBAC", "other-vpol", true),
  previewPack("reliability", "Reliability", "Độ tin cậy", "other-vpol", true),
  previewPack(
    "service-accounts",
    "Secrets and service accounts",
    "Secret và ServiceAccount",
    "other-vpol",
    true,
  ),
  previewPack("argo", "Argo CD", "Argo CD", "argo-vpol", true),
  previewPack("linkerd", "Linkerd", "Linkerd", "linkerd-vpol", true),
];

/** Preserve edits, disabled entries, and colliding paths of any role. Baseline
 * files intentionally have the same paths in both PSS packs. */
export function insertTemplatePack(existing: WorkspaceEntry[], pack: TemplatePack) {
  const paths = new Set(existing.map((e) => e.path));
  const contents = new Set(existing.map((e) => e.role + "\0" + e.content.trim()));
  const additions: WorkspaceEntry[] = [];
  for (const [role, files] of [
    ["policy", pack.files],
    ["resources", pack.resources ?? []],
  ] as const) {
    for (const { path, yaml } of files) {
      const key = role + "\0" + yaml.trim();
      // Deduplicate the exact upstream file too, if imported without our two provenance lines.
      const plain =
        role === "policy" && yaml.startsWith("# Source: ")
          ? yaml.split("\n").slice(2).join("\n").trim()
          : null;
      if (
        paths.has(path) ||
        contents.has(key) ||
        (plain !== null && contents.has(role + "\0" + plain))
      )
        continue;
      additions.push({ path, content: yaml, role, enabled: true });
      paths.add(path);
      contents.add(key);
    }
  }
  return { entries: additions.length ? [...existing, ...additions] : existing, additions };
}
