import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { scoreScopeLabel, type T } from "@/lib/i18n";
import type { Evaluation, Lang, ResourceResult, Score } from "@/lib/kyverno/types";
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
  onToggleScoreDetails,
  onToggleOutcomeFilter,
  onViewNotes,
}: ScoreCardProps) {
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
      {evaluation && <CoverageNote evaluation={evaluation} t={t} onViewNotes={onViewNotes} />}
      {dirty && evaluation && (
        <p className="mt-2 text-xs font-medium text-audit-ink" data-testid="stale-note">
          {t("staleRun")}
        </p>
      )}
    </section>
  );
}
