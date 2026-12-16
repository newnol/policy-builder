import { useRef } from "react";
import { inputOccurrenceLabel, type T } from "@/lib/i18n";
import type { Lang, ResourceResult } from "@/lib/kyverno/types";
import { cn } from "@/lib/utils";
import { OUTCOME_META } from "./outcome-meta";
import { Panel } from "./parts";
import WorkloadGlyph from "./WorkloadGlyph";

export interface ResourceListPanelProps {
  lang: Lang;
  t: T;
  totalCount: number;
  sorted: ResourceResult[];
  listLimit: number;
  selectedId: string | null;
  onSelectResource: (id: string) => void;
  onShowMore: () => void;
}

export default function ResourceListPanel({
  lang,
  t,
  totalCount,
  sorted,
  listLimit,
  selectedId,
  onSelectResource,
  onShowMore,
}: ResourceListPanelProps) {
  const revealResultIndex = useRef<number | null>(null);

  return (
    <Panel title={`${t("allResources")} (${sorted.length}/${totalCount})`}>
      <ul className="max-h-[420px] divide-y divide-border/70 overflow-auto" data-testid="resource-list">
        {sorted.slice(0, listLimit).map((r, index) => (
          <li key={r.id}>
            <button
              type="button"
              ref={(button) => {
                if (!button || revealResultIndex.current !== index) return;
                revealResultIndex.current = null;
                const list = button.closest("ul");
                button.focus({ preventScroll: true });
                if (list) {
                  const item = button.getBoundingClientRect();
                  const viewport = list.getBoundingClientRect();
                  if (item.bottom > viewport.bottom) list.scrollTop += item.bottom - viewport.bottom;
                  else if (item.top < viewport.top) list.scrollTop += item.top - viewport.top;
                }
              }}
              aria-pressed={r.id === selectedId}
              onClick={() => onSelectResource(r.id)}
              className={cn(
                "grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 px-3.5 py-2 text-left transition-colors duration-150 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                r.id === selectedId && "bg-accent/80",
              )}
            >
              <span className={cn("size-2 rounded-xs", OUTCOME_META[r.outcome].dot)} aria-hidden />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 truncate font-mono text-xs text-foreground">
                  <WorkloadGlyph resource={r} />
                  <span className="truncate">
                    {r.namespace ? <span className="text-muted-foreground">{r.namespace}/</span> : null}
                    <span className="font-medium">{r.name}</span>
                  </span>
                </span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {r.kind}
                  {r.inputOccurrence && ` · ${inputOccurrenceLabel(t, r)}`}
                  {r.kind === "Pod" && r.nodeName ? ` · ${r.nodeName}` : ""}
                </span>
              </span>
              <span className={cn("shrink-0 text-[11px] font-medium tabular-nums", OUTCOME_META[r.outcome].text)}>
                {t(OUTCOME_META[r.outcome].label)}
                {r.unevaluated > 0 && <span className="ml-1 font-semibold text-audit-ink">+{r.unevaluated}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {sorted.length > listLimit && (
        <button
          type="button"
          className="w-full border-t p-2 text-xs text-muted-foreground underline hover:text-foreground"
          onClick={(event) => {
            if (event.detail === 0 && sorted.length <= listLimit + 100) {
              revealResultIndex.current = listLimit;
            }
            onShowMore();
          }}
        >
          {lang === "vi" ? "Xem thêm" : "Show more"} ({listLimit}/{sorted.length})
        </button>
      )}
    </Panel>
  );
}
