import type { RefObject } from "react";
import type { T } from "@/lib/i18n";
import { matchPolicyProvenance } from "@/lib/kyverno/parity-ledger";
import type { Evaluation, Lang, PolicyInfo } from "@/lib/kyverno/types";
import { cn } from "@/lib/utils";
import { ACTION_LABEL, TYPE_LABEL } from "./outcome-meta";
import { Panel } from "./parts";
import PolicyEvidenceBadge from "./PolicyEvidenceBadge";

export interface PoliciesPanelProps {
  lang: Lang;
  t: T;
  evaluation: Evaluation;
  allPolicies: PolicyInfo[];
  disabledPolicies: ReadonlySet<string>;
  policyFilesCount: number;
  sourceByPolicy: Map<string, string>;
  policyRevisions?: ReadonlyMap<string, string> | undefined;
  runNotes: RefObject<HTMLDivElement | null>;
  onTogglePolicy: (key: string) => void;
  onOpenPolicyFile: (srcPath: string) => void;
}

export default function PoliciesPanel({
  lang,
  t,
  evaluation,
  allPolicies,
  disabledPolicies,
  policyFilesCount,
  sourceByPolicy,
  policyRevisions,
  runNotes,
  onTogglePolicy,
  onOpenPolicyFile,
}: PoliciesPanelProps) {
  return (
    <Panel title={t("policies")}>
      <ul className="divide-y divide-border/70 px-3.5 text-xs">
        {(allPolicies.length ? allPolicies : evaluation.policies).map((p) => {
          const key = `${p.kind}/${p.name}`;
          const off = disabledPolicies.has(key);
          const srcPath = sourceByPolicy.get(key);
          const provenance = matchPolicyProvenance({
            policy: p,
            revision: policyRevisions?.get(key),
            operation: evaluation.operation,
          });
          return (
            <li key={key} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 font-mono">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={!off}
                  onChange={() => onTogglePolicy(key)}
                  className="size-3.5 cursor-pointer accent-primary"
                  aria-label={`${key} ${lang === "vi" ? "bật/tắt trong mô phỏng" : "toggle in simulation"}`}
                />
                <span className={cn("font-medium", off && "text-muted-foreground line-through")}>{key}</span>
              </label>
              <span className="font-sans text-muted-foreground">
                · {p.rules} {t("rulesWord")} · {p.types.map((x) => TYPE_LABEL[x].label).join(", ")}
                {p.actions.length ? ` · ${p.actions.map((a) => ACTION_LABEL[a]).join(", ")}` : ""}
              </span>
              {policyFilesCount > 1 && srcPath && (
                <button
                  type="button"
                  onClick={() => onOpenPolicyFile(srcPath)}
                  className="ml-auto cursor-pointer rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  {srcPath}
                </button>
              )}
              <PolicyEvidenceBadge provenance={provenance} lang={lang} t={t} />
            </li>
          );
        })}
      </ul>
      {evaluation.warnings.length > 0 && (
        <div
          ref={runNotes}
          role="region"
          aria-label={t("warnings")}
          tabIndex={-1}
          className="scroll-mt-40 border-t bg-muted/25 px-3.5 py-2.5 text-xs"
        >
          <p className="font-medium text-audit-ink">{t("warnings")}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
            {evaluation.warnings.map((w) => (
              <li key={w.en}>{w[lang]}</li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}
