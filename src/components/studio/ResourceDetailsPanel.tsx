import { RuleEvidenceDetails } from "@/components/scene/RuleEvidenceDetails";
import { inputOccurrenceLabel, type T } from "@/lib/i18n";
import { suggestRemediation } from "@/lib/kyverno/remediation";
import type { Lang, ResourceResult, RuleResult } from "@/lib/kyverno/types";
import { workloadIcon } from "@/lib/kyverno/workload-icon";
import { cn } from "@/lib/utils";
import { ACTION_LABEL, OUTCOME_META, STATUS_META, TYPE_LABEL } from "./outcome-meta";
import { Panel } from "./parts";
import RemediationHintCard from "./RemediationHintCard";
import WorkloadGlyph from "./WorkloadGlyph";

export interface ResourceDetailsPanelProps {
  lang: Lang;
  t: T;
  selected: ResourceResult | null;
  resources: ResourceResult[];
  resourceLocationUnavailable: boolean;
  ruleSourceUnavailable: boolean;
  onJumpToOwner: (owner: Pick<ResourceResult, "kind" | "name" | "namespace">) => void;
  onRevealRule: (rule: RuleResult) => void;
}

export default function ResourceDetailsPanel({
  lang,
  t,
  selected,
  resources,
  resourceLocationUnavailable,
  ruleSourceUnavailable,
  onJumpToOwner,
  onRevealRule,
}: ResourceDetailsPanelProps) {
  return (
    <Panel title={t("details")}>
      <div className="p-3.5" data-testid="details">
        {!selected && <p className="text-sm text-muted-foreground">{t("pickHint")}</p>}
        {selected && (
          <div className="space-y-3">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
              <div className="min-w-0">
                <p className="truncate font-mono text-sm font-medium text-foreground">
                  {selected.namespace ? <span className="text-muted-foreground">{selected.namespace}/</span> : null}
                  {selected.name}
                </p>
                <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                  {selected.kind}
                  {selected.inputOccurrence && ` · ${inputOccurrenceLabel(t, selected)}`}
                  {selected.images.length ? ` · ${selected.images.join(", ")}` : ""}
                </p>
              </div>
              <span className={cn("shrink-0 rounded-sm px-2 py-0.5 text-[11px] font-medium", OUTCOME_META[selected.outcome].badge)}>
                {t(OUTCOME_META[selected.outcome].label)}
              </span>
            </div>
            <p className="text-[13px] leading-relaxed text-foreground">{t(OUTCOME_META[selected.outcome].exp)}</p>
            {resourceLocationUnavailable && (
              <p role="status" className="text-xs text-muted-foreground">{t("staleResourceLocation")}</p>
            )}
            <output
              aria-atomic="true"
              className={cn("block text-xs text-muted-foreground", !ruleSourceUnavailable && "sr-only")}
            >
              {ruleSourceUnavailable ? t("unavailableRuleSource") : ""}
            </output>
            {selected.unevaluated > 0 && (
              <p className="text-xs font-medium text-audit-ink">
                {selected.unevaluated} {t("incRules")}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <WorkloadGlyph resource={selected} />
                <span>{workloadIcon(selected.labels ?? {}, selected.images).evidence}</span>
              </span>
              {selected.kind === "Pod" && (
                <span>
                  Node:{" "}
                  {selected.nodeName
                    ? selected.nodeMissing
                      ? `${selected.nodeName} (${lang === "vi" ? "không có trong input" : "not in input"})`
                      : selected.nodeName
                    : lang === "vi"
                      ? "Chưa có"
                      : "Unscheduled"}
                </span>
              )}
              {selected.viaTemplate && (
                <span>
                  {lang === "vi" ? "Từ template controller" : "Controller pod template"}
                </span>
              )}
              {!!selected.owners?.length && (
                <span>
                  Owner:{" "}
                  {selected.owners.map((o, i) => {
                    const match = resources.filter((row) => row.kind === o.kind &&
                      row.name === o.name && row.namespace === selected.namespace);
                    const owner = match[0] ?? { kind: o.kind, name: o.name, namespace: selected.namespace };
                    return (
                      <span key={i}>
                        {i > 0 ? ", " : ""}
                        {match.length > 1 ? (
                          <span title={t("ambiguousOwner")}>{o.kind}/{o.name}</span>
                        ) : (
                          <button
                            type="button"
                            className="cursor-pointer underline decoration-dotted underline-offset-2 hover:text-primary"
                            onClick={() => onJumpToOwner(owner)}
                          >
                            {o.kind}/{o.name}
                          </button>
                        )}
                      </span>
                    );
                  })}
                </span>
              )}
            </div>
            {selected.results.length === 0 && (
              <p className="border-t pt-2.5 text-xs text-muted-foreground">{t("noResults")}</p>
            )}
            {selected.results.length > 0 && (
              <ul className="divide-y divide-border/70 border-t">
                {selected.results.map((r, i) => {
                  const remediation = suggestRemediation(selected, r);
                  return (
                    <li key={i} className="py-2.5 last:pb-0">
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                        <button
                          type="button"
                          className="cursor-pointer truncate text-left font-mono text-xs font-medium underline decoration-dotted underline-offset-2 hover:text-primary"
                          onClick={() => onRevealRule(r)}
                        >
                          {r.policy}
                          {r.rule !== r.policy ? ` / ${r.rule}` : ""}
                        </button>
                        <span className={cn("shrink-0 rounded-sm px-1.5 py-0.5 text-[11px] font-medium", STATUS_META[r.status].badge)}>
                          {t(STATUS_META[r.status].label)}
                        </span>
                      </div>
                      <p className={cn("mt-0.5 text-[11px] font-medium", TYPE_LABEL[r.type].text)}>
                        {TYPE_LABEL[r.type].label}
                        {r.action && (r.type === "validate" || r.type === "verifyImages") ? ` · ${ACTION_LABEL[r.action]}` : ""}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{r.message[lang]}</p>
                      {r.evidence && <RuleEvidenceDetails evidence={r.evidence} lang={lang} />}
                      {r.changes.map((c) => (
                        <p key={c} className="mt-1 break-all font-mono text-xs text-mutate">
                          + {c}
                        </p>
                      ))}
                      {remediation && <RemediationHintCard hint={remediation} lang={lang} t={t} />}
                    </li>
                  );
                })}
              </ul>
            )}
            {selected.afterYaml && (
              <div className="border-t pt-2.5" data-testid="mutation-diff">
                <p className="text-xs font-medium text-foreground">{t("diffTitle")}</p>
                {selected.outcome === "blocked" && (
                  <p className="mt-0.5 text-[11px] font-medium text-audit-ink">{t("hypothetical")}</p>
                )}
                <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                  <div className="min-w-0">
                    <p className="text-[11px] text-muted-foreground">{t("beforeYaml")}</p>
                    <pre className="mt-0.5 max-h-40 overflow-auto rounded-md bg-muted/70 p-2 font-mono text-[11px]">{selected.beforeYaml}</pre>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] text-muted-foreground">{t("afterYaml")}</p>
                    <pre className="mt-0.5 max-h-40 overflow-auto rounded-md bg-muted/70 p-2 font-mono text-[11px]">{selected.afterYaml}</pre>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
