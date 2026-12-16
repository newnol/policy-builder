import { RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { lazy, Suspense } from "react";
import { Button } from "@/components/ui/button";
import type { DictKey, T } from "@/lib/i18n";
import type { Lang, Outcome, ResourceResult, RuleResult } from "@/lib/kyverno/types";
import type { ResourceDelta } from "@/lib/kyverno/what-if";
import { cn } from "@/lib/utils";
import { OUTCOME_META, OUTCOMES } from "./outcome-meta";
import { Panel } from "./parts";
import { groupDisplayLabel } from "./studio-helpers";

const ClusterMap = lazy(() => import("@/components/scene/ClusterMap"));

export interface ClusterMapPanelProps {
  lang: Lang;
  t: T;
  resources: ResourceResult[];
  filtered: ResourceResult[];
  groups: string[];
  kinds: string[];
  query: string;
  groupBy: "namespace" | "node";
  group: string;
  kindFilter: string;
  outcomeFilter: string;
  changedOnly?: boolean | undefined;
  deltaById?: ReadonlyMap<string, ResourceDelta> | undefined;
  mapFiltersOpen: boolean;
  activeMapFilterCount: number;
  focusRequest: number;
  fitRequest: number;
  revision: number;
  selectedId: string | null;
  outcomeLabels: Record<Outcome, string>;
  operation: "CREATE" | "UPDATE" | undefined;
  onFitView: () => void;
  onQueryChange: (query: string) => void;
  onToggleFilters: () => void;
  onClearFilters: () => void;
  onGroupByChange: (groupBy: "namespace" | "node") => void;
  onGroupChange: (group: string) => void;
  onKindFilterChange: (kind: string) => void;
  onOutcomeFilterChange: (outcome: string) => void;
  onSelectResource: (id: string) => void;
  onRevealEvidenceSource: (rule: RuleResult) => boolean;
}

export default function ClusterMapPanel({
  lang,
  t,
  resources,
  filtered,
  groups,
  kinds,
  query,
  groupBy,
  group,
  kindFilter,
  outcomeFilter,
  changedOnly,
  deltaById,
  mapFiltersOpen,
  activeMapFilterCount,
  focusRequest,
  fitRequest,
  revision,
  selectedId,
  outcomeLabels,
  operation,
  onFitView,
  onQueryChange,
  onToggleFilters,
  onClearFilters,
  onGroupByChange,
  onGroupChange,
  onKindFilterChange,
  onOutcomeFilterChange,
  onSelectResource,
  onRevealEvidenceSource,
}: ClusterMapPanelProps) {
  return (
    <Panel
      title={t("cluster")}
      actions={
        <Button variant="outline" size="sm" className="h-7 px-2.5 text-xs" onClick={onFitView}>
          <RotateCcw className="size-3.5" />
          {lang === "vi" ? "Tổng quan" : "Fit view"}
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/25 px-3.5 py-2 text-xs">
        <div className="relative min-w-28 flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            className="h-10 w-full rounded-md border bg-background pr-2.5 pl-8 text-xs lg:h-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={lang === "vi" ? "Tìm tên, namespace, node, image..." : "Search name, namespace, node, image..."}
            aria-label={lang === "vi" ? "Tìm tài nguyên" : "Search resources"}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-10 shrink-0 gap-1.5 px-2 text-xs lg:h-8"
          aria-expanded={mapFiltersOpen}
          aria-controls="studio-map-filters"
          onClick={onToggleFilters}
        >
          <SlidersHorizontal className="size-3.5" aria-hidden />
          {lang === "vi" ? "Bộ lọc" : "Filters"}
          {activeMapFilterCount > 0 && <span className="tabular-nums">({activeMapFilterCount})</span>}
        </Button>
        <output aria-atomic="true" className="tabular-nums text-muted-foreground">
          <span aria-hidden="true">{filtered.length}/{resources.length}</span>
          <span className="sr-only">
            {lang === "vi"
              ? `Hiển thị ${filtered.length} trong số ${resources.length} tài nguyên.`
              : `Resources shown: ${filtered.length} of ${resources.length}.`}
          </span>
        </output>
        {(query || group || kindFilter !== "all" || outcomeFilter !== "all" || changedOnly) && (
          <button
            type="button"
            className="cursor-pointer rounded px-1.5 py-1 text-xs font-medium text-primary hover:bg-accent"
            onClick={onClearFilters}
          >
            {lang === "vi" ? "Xóa lọc" : "Clear"}
          </button>
        )}
      </div>
      <div
        id="studio-map-filters"
        hidden={!mapFiltersOpen}
        className={cn("flex-wrap items-center gap-2 border-b bg-muted/25 px-3 py-2 text-xs", mapFiltersOpen ? "flex" : "hidden")}
      >
        <select aria-label={lang === "vi" ? "Nhóm theo" : "Group by"} className="h-8 rounded-md border bg-background px-2 text-xs" value={groupBy} onChange={(e) => onGroupByChange(e.target.value as "namespace" | "node")}><option value="namespace">Namespace</option><option value="node">Node</option></select>
        <select aria-label={lang === "vi" ? "Lọc nhóm" : "Filter group"} className="h-8 max-w-[160px] rounded-md border bg-background px-2 text-xs" value={group} onChange={(e) => onGroupChange(e.target.value)}><option value="">{lang === "vi" ? "Tất cả nhóm" : "All groups"}</option>{groups.map((g) => <option key={g || "cluster"} value={g}>{groupDisplayLabel(g, lang)}</option>)}</select>
        <select aria-label={lang === "vi" ? "Lọc loại" : "Filter kind"} className="h-8 rounded-md border bg-background px-2 text-xs" value={kindFilter} onChange={(e) => onKindFilterChange(e.target.value)}><option value="all">{lang === "vi" ? "Mọi loại" : "All kinds"}</option>{kinds.map((kind) => <option key={kind} value={kind}>{kind}</option>)}</select>
        <select aria-label={lang === "vi" ? "Lọc trạng thái" : "Filter outcome"} className="h-8 rounded-md border bg-background px-2 text-xs" value={outcomeFilter} onChange={(e) => onOutcomeFilterChange(e.target.value)}><option value="all">{lang === "vi" ? "Mọi trạng thái" : "All outcomes"}</option><option value="flagged">{lang === "vi" ? "Cần chú ý" : "Flagged"}</option>{OUTCOMES.map((o) => <option key={o} value={o}>{t(OUTCOME_META[o].label)}</option>)}</select>
      </div>
      {filtered.length === 0 && <p className="border-b px-3.5 py-2 text-xs text-muted-foreground">{lang === "vi" ? "Không có tài nguyên khớp bộ lọc." : "No resources match the current filters."}</p>}
      {filtered.length > 200 && <p className="border-b px-3.5 py-2 text-xs text-muted-foreground">{lang === "vi" ? "Đang gom nhóm để giữ hiệu năng. Bấm nhóm để xem chi tiết." : "Grouped for performance. Select a group to see details."}</p>}
      <div className="relative h-[clamp(20rem,54dvh,34rem)] bg-scene lg:h-[clamp(27rem,calc(100dvh-12rem),58rem)]">
        <Suspense
          fallback={
            <p className="flex h-full items-center justify-center text-sm text-muted-foreground">
              {t("loadingScene")}
            </p>
          }
        >
          <ClusterMap
            resources={filtered}
            groupBy={groupBy}
            focusRequest={focusRequest}
            fitRequest={fitRequest}
            onGroupSelect={onGroupChange}
            revision={revision}
            selectedId={selectedId}
            onSelect={onSelectResource}
            onRevealEvidenceSource={onRevealEvidenceSource}
            labels={{ outcome: outcomeLabels, clusterScoped: t("clusterScoped") }}
            lang={lang}
            deltaById={deltaById}
          />
        </Suspense>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t bg-muted/25 px-3.5 py-2 text-[11px] text-muted-foreground">
        <ul aria-label={t("legend")} className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {(
            [
              { dot: "bg-mutate", key: "lg_mutate" },
              { dot: "bg-generate", key: "lg_generate" },
            ] satisfies { dot: string; key: DictKey }[]
          ).map((item) => (
            <li key={item.key} className="flex items-center gap-1.5">
              <span className={cn("size-2 rounded-xs", item.dot)} aria-hidden />
              {t(item.key)}
            </li>
          ))}
          <li>{t(operation === "UPDATE" ? "simUpdateNote" : "simNote")}</li>
        </ul>
        <span>{t("map_hint")}</span>
      </div>
    </Panel>
  );
}
