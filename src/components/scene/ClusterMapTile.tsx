import { Pencil } from "lucide-react";
import { inputOccurrenceLabel, type T } from "@/lib/i18n";
import { TILE_H, TILE_W, type MapSlot } from "@/lib/kyverno/layout";
import type { ResourceResult } from "@/lib/kyverno/types";
import type { ResourceDelta } from "@/lib/kyverno/what-if";
import { cn } from "@/lib/utils";
import { type ClusterMapProps, DELTA_GLYPH, DELTA_LABEL_KEY, FOCUS_RING, LOOK, onKey } from "./cluster-map-helpers";
import MapGlyph from "./MapGlyph";

export interface ClusterMapTileProps {
  slot: MapSlot;
  res: ResourceResult;
  groupBy: "namespace" | "node";
  far: boolean;
  selected: boolean;
  /** Not simulated under the active policy: dimmed, not focusable, ignores clicks. */
  off: boolean;
  delta?: ResourceDelta | undefined;
  labels: ClusterMapProps["labels"];
  t: T;
  onOpen: (id: string) => void;
  onFocus: () => void;
}

export default function ClusterMapTile({
  slot,
  res,
  groupBy,
  far,
  selected,
  off,
  delta,
  labels,
  t,
  onOpen,
  onFocus,
}: ClusterMapTileProps) {
  const look = LOOK[res.outcome];
  const { x, y } = slot;
  const suffix = res.inputOccurrence ? ` #${res.inputOccurrence.index}` : "";
  const nameRoom = 16 - suffix.length;
  const name = suffix
    ? (res.name.length > nameRoom ? `${res.name.slice(0, nameRoom - 1)}…` : res.name) + suffix
    : res.name.length > 16 ? `${res.name.slice(0, 7)}…${res.name.slice(-7)}` : res.name;
  const tail = res.unevaluated > 0 && res.outcome !== "unknown" ? t("map_unevaluated").replace("{n}", String(res.unevaluated)) : "";
  const extra = tail ? ` · ${tail}` : "";
  const lead = groupBy === "node" && res.namespace ? `${res.kind} · ${res.namespace}` : res.kind;
  // Cap the subtitle at 22 chars, cutting the kind/namespace part so the unevaluated part survives.
  const room = 22 - extra.length;
  const cut = room > 1 ? (lead.length > room ? `${lead.slice(0, room - 1)}…` : lead) : "";
  const sub = cut && tail ? `${cut}${extra}` : cut || tail;
  const iconSize = far ? 14 * 1.6 : 14;
  const nsPart = res.namespace ? `, ${t("map_namespace")} ${res.namespace}` : "";
  const occurrence = inputOccurrenceLabel(t, res);
  const deltaKey = delta ? DELTA_LABEL_KEY[delta.delta] : undefined;
  const deltaPart = deltaKey ? `, ${t(deltaKey)}` : "";
  const deltaGlyph = delta ? DELTA_GLYPH[delta.delta] : undefined;
  const label = `${res.kind} ${res.name}${nsPart}${occurrence ? `, ${occurrence}` : ""}: ${labels.outcome[res.outcome]}${deltaPart}`;
  const open = () => {
    if (!off) onOpen(res.id);
  };

  return (
    <g
      role="button"
      tabIndex={off ? -1 : 0}
      aria-pressed={selected}
      aria-disabled={off ? "true" : undefined}
      aria-label={label}
      data-id={res.id}
      onClick={open}
      onKeyDown={onKey(open)}
      onFocus={onFocus}
      className={cn("group/tile", off ? "opacity-20" : "cursor-pointer", FOCUS_RING)}
    >
      <rect
        x={x}
        y={y}
        width={TILE_W}
        height={TILE_H}
        rx={6}
        strokeDasharray={look.dash}
        className={cn(look.rect, selected ? "stroke-foreground stroke-[2.5]" : "group-hover/tile:stroke-muted-foreground")}
      />
      <MapGlyph
        icon={look.icon}
        x={far ? x + TILE_W / 2 - iconSize / 2 : x + 10}
        y={far ? y + TILE_H / 2 - iconSize / 2 : y + 13}
        size={iconSize}
        className={look.text}
      />
      {!far && (
        <>
          <text x={x + 31} y={y + 18} aria-hidden="true" className={cn("font-mono text-[12px] font-medium", res.outcome === "unmatched" ? "fill-muted-foreground" : "fill-foreground")}>
            {name}
          </text>
          <text x={x + 31} y={y + 31} aria-hidden="true" className="text-[10.5px] fill-muted-foreground">
            {sub}
          </text>
        </>
      )}
      {res.mutated && (
        <Pencil
          x={x + TILE_W - 20}
          y={y + 7}
          width={12}
          height={12}
          aria-hidden="true"
          className="text-mutate"
          strokeDasharray={res.outcome === "blocked" ? "2 2" : undefined}
        />
      )}
      {deltaGlyph && !off && (
        <text
          x={x + TILE_W - 7}
          y={y + TILE_H - 7}
          textAnchor="end"
          aria-hidden="true"
          className={cn("font-mono text-[10px] font-bold", deltaGlyph.fill)}
        >
          {deltaGlyph.symbol}
        </text>
      )}
    </g>
  );
}
