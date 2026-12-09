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

const baseline = filesFor("pss-baseline");
export const TEMPLATE_PACKS: TemplatePack[] = [
  {
    id: "pss-baseline",
    title: { en: "PSS Baseline", vi: "PSS Cơ bản (Baseline)" },
    desc: {
      en: "12 policies and two example Pods. Some violations need exception data and show Not simulated.",
      vi: "12 policy và hai Pod mẫu. Một số vi phạm cần dữ liệu ngoại lệ nên sẽ hiện Chưa mô phỏng.",
    },
    source: { url: `${upstream}/pod-security-vpol/baseline`, commit: COMMIT },
    files: baseline,
    resources: [demoFor("pss-baseline")],
  },
  {
    id: "pss-restricted",
    title: { en: "PSS Restricted", vi: "PSS Hạn chế (Restricted)" },
    desc: {
      en: "Baseline plus 7 stricter policies and example Pods. Some violations show Not simulated.",
      vi: "Gồm Baseline, thêm 7 policy chặt hơn và các Pod mẫu. Một số vi phạm sẽ hiện Chưa mô phỏng.",
    },
    source: { url: `${upstream}/pod-security-vpol`, commit: COMMIT },
    files: [...baseline, ...filesFor("pss-restricted")],
    resources: [demoFor("pss-baseline"), demoFor("pss-restricted")],
  },
  {
    id: "best-practices",
    title: { en: "Best Practices", vi: "Thực hành tốt (Best Practices)" },
    desc: {
      en: "15 policies and two example Pods. In the bundled violation cases, exception lookups are not simulated; Unknown does not mean allowed.",
      vi: "15 policy và hai Pod mẫu. Các ca vi phạm mẫu cần tra ngoại lệ chưa được mô phỏng; Không rõ không phải là đạt.",
    },
    source: { url: `${upstream}/best-practices-vpol`, commit: COMMIT },
    files: filesFor("best-practices"),
    resources: [demoFor("best-practices")],
  },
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
