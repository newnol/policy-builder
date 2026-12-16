import { ChevronDown, Pin, PinOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { scoreScopeLabel, type T } from "@/lib/i18n";
import type { Evaluation, Lang, ResourceResult, Score } from "@/lib/kyverno/types";
import type { WhatIfDiff } from "@/lib/kyverno/what-if";
import { cn } from "@/lib/utils";
import { CoverageNote } from "./CoverageNote";
import { OUTCOME_META, OUTCOMES } from "./outcome-meta";
import { BAR } from "./studio-helpers";

export interface ScoreCardProps {
  lang: Lang;
  t: T;
  score: Score | undefined;
  scoreTone: string;
  resources: ResourceResult[];
  evaluation: Evaluation | null;
  dirty: boolean;
  outcomeFilter: string;
  scoreDetailsOpen: boolean;
  hasBaseline?: boolean | undefined;
  whatIfDiff?: WhatIfDiff | null | undefined;
  changedOnly?: boolean | undefined;
  onPinBaseline?: (() => void) | undefined;
  onClearBaseline?: (() => void) | undefined;
  onToggleChangedOnly?: (() => void) | undefined;
  onToggleScoreDetails: () => void;
  onToggleOutcomeFilter: (outcome: string) => void;
  onViewNotes: () => void;
}

export default function ScoreCard({
  lang,
  t,
  score,
  scoreTone,
  resources,
  evaluation,
  dirty,
  outcomeFilter,
  scoreDetailsOpen,
  hasBaseline,
  whatIfDiff,
  changedOnly,
  onPinBaseline,
  onClearBaseline,
  onToggleChangedOnly,
  onToggleScoreDetails,
  onToggleOutcomeFilter,
  onViewNotes,
}: ScoreCardProps) {
  const scoreDeltaLabel =
    whatIfDiff?.scoreDelta == null
      ? null
      : whatIfDiff.scoreDelta > 0
        ? `+${whatIfDiff.scoreDelta}`
        : String(whatIfDiff.scoreDelta);

  return (
    <section
      className="rounded-lg border bg-card px-3 py-2 shadow-[0_1px_2px_oklch(0.24_0.035_258/0.04)]"
      data-testid="score"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <p className={cn("text-xl font-semibold leading-none tabular-nums tracking-tight", scoreTone)} data-testid="score-value">
            {score?.value ?? "–"}
            <span className="text-sm font-medium text-muted-foreground">/100</span>
          </p>
          <p className="text-xs font-medium text-muted-foreground">{t("score")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs tabular-nums text-muted-foreground">{scoreScopeLabel(t, score)}</p>
          {(score?.blocked ?? 0) > 0 && (
            <span className="text-xs font-medium text-block-ink">
              {t("studioBlocked").replace("{n}", String(score?.blocked ?? 0))}
            </span>
          )}
          {evaluation && (onPinBaseline || onClearBaseline) && (
            <Button
              type="button"
              variant={hasBaseline ? "secondary" : "outline"}
              size="sm"
              className="h-9 gap-1 px-2 text-xs lg:h-7"
              onClick={hasBaseline ? onClearBaseline : onPinBaseline}
            >
              {hasBaseline ? <PinOff className="size-3.5" aria-hidden /> : <Pin className="size-3.5" aria-hidden />}
              <span>{t(hasBaseline ? "clearBaseline" : "pinBaseline")}</span>
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-9 gap-1 px-2 text-xs lg:h-7"
            aria-expanded={scoreDetailsOpen}
            aria-controls="studio-score-breakdown"
            onClick={onToggleScoreDetails}
          >
            {lang === "vi" ? "Chi tiết điểm" : "Score details"}
            <ChevronDown className={cn("size-3.5", scoreDetailsOpen && "rotate-180")} aria-hidden />
          </Button>
        </div>
      </div>
      <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {score &&
          OUTCOMES.map((o) => {
            const n = resources.filter((r) => r.outcome === o).length;
            return n ? <span key={o} className={BAR[o]} style={{ width: `${(100 * n) / score.total}%` }} /> : null;
          })}
      </div>
      <ul id="studio-score-breakdown" hidden={!scoreDetailsOpen} className={cn("mt-2 flex-wrap gap-1.5", scoreDetailsOpen ? "flex" : "hidden")}>
        {OUTCOMES.map((o) => {
          const n = resources.filter((r) => r.outcome === o).length;
          const active = outcomeFilter === o;
          return (
            <li key={o} data-outcome={o}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onToggleOutcomeFilter(o)}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "bg-accent font-medium text-accent-foreground ring-1 ring-primary/45"
                    : "hover:bg-muted/70",
                )}
              >
                <span className={cn("size-2 rounded-xs", OUTCOME_META[o].dot)} aria-hidden />
                <span className={cn("font-mono font-medium tabular-nums", n === 0 && !active && "text-muted-foreground")}>{n}</span>
                <span className={active ? "text-accent-foreground" : "text-muted-foreground"}>
                  {t(OUTCOME_META[o].label)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {hasBaseline && whatIfDiff && (
        <div
          data-testid="what-if-bar"
          className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/35 px-2.5 py-1.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="font-medium text-foreground">{t("whatIfActive")}:</span>
            <span className="font-mono tabular-nums text-muted-foreground">
              {whatIfDiff.beforeScore ?? "–"} → {whatIfDiff.afterScore ?? "–"}
              {scoreDeltaLabel && (
                <span
                  className={cn(
                    "ml-1 font-semibold",
                    (whatIfDiff.scoreDelta ?? 0) > 0
                      ? "text-allow"
                      : (whatIfDiff.scoreDelta ?? 0) < 0
                        ? "text-block"
                        : "text-muted-foreground",
                  )}
                >
                  ({scoreDeltaLabel})
                </span>
              )}
            </span>
            {whatIfDiff.changedCount === 0 ? (
              <span className="text-muted-foreground">{t("whatIfNoChanges")}</span>
            ) : (
              <>
                {whatIfDiff.newlyBlocked > 0 && (
                  <span className="font-medium text-block">+{whatIfDiff.newlyBlocked} {t("whatIfNewlyBlocked")}</span>
                )}
                {whatIfDiff.newlyFlagged > 0 && (
                  <span className="font-medium text-audit-ink">+{whatIfDiff.newlyFlagged} {t("whatIfNewlyFlagged")}</span>
                )}
                {whatIfDiff.newlyCompliant > 0 && (
                  <span className="font-medium text-allow">+{whatIfDiff.newlyCompliant} {t("whatIfNewlyCompliant")}</span>
                )}
                {whatIfDiff.severityChanged > 0 && (
                  <span className="text-muted-foreground">{whatIfDiff.severityChanged} {t("whatIfSeverityChanged")}</span>
                )}
                {whatIfDiff.added > 0 && (
                  <span className="text-muted-foreground">+{whatIfDiff.added} {t("whatIfAdded")}</span>
                )}
                {whatIfDiff.removed > 0 && (
                  <span className="text-muted-foreground">-{whatIfDiff.removed} {t("whatIfRemoved")}</span>
                )}
              </>
            )}
          </div>
          {onToggleChangedOnly && (
            <Button
              type="button"
              size="sm"
              variant={changedOnly ? "secondary" : "ghost"}
              aria-pressed={Boolean(changedOnly)}
              className="h-7 px-2 text-xs"
              onClick={onToggleChangedOnly}
            >
              {t("whatIfChangedOnly")}
            </Button>
          )}
        </div>
      )}
      {evaluation && <CoverageNote evaluation={evaluation} t={t} onViewNotes={onViewNotes} />}
      {dirty && evaluation && (
        <p className="mt-2 text-xs font-medium text-audit-ink" data-testid="stale-note">
          {t("staleRun")}
        </p>
      )}
    </section>
  );
}
