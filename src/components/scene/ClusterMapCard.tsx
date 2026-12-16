import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { inputOccurrenceLabel, type T } from "@/lib/i18n";
import type { MapGroup } from "@/lib/kyverno/layout";
import type { ResourceResult } from "@/lib/kyverno/types";
import { cn } from "@/lib/utils";
import { type ClusterMapProps, FOCUS_RING, HEADER_ORDER, LOOK, onKey, PAD } from "./cluster-map-helpers";
import MapGlyph from "./MapGlyph";

export interface ClusterMapCardProps {
  group: MapGroup;
  name: string;
  namespace: ResourceResult | null;
  selectedId: string | null;
  members: ResourceResult[];
  /** Resources in the group before the policy filter hides the ones it does not match. */
  total: number;
  filtering: boolean;
  labels: ClusterMapProps["labels"];
  t: T;
  aggregate: boolean;
  onAggregate: (group: string) => void;
  onOpen: (id: string) => void;
  /** True when a resource is not simulated under the active policy. */
  isOff: (id: string) => boolean;
  children?: ReactNode | undefined;
}

export default function ClusterMapCard({
  group,
  name,
  namespace,
  selectedId,
  members,
  total,
  filtering,
  labels,
  t,
  aggregate,
  onAggregate,
  onOpen,
  isOff,
  children,
}: ClusterMapCardProps) {
  const { x, y, w, h } = group;
  const counts = HEADER_ORDER.map((o) => [o, members.filter((r) => r.outcome === o).length] as const).filter(([, n]) => n > 0);

  // Lay the counts out right-to-left (widths estimated), then read them severe-first from left to right.
  let cursor = x + w - PAD;
  const countParts: ReactNode[] = [];
  for (const [o, n] of [...counts].reverse()) {
    const digits = String(n);
    const numX = cursor - digits.length * 7;
    cursor = numX - 4;
    const iconX = cursor - 14;
    cursor = iconX - 10;
    countParts.push(
      <g key={o}>
        <MapGlyph icon={LOOK[o].icon} x={iconX} y={y + 12} size={14} className={LOOK[o].text} />
        <text x={numX} y={y + 25} className={cn("text-[12px] font-medium tabular-nums", LOOK[o].fill)}>
          {digits}
        </text>
      </g>,
    );
  }
  const header =
    counts.length === 0 ? (
      <text x={x + w - PAD} y={y + 25} textAnchor="end" className="text-[12px] tabular-nums fill-muted-foreground">
        {filtering ? `${members.length}/${total}` : members.length}
      </text>
    ) : (
      <g role="img" aria-label={counts.map(([o, n]) => `${n} ${labels.outcome[o]}`).join(", ")}>
        {countParts}
      </g>
    );

  const title = (
    <text x={x + PAD} y={y + 25} className="text-[13px] font-semibold fill-foreground">
      {name}
    </text>
  );
  const namespaceHeader = namespace && (() => {
    const off = isOff(namespace.id);
    const selected = namespace.id === selectedId;
    const look = LOOK[namespace.outcome];
    const open = () => onOpen(namespace.id);
    const occurrence = inputOccurrenceLabel(t, namespace);
    const suffix = namespace.inputOccurrence ? ` #${namespace.inputOccurrence.index}` : "";
    const space = 13 - suffix.length;
    return (
      <g
        role="button"
        tabIndex={off ? -1 : 0}
        aria-disabled={off || undefined}
        aria-pressed={selected}
        aria-label={`${namespace.kind} ${name}${occurrence ? `, ${occurrence}` : ""}: ${labels.outcome[namespace.outcome]}`}
        data-id={namespace.id}
        onClick={off ? undefined : open}
        onKeyDown={off ? undefined : onKey(open)}
        className={cn(off ? "opacity-20" : "cursor-pointer", FOCUS_RING)}
      >
        <rect x={x + PAD} y={y + 8} width={122} height={24} rx={5} strokeDasharray={look.dash}
          className={cn(look.rect, selected && "stroke-foreground stroke-[2.5]")} />
        <MapGlyph icon={look.icon} x={x + PAD + 5} y={y + 13} size={14} className={look.text} />
        <text x={x + PAD + 23} y={y + 24} className="text-[12px] font-semibold fill-foreground">
          {name.length > space ? `${name.slice(0, space - 1)}…` : name}{suffix}
        </text>
      </g>
    );
  })();

  if (aggregate) {
    const open = () => onAggregate(group.name);
    // Aggregate layouts deliberately omit slots. Keep just the selected workload
    // reachable rather than remounting every member of its group.
    const picked = selectedId && selectedId !== namespace?.id
      ? members.find((r) => r.id === selectedId)
      : undefined;
    const pick = () => { if (picked) onOpen(picked.id); };
    return (
      <g role="group" aria-label={name}>
        <g
          role="button"
          tabIndex={0}
          aria-label={`${name}: ${t("map_aggregate").replace("{n}", String(members.length))}`}
          onClick={open}
          onKeyDown={onKey(open)}
          className={cn("cursor-pointer", FOCUS_RING)}
        >
          <rect x={x} y={y} width={w} height={h} rx={10} className="fill-card stroke-border" />
          {!namespaceHeader && title}
          {header}
          <text x={x + w / 2} y={y + (picked ? 44 : 57)} textAnchor="middle" className="text-[12px] fill-muted-foreground">
            {t("map_aggregate").replace("{n}", String(members.length))}
          </text>
        </g>
        {namespaceHeader}
        {picked && (
          <g role="button" tabIndex={0} aria-pressed="true" data-id={picked.id}
            aria-label={`${picked.kind} ${picked.name}, ${inputOccurrenceLabel(t, picked) || name}: ${labels.outcome[picked.outcome]}`}
            onClick={pick} onKeyDown={onKey(pick)} className={cn("cursor-pointer", FOCUS_RING)}>
            <rect x={x + PAD} y={y + 50} width={w - 2 * PAD} height={24} rx={5} className={LOOK[picked.outcome].rect} />
            <MapGlyph icon={LOOK[picked.outcome].icon} x={x + PAD + 5} y={y + 55} size={14} className={LOOK[picked.outcome].text} />
            <text x={x + PAD + 24} y={y + 66} className="text-[12px] font-semibold fill-foreground">
              {picked.name.length > 23 ? `${picked.name.slice(0, 21)}…` : picked.name}
              {picked.inputOccurrence ? ` #${picked.inputOccurrence.index}` : ""}
            </text>
          </g>
        )}
      </g>
    );
  }

  const gen = group.generated;
  const matchingItems = gen?.items.filter((item) => !isOff(item.sourceId)) ?? [];
  const items = matchingItems.length ? matchingItems : gen?.items ?? [];
  const first = items[0];
  const dim = filtering ? "opacity-30" : undefined;
  const footerOff = first !== undefined && isOff(first.sourceId);
  return (
    <g role="group" aria-label={name}>
      <rect x={x} y={y} width={w} height={h} rx={10} className="fill-card stroke-border" />
      {namespaceHeader ?? title}
      {header}
      {group.blockedCaption && (
        <text x={group.blockedCaption.x} y={group.blockedCaption.y} className={cn("text-[11px] font-medium fill-block-ink", dim)}>
          {t("map_blocked_caption")}
        </text>
      )}
      {group.divider && (
        <line x1={group.divider.x1} x2={group.divider.x2} y1={group.divider.y} y2={group.divider.y} className={cn("stroke-block/35", dim)} />
      )}
      {children}
      {gen && first && (
        <>
          <line x1={gen.x} x2={gen.x2} y1={gen.y} y2={gen.y} className={cn("stroke-border", dim)} />
          <g
            role="button"
            tabIndex={footerOff ? -1 : 0}
            aria-disabled={footerOff ? "true" : undefined}
            aria-label={`${t("map_generated")}: ${items.map((i) => `${i.kind} ${i.name}`).join(", ")}`}
            onClick={footerOff ? undefined : () => onOpen(first.sourceId)}
            onKeyDown={footerOff ? undefined : onKey(() => onOpen(first.sourceId))}
            className={cn(footerOff ? undefined : "cursor-pointer hover:[&_text]:underline", FOCUS_RING, dim)}
          >
            <MapGlyph icon={Plus} x={gen.x} y={gen.y + 7} size={14} className="text-generate-ink" />
            <text x={gen.x + 20} y={gen.y + 18} className="text-[12px] font-medium fill-generate-ink">
              {`${first.kind} ${first.name}${items.length > 1 ? ` +${items.length - 1}` : ""}`}
            </text>
          </g>
        </>
      )}
    </g>
  );
}
