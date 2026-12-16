import { X } from "lucide-react";
import type { RefObject } from "react";
import { PodOutcomeExplanation } from "@/components/scene/PodOutcomeExplanation";
import { OUTCOME_META, STATUS_META, TYPE_LABEL } from "@/components/studio/outcome-meta";
import { Button } from "@/components/ui/button";
import { inputOccurrenceLabel, type T } from "@/lib/i18n";
import type { Lang, ResourceResult, RuleResult } from "@/lib/kyverno/types";
import { cn } from "@/lib/utils";
import { type ClusterMapProps, type EvidenceSourceActions, LOOK, ruleLook } from "./cluster-map-helpers";

export interface ClusterMapDetailsProps extends EvidenceSourceActions {
  res: ResourceResult;
  labels: ClusterMapProps["labels"];
  t: T;
  lang: Lang;
  showPass: boolean;
  onTogglePass: () => void;
  onClose: () => void;
  onPickPolicy: (policy: string) => void;
  popRef: RefObject<HTMLDivElement | null>;
  closeRef: RefObject<HTMLButtonElement | null>;
}

/** Table of one resource's rule results, shown beside its tile. */
export default function ClusterMapDetails({
  res,
  labels,
  t,
  lang,
  showPass,
  onTogglePass,
  onClose,
  onPickPolicy,
  onRevealEvidenceSource,
  popRef,
  closeRef,
}: ClusterMapDetailsProps) {
  const o = res.outcome;
  const meta = OUTCOME_META[o];
  const OutcomeIcon = LOOK[o].icon;
  const order: Record<RuleResult["status"], number> = { fail: 0, error: 1, mutated: 2, generated: 2, pass: 3, skipped: 4 };
  const sorted = [...res.results].sort((a, b) => order[a.status] - order[b.status]);
  const rows = showPass ? sorted : sorted.filter((r) => r.status !== "pass");
  const hidden = sorted.length - rows.length;
  const occurrence = inputOccurrenceLabel(t, res);
  const subtitle = [res.kind, res.namespace, occurrence, res.kind === "Pod" ? (res.nodeName || t("map_no_node")) : ""].filter(Boolean).join(" · ");

  return (
    <div
      ref={popRef}
      role="dialog"
      aria-label={occurrence ? `${res.name}, ${occurrence}` : res.name}
      className="absolute z-10 flex w-[min(460px,calc(100%-16px))] max-h-[calc(100%-16px)] flex-col rounded-lg border bg-card shadow-lg"
    >
      <div className="flex items-start gap-3 border-b p-3">
        <div className="grid min-w-0 flex-1 gap-1.5">
          <h3 className="truncate font-mono text-sm font-semibold">{res.name}</h3>
          <p className="text-xs text-muted-foreground">{subtitle}</p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", meta.badge)}>
              <OutcomeIcon aria-hidden="true" className="size-3" />
              {labels.outcome[o]}
            </span>
            {res.kind === "Pod" ? (
              res.mutated && o === "blocked" && (
                <p className="text-xs text-muted-foreground">{t("map_mutate_dropped")}</p>
              )
            ) : (
              <p className="text-xs text-muted-foreground">
                {t(meta.exp)}
                {res.mutated && o === "blocked" ? ` ${t("map_mutate_dropped")}` : ""}
              </p>
            )}
          </div>
        </div>
        <Button ref={closeRef} variant="ghost" size="icon" aria-label={t("map_close")} onClick={onClose}>
          <X />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <PodOutcomeExplanation res={res} lang={lang} onRevealSource={onRevealEvidenceSource} />
        {sorted.length > 0 ? (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="text-muted-foreground">
                <th scope="col" className="sticky top-0 border-b bg-card px-3 py-2 font-medium">
                  {t("map_col_policy")}
                </th>
                <th scope="col" className="sticky top-0 border-b bg-card px-3 py-2 font-medium">
                  {t("map_col_type")}
                </th>
                <th scope="col" className="sticky top-0 border-b bg-card px-3 py-2 font-medium">
                  {t("map_col_result")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const { icon: Icon, ink } = ruleLook(r);
                const kind = (r.type === "validate" ? r.action : null) ?? TYPE_LABEL[r.type].label;
                return (
                  <tr key={i} className="border-b align-top">
                    <td className="px-3 py-2">
                      <button type="button" title={t("map_filter_by")} onClick={() => onPickPolicy(r.policy)} className="flex items-start gap-2 text-left">
                        <Icon aria-hidden="true" className={cn("mt-0.5 size-3.5 shrink-0", ink)} />
                        <span className="min-w-0">
                          <span className="block font-mono text-xs">{r.policy}</span>
                          <span className="block text-[11.5px] text-muted-foreground">{r.rule}</span>
                          {r.message[lang] && <span className="block text-[11.5px] text-muted-foreground">{r.message[lang]}</span>}
                        </span>
                      </button>
                    </td>
                    <td className={cn("whitespace-nowrap px-3 py-2", ink)}>{kind}</td>
                    <td className={cn("whitespace-nowrap px-3 py-2", ink)}>{t(STATUS_META[r.status].label)}</td>
                  </tr>
                );
              })}
              {(hidden > 0 || showPass) && (
                <tr>
                  <td colSpan={3} className="px-3 py-2">
                    <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onTogglePass}>
                      {showPass ? t("map_hide_pass") : t("map_more_pass").replace("{n}", String(hidden))}
                    </Button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          <p className="px-3 py-3 text-xs text-muted-foreground">{t("map_no_policy")}</p>
        )}
      </div>
      {res.generated.length > 0 && (
        <p className="border-t px-3 py-2 text-xs text-generate-ink">
          {`${t("map_generated")}: ${res.generated.map((g) => `${g.kind} ${g.name}`).join(", ")}`}
        </p>
      )}
    </div>
  );
}
