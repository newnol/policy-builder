import { Ban, Check, CircleHelp, Flag, Minus, Pencil, Plus, TriangleAlert, X, type LucideIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { PodOutcomeExplanation } from "@/components/scene/PodOutcomeExplanation";
import { Button } from "@/components/ui/button";
import { OUTCOME_META, STATUS_META, TYPE_LABEL } from "@/components/studio/parts";
import { inputOccurrenceLabel, makeT, type T } from "@/lib/i18n";
import { layoutMap, MAP_AGGREGATE_ABOVE, TILE_H, TILE_W, type MapGroup, type MapSlot } from "@/lib/kyverno/layout";
import type { Action, Lang, Outcome, ResourceResult, RuleResult } from "@/lib/kyverno/types";
import { cn } from "@/lib/utils";

type EvidenceSourceActions = {
  onRevealEvidenceSource?: ((rule: RuleResult) => boolean) | undefined;
};

export interface ClusterMapProps extends EvidenceSourceActions {
  resources: ResourceResult[];
  revision: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  groupBy: "namespace" | "node";
  focusRequest: number;
  fitRequest: number;
  onGroupSelect: (group: string) => void;
  labels: { outcome: Record<Outcome, string>; clusterScoped: string };
  lang?: Lang;
  /** Controlled policy filter; when undefined the map keeps its own filter state. */
  policy?: string | null;
  onPolicyChange?: (policy: string | null) => void;
}

interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Status looks; the rect classes are the tile fill and stroke, `text` the icon ink, `fill` the caption ink.
const LOOK: Record<Outcome, { rect: string; dash?: string; icon: LucideIcon; text: string; fill: string }> = {
  blocked: { rect: "fill-map-deny stroke-map-line stroke-[1.5]", icon: Ban, text: "text-block-ink", fill: "fill-block-ink" },
  unknown: {
    rect: "fill-map-unknown stroke-map-line stroke-[1.25]",
    dash: "4 3",
    icon: CircleHelp,
    text: "text-unknown-ink",
    fill: "fill-unknown-ink",
  },
  audited: { rect: "fill-map-audit stroke-map-line", icon: Flag, text: "text-audit-ink", fill: "fill-audit-ink" },
  warned: { rect: "fill-map-warn stroke-map-line", icon: TriangleAlert, text: "text-warn-ink", fill: "fill-warn-ink" },
  passed: { rect: "fill-map-pass stroke-map-line", icon: Check, text: "text-allow-ink", fill: "fill-allow-ink" },
  unmatched: { rect: "fill-map-unmatched stroke-map-line", icon: Minus, text: "text-muted-foreground", fill: "fill-muted-foreground" },
};

const HEADER_ORDER: Outcome[] = ["blocked", "unknown", "audited", "warned"];
const DEFAULT_VIEWPORT = { w: 1000, h: 540 };
const FAR_SCALE = 0.62;
const PAD = 12;
const MAX_POLICY_LINKS = 24;
const POP_GAP = 10;
const FOCUS_RING = "outline-none focus-visible:[&>rect]:stroke-ring focus-visible:[&>rect]:stroke-[3.5]";

/** Fit the content into the viewport; never scale above 1:1 by expanding the box around its centre. */
function fitView(box: ViewBox, viewport: { w: number; h: number }): ViewBox {
  const scale = Math.min(1, viewport.w / box.w, viewport.h / box.h);
  const w = viewport.w / scale;
  const h = viewport.h / scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** The view origin that puts [pos, pos+size] fully inside [start, start+span] with a margin; `start` when it already fits. */
function panTo(pos: number, size: number, start: number, span: number): number {
  const m = 24;
  if (pos < start) return pos - m;
  if (pos + size > start + span) return pos + size + m - span;
  return start;
}

/** Zoom by k around point p, keeping p fixed on screen; width clamped to [180, maxW]. */
function zoomView(prev: ViewBox, k: number, p: { x: number; y: number }, maxW: number): ViewBox {
  const w = Math.min(maxW, Math.max(180, prev.w * k));
  const s = w / prev.w;
  return { x: p.x - (p.x - prev.x) * s, y: p.y - (p.y - prev.y) * s, w, h: prev.h * s };
}

/** The resource as one policy saw it: its outcome, mutation and unsimulated count come from that policy's rules only. */
function asPolicy(res: ResourceResult, policy: string): ResourceResult | null {
  const rs = res.results.filter((r) => r.policy === policy);
  if (!rs.length) return null;
  const failed = (action: Action) => rs.some((r) => r.status === "fail" && r.action === action);
  let outcome: Outcome = "passed";
  if (failed("Enforce")) outcome = "blocked";
  else if (failed("Audit")) outcome = "audited";
  else if (failed("Warn")) outcome = "warned";
  else if (rs.some((r) => r.status === "error")) outcome = "unknown";
  else if (rs.every(r => r.status === "skipped")) outcome = "unmatched";
  return {
    ...res,
    outcome,
    results: rs,
    generated: [], // The matching generate rows already describe their own outputs.
    mutated: rs.some((r) => r.status === "mutated"),
    unevaluated: rs.filter((r) => r.status === "error").length,
  };
}

/** The tile `<g>` for a resource id; a plain attribute scan, so no CSS.escape is needed. */
function findTile(root: HTMLElement | null, id: string | null): HTMLElement | SVGElement | null {
  if (!root || id === null) return null;
  return Array.from(root.querySelectorAll<HTMLElement | SVGElement>("[data-id]")).find((el) => el.getAttribute("data-id") === id) ?? null;
}

/** Icon and ink for one rule result; a fail takes its look from the action that makes it fail. */
function ruleLook(r: RuleResult): { icon: LucideIcon; ink: string } {
  if (r.status === "fail") {
    if (r.action === "Enforce") return { icon: Ban, ink: LOOK.blocked.text };
    if (r.action === "Audit") return { icon: Flag, ink: LOOK.audited.text };
    return { icon: TriangleAlert, ink: LOOK.warned.text };
  }
  if (r.status === "skipped") return { icon: Minus, ink: LOOK.unmatched.text };
  if (r.status === "error") return { icon: CircleHelp, ink: LOOK.unknown.text };
  if (r.status === "mutated") return { icon: Pencil, ink: "text-mutate-ink" };
  if (r.status === "generated") return { icon: Plus, ink: "text-generate-ink" };
  return { icon: Check, ink: LOOK.passed.text };
}

function groupName(name: string, labels: ClusterMapProps["labels"], t: T): string {
  if (name === "__cluster__") return labels.clusterScoped;
  if (name === "__unscheduled__") return t("map_unscheduled");
  if (name === "__nonpod__") return t("map_nonpod");
  return name;
}

function onKey(action: () => void) {
  return (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      action();
    }
  };
}

/** Lucide icon placed in SVG user units; `size` is the box edge. */
function Glyph({ icon: Icon, x, y, size, className, dash }: { icon: LucideIcon; x: number; y: number; size: number; className: string; dash?: string }) {
  return (
    <Icon x={x} y={y} width={size} height={size} aria-hidden="true" className={className} strokeDasharray={dash} />
  );
}

function Tile({
  slot,
  res,
  groupBy,
  far,
  selected,
  off,
  labels,
  t,
  onOpen,
  onFocus,
}: {
  slot: MapSlot;
  res: ResourceResult;
  groupBy: "namespace" | "node";
  far: boolean;
  selected: boolean;
  /** Not simulated under the active policy: dimmed, not focusable, ignores clicks. */
  off: boolean;
  labels: ClusterMapProps["labels"];
  t: T;
  onOpen: (id: string) => void;
  onFocus: () => void;
}) {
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
  const label = `${res.kind} ${res.name}${nsPart}${occurrence ? `, ${occurrence}` : ""}: ${labels.outcome[res.outcome]}`;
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
      <Glyph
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
    </g>
  );
}

function Card({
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
}: {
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
  children?: ReactNode;
}) {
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
        <Glyph icon={LOOK[o].icon} x={iconX} y={y + 12} size={14} className={LOOK[o].text} />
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
        <Glyph icon={look.icon} x={x + PAD + 5} y={y + 13} size={14} className={look.text} />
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
            <Glyph icon={LOOK[picked.outcome].icon} x={x + PAD + 5} y={y + 55} size={14} className={LOOK[picked.outcome].text} />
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
            <Glyph icon={Plus} x={gen.x} y={gen.y + 7} size={14} className="text-generate-ink" />
            <text x={gen.x + 20} y={gen.y + 18} className="text-[12px] font-medium fill-generate-ink">
              {`${first.kind} ${first.name}${items.length > 1 ? ` +${items.length - 1}` : ""}`}
            </text>
          </g>
        </>
      )}
    </g>
  );
}

/** Table of one resource's rule results, shown beside its tile. */
function Details({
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
}: {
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
} & EvidenceSourceActions) {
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
        {res.kind === "Pod" && <PodOutcomeExplanation res={res} lang={lang} onRevealSource={onRevealEvidenceSource} />}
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

export default function ClusterMap({
  resources,
  revision,
  selectedId,
  onSelect,
  onRevealEvidenceSource,
  groupBy,
  focusRequest,
  fitRequest,
  onGroupSelect,
  labels,
  lang = "vi",
  policy: controlledPolicy,
  onPolicyChange,
}: ClusterMapProps) {
  const t = useMemo(() => makeT(lang), [lang]);
  const rootRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const scanRef = useRef<SVGRectElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<{ x: number; y: number; view: ViewBox } | null>(null);
  const draggedRef = useRef(false);
  const dragTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearRef = useRef<HTMLButtonElement>(null);
  // Last input on the map; only keyboard focus may pan the view. Never reset by a timer, so touch compat focus is covered.
  const lastInputRef = useRef<"keyboard" | "pointer" | null>(null);
  const handledFocus = useRef(focusRequest);
  const clickedIdRef = useRef<string | null>(null);
  const [viewport, setViewport] = useState(DEFAULT_VIEWPORT);
  const [fitted, setFitted] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  // Bumped on each tile open so the close button takes focus once the popover has rendered.
  const [openSeq, setOpenSeq] = useState(0);
  const [showPass, setShowPass] = useState(false);
  // Bumped on each policy pick so the filter chip's clear button takes focus once it has rendered.
  const [chipSeq, setChipSeq] = useState(0);
  const [internalPolicy, setInternalPolicy] = useState<string | null>(null);
  const policy = controlledPolicy !== undefined ? controlledPolicy : internalPolicy;

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box && box.width > 0 && box.height > 0) setViewport({ w: box.width, h: box.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const map = useMemo(() => layoutMap(resources, groupBy, viewport), [resources, groupBy, viewport]);
  const byId = useMemo(() => new Map(resources.map((r) => [r.id, r])), [resources]);
  const shownById = useMemo(() => {
    if (policy === null) return byId;
    const shown = new Map<string, ResourceResult>();
    for (const [id, resource] of byId) {
      const result = asPolicy(resource, policy);
      if (result) shown.set(id, result);
    }
    return shown;
  }, [byId, policy]);
  const fittedView = useMemo(() => fitView(map.viewBox, viewport), [map, viewport]);
  const [vb, setVb] = useState<ViewBox>(fittedView);
  const maxW = fittedView.w * 2;
  const endX = map.viewBox.x + map.viewBox.w;
  const far = Math.min(viewport.w / vb.w, viewport.h / vb.h) < FAR_SCALE;
  const aggregate = resources.length > MAP_AGGREGATE_ABOVE;
  const hits = shownById.size;
  const [linkedPolicy, setLinkedPolicy] = useState<string | null>(null);
  useEffect(() => setLinkedPolicy(null), [policy]);
  const linkTargets = useMemo(() => {
    // Namespace header buttons do not have tile coordinates; keep their status
    // in the filter tally and evidence, but do not draw misleading edges.
    if (policy === null || aggregate || hits === 0 || hits > MAX_POLICY_LINKS) return [];
    return map.groups.flatMap((group) => group.slots.flatMap((slot) => {
      const resource = shownById.get(slot.id);
      return resource && resource.outcome !== "unmatched" ? [{ slot, outcome: resource.outcome }] : [];
    }));
  }, [policy, aggregate, hits, map, shownById]);
  const showLinks = linkedPolicy !== null && linkedPolicy === policy && linkTargets.length > 0;
  const linkOrigin = { x: map.viewBox.x + map.viewBox.w / 2, y: map.viewBox.y + 12 };
  const popRes = popoverOpen && selectedId !== null ? (shownById.get(selectedId) ?? null) : null;
  const popOpen = popRes !== null;

  // Fit on mount, on every new layout, and on each fit request.
  useEffect(() => {
    if (!resources.length) return;
    setVb(fittedView);
    setFitted(true);
  }, [fittedView, fitRequest, resources.length]);

  // A focus request centres the selected tile only when it came from outside the map (e.g. the list)
  // and the tile is out of view: a click on the map itself never moves the view.
  useEffect(() => {
    if (focusRequest === handledFocus.current) return;
    handledFocus.current = focusRequest;
    const fromMap = clickedIdRef.current === selectedId;
    clickedIdRef.current = null;
    if (!focusRequest || !selectedId || fromMap) return;
    const group = map.groups.find((g) => g.namespaceId === selectedId || g.memberIds.includes(selectedId));
    if (!group || !shownById.has(selectedId)) return;
    const slot = group.slots.find((s) => s.id === selectedId);
    const target = slot ? { ...slot, w: TILE_W, h: TILE_H } : group;
    setVb((prev) => {
      const inside = target.x >= prev.x && target.y >= prev.y && target.x + target.w <= prev.x + prev.w && target.y + target.h <= prev.y + prev.h;
      return inside ? prev : { ...prev, x: target.x + target.w / 2 - prev.w / 2, y: target.y + target.h / 2 - prev.h / 2 };
    });
  }, [focusRequest, selectedId, map, shownById]);

  // A selection cleared from outside closes the popover; any new selection starts its table folded.
  useEffect(() => {
    setShowPass(false);
    if (selectedId === null) setPopoverOpen(false);
  }, [selectedId]);

  useEffect(() => {
    if (openSeq) closeRef.current?.focus();
  }, [openSeq]);

  // The selected resource was removed: close its dialog, and do not reopen it if it comes back.
  useEffect(() => {
    if (popoverOpen && selectedId !== null && !shownById.has(selectedId)) setPopoverOpen(false);
  }, [shownById, selectedId, popoverOpen]);

  useEffect(() => {
    if (chipSeq) clearRef.current?.focus();
  }, [chipSeq]);

  useEffect(() => () => clearTimeout(dragTimer.current), []);

  // Escape closes the popover and returns focus to its tile; only when it is pressed inside the map.
  useEffect(() => {
    if (!popOpen) return;
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || !rootRef.current?.contains(e.target as Node)) return;
      setPopoverOpen(false);
      findTile(rootRef.current, selectedId)?.focus();
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [popOpen, selectedId]);

  // Beside the selected tile: right of it, else left, clamped inside the map; follows pan, zoom, resize and data.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const pop = popRef.current;
    if (!root || !pop || !popOpen) return;
    const box = root.getBoundingClientRect();
    const tile = findTile(root, selectedId)?.querySelector("rect")?.getBoundingClientRect() ?? box;
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const left = tile.left - box.left;
    let x = tile.right - box.left + POP_GAP;
    if (x + w > box.width - 8) x = left - POP_GAP - w;
    if (x < 8) x = Math.max(8, Math.min(box.width - w - 8, left));
    const y = Math.max(8, Math.min(tile.top - box.top - 12, box.height - h - 8));
    // Imperative: the position is a runtime value, which a Tailwind class cannot express.
    pop.style.left = `${x}px`;
    pop.style.top = `${y}px`;
  }, [popOpen, selectedId, vb, viewport, showPass, map, byId]);

  // Ctrl/Cmd + wheel zooms around the cursor; a non-passive listener so preventDefault works.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const m = svgRef.current?.getScreenCTM?.();
      if (!m) return;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      setVb((prev) => zoomView(prev, Math.exp(e.deltaY * 0.0025), p, maxW));
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => root.removeEventListener("wheel", onWheel);
  }, [maxW]);

  // Scan sweep across the map after each save; hidden when reduced motion is requested.
  useEffect(() => {
    const rect = scanRef.current;
    if (!rect || typeof window.matchMedia !== "function") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min((now - t0) / 400, 1);
      rect.setAttribute("x", String(endX * p));
      if (p < 1) raf = requestAnimationFrame(step);
      else rect.setAttribute("visibility", "hidden");
    };
    rect.setAttribute("visibility", "visible");
    rect.setAttribute("x", "0");
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      rect.setAttribute("visibility", "hidden");
    };
  }, [revision, endX]);

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    dragRef.current = { x: e.clientX, y: e.clientY, view: vb };
    draggedRef.current = false;
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    if (!draggedRef.current) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
      draggedRef.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const m = e.currentTarget.getScreenCTM?.();
    if (!m) return;
    setVb({ ...d.view, x: d.view.x - (e.clientX - d.x) / m.a, y: d.view.y - (e.clientY - d.y) / m.d });
  };
  const endDrag = () => {
    dragRef.current = null;
    // Reset after the click (if one follows) is delivered, so a drag without a click cannot swallow the next click.
    clearTimeout(dragTimer.current);
    dragTimer.current = setTimeout(() => {
      draggedRef.current = false;
    }, 0);
  };
  // A click that ends a drag must not select anything. A click on the empty map closes the popover.
  const onClickCapture = (e: MouseEvent<SVGSVGElement>) => {
    if (draggedRef.current) {
      e.stopPropagation();
      draggedRef.current = false;
      return;
    }
    if (popOpen && e.target instanceof Element && !e.target.closest('[role="button"]')) setPopoverOpen(false);
  };

  const zoom = (k: number) => setVb((prev) => zoomView(prev, k, { x: prev.x + prev.w / 2, y: prev.y + prev.h / 2 }, maxW));

  // Under the active policy, a resource it did not match: its tile is dimmed and must not open.
  const isOff = (id: string) => !shownById.has(id);
  // Keyboard focus pans (never zooms) so a partly visible tile sits fully inside the view.
  // A pointer or touch tap never moves the map; only focus that follows keyboard input may pan it.
  const revealTile = ({ x, y }: MapSlot) => {
    if (lastInputRef.current !== "keyboard") return;
    setVb((prev) => ({ ...prev, x: panTo(x, TILE_W, prev.x, prev.w), y: panTo(y, TILE_H, prev.y, prev.h) }));
  };

  const openTile = (id: string) => {
    if (isOff(id)) return;
    clickedIdRef.current = id;
    onSelect(id);
    setShowPass(false);
    setPopoverOpen(true);
    setOpenSeq((n) => n + 1);
  };
  const closePopover = () => {
    setPopoverOpen(false);
    findTile(rootRef.current, selectedId)?.focus();
  };
  const pickPolicy = (name: string) => {
    setInternalPolicy(name);
    onPolicyChange?.(name);
    setPopoverOpen(false);
    setChipSeq((n) => n + 1);
  };
  const clearFilter = () => {
    setInternalPolicy(null);
    onPolicyChange?.(null);
  };

  if (!resources.length) {
    return <div ref={rootRef} className="relative h-full w-full overflow-hidden bg-scene" />;
  }

  // Each resource of a group, with the view the active policy gives it (null when that policy did not match it).
  const groupViews = (group: MapGroup) =>
    group.slots.flatMap((slot) => {
      const raw = byId.get(slot.id);
      return raw ? [{ slot, raw, shown: shownById.get(slot.id) ?? null }] : [];
    });

  return (
    <div
      ref={rootRef}
      className="relative h-full w-full overflow-hidden bg-scene"
      data-map-fitted={fitted ? "" : undefined}
      onKeyDownCapture={() => {
        lastInputRef.current = "keyboard";
      }}
      onPointerDownCapture={() => {
        lastInputRef.current = "pointer";
      }}
    >
      <svg
        ref={svgRef}
        role="group"
        aria-label={t("map_aria")}
        className="absolute inset-0 size-full touch-none select-none"
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClickCapture={onClickCapture}
      >
        {map.groups.map((group) => {
          const views = groupViews(group);
          const namespace = group.namespaceId === null ? null : (byId.get(group.namespaceId) ?? null);
          const shownNamespace = namespace ? shownById.get(namespace.id) : undefined;
          const members = group.memberIds.flatMap((id) => {
            const member = shownById.get(id);
            return member ? [member] : [];
          });
          if (shownNamespace) members.push(shownNamespace);
          return (
            <Card
              key={group.name}
              group={group}
              name={groupName(group.name, labels, t)}
              namespace={shownNamespace ?? namespace}
              selectedId={selectedId}
              members={members}
              total={group.memberIds.length + (namespace ? 1 : 0)}
              filtering={policy !== null}
              labels={labels}
              t={t}
              aggregate={aggregate}
              onAggregate={onGroupSelect}
              onOpen={openTile}
              isOff={isOff}
            >
              {aggregate
                ? null
                : views.map(({ slot, raw, shown }) => (
                    <Tile
                      key={slot.id}
                      slot={slot}
                      res={shown ?? raw}
                      off={shown === null}
                      groupBy={groupBy}
                      far={far}
                      selected={slot.id === selectedId}
                      labels={labels}
                      t={t}
                      onOpen={openTile}
                      onFocus={() => revealTile(slot)}
                    />
                  ))}
            </Card>
          );
        })}
        {showLinks && (
          <g aria-hidden="true" pointerEvents="none" data-policy-links="">
            {linkTargets.map(({ slot, outcome }) => (
              <line key={slot.id} x1={linkOrigin.x} y1={linkOrigin.y} x2={slot.x + TILE_W / 2} y2={slot.y}
                vectorEffect="non-scaling-stroke" className={cn(LOOK[outcome].rect, "opacity-40")} />
            ))}
            <circle cx={linkOrigin.x} cy={linkOrigin.y} r={5} className="fill-primary" />
          </g>
        )}
        <rect
          ref={scanRef}
          x={0}
          y={map.viewBox.y}
          width={3}
          height={map.viewBox.h}
          visibility="hidden"
          className="fill-primary"
          pointerEvents="none"
        />
      </svg>
      {policy !== null && (
        <div className="absolute left-3 right-24 top-3 z-[5] flex w-fit max-w-[calc(100%_-_7rem)] flex-wrap items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-xs">
          <span>
            {hits > 0 ? (
              <>
                <span className="font-mono">{policy}</span>{" "}
                {t("map_filtered").replace("{n}", String(hits)).replace("{total}", String(resources.length))}
              </>
            ) : (
              t("map_policy_zero").replace("{p}", policy)
            )}
          </span>
          {linkTargets.length > 0 && (
            <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" aria-pressed={showLinks}
              onClick={() => setLinkedPolicy(showLinks ? null : policy)}>
              {t("map_show_links")}
            </Button>
          )}
          <Button ref={clearRef} variant="link" size="sm" className="h-auto p-0 text-xs" onClick={clearFilter}>
            {t("map_clear_filter")}
          </Button>
        </div>
      )}
      <div className="absolute right-3 top-3 flex gap-1">
        <Button variant="outline" size="icon" aria-label={t("map_zoom_in")} onClick={() => zoom(1 / 1.4)}>
          +
        </Button>
        <Button variant="outline" size="icon" aria-label={t("map_zoom_out")} onClick={() => zoom(1.4)}>
          −
        </Button>
      </div>
      {popRes && (
        <Details
          res={popRes}
          labels={labels}
          t={t}
          lang={lang}
          showPass={showPass}
          onTogglePass={() => setShowPass((v) => !v)}
          onClose={closePopover}
          onPickPolicy={pickPolicy}
          onRevealEvidenceSource={onRevealEvidenceSource && ((rule) => {
            if (!onRevealEvidenceSource(rule)) return false;
            // The editor reveal owns focus; closing this flow must not return it to the tile.
            setPopoverOpen(false);
            return true;
          })}
          popRef={popRef}
          closeRef={closeRef}
        />
      )}
    </div>
  );
}
