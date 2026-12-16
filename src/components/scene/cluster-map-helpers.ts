import { Ban, Check, CircleHelp, Flag, Minus, Pencil, Plus, TriangleAlert, type LucideIcon } from "lucide-react";
import type { KeyboardEvent } from "react";
import type { DictKey, T } from "@/lib/i18n";
import type { Action, Lang, Outcome, ResourceResult, RuleResult } from "@/lib/kyverno/types";
import type { DeltaKind, ResourceDelta } from "@/lib/kyverno/what-if";

export type EvidenceSourceActions = {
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
  lang?: Lang | undefined;
  /** Controlled policy filter; when undefined the map keeps its own filter state. */
  policy?: string | null | undefined;
  onPolicyChange?: ((policy: string | null) => void) | undefined;
  deltaById?: ReadonlyMap<string, ResourceDelta> | undefined;
}

export const DELTA_LABEL_KEY: Partial<Record<DeltaKind, DictKey>> = {
  "newly-blocked": "deltaNewlyBlocked",
  "newly-flagged": "deltaNewlyFlagged",
  "newly-compliant": "deltaNewlyCompliant",
  "severity-up": "deltaSeverityUp",
  "severity-down": "deltaSeverityDown",
  added: "deltaAdded",
};

export const DELTA_GLYPH: Partial<Record<DeltaKind, { symbol: string; fill: string }>> = {
  "newly-blocked": { symbol: "+!", fill: "fill-block-ink" },
  "newly-flagged": { symbol: "+?", fill: "fill-audit-ink" },
  "newly-compliant": { symbol: "-✓", fill: "fill-allow-ink" },
  "severity-up": { symbol: "↑", fill: "fill-audit-ink" },
  "severity-down": { symbol: "↓", fill: "fill-allow-ink" },
  added: { symbol: "+", fill: "fill-primary" },
};

export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Status looks; the rect classes are the tile fill and stroke, `text` the icon ink, `fill` the caption ink.
export const LOOK: Record<Outcome, { rect: string; dash?: string; icon: LucideIcon; text: string; fill: string }> = {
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

export const HEADER_ORDER: Outcome[] = ["blocked", "unknown", "audited", "warned"];
export const DEFAULT_VIEWPORT = { w: 1000, h: 540 };
export const FAR_SCALE = 0.62;
export const PAD = 12;
export const MAX_POLICY_LINKS = 24;
export const POP_GAP = 10;
export const FOCUS_RING = "outline-none focus-visible:[&>rect]:stroke-ring focus-visible:[&>rect]:stroke-[3.5]";

/** Fit the content into the viewport; never scale above 1:1 by expanding the box around its centre. */
export function fitView(box: ViewBox, viewport: { w: number; h: number }): ViewBox {
  const scale = Math.min(1, viewport.w / box.w, viewport.h / box.h);
  const w = viewport.w / scale;
  const h = viewport.h / scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** The view origin that puts [pos, pos+size] fully inside [start, start+span] with a margin; `start` when it already fits. */
export function panTo(pos: number, size: number, start: number, span: number): number {
  const m = 24;
  if (pos < start) return pos - m;
  if (pos + size > start + span) return pos + size + m - span;
  return start;
}

/** Zoom by k around point p, keeping p fixed on screen; width clamped to [180, maxW]. */
export function zoomView(prev: ViewBox, k: number, p: { x: number; y: number }, maxW: number): ViewBox {
  const w = Math.min(maxW, Math.max(180, prev.w * k));
  const s = w / prev.w;
  return { x: p.x - (p.x - prev.x) * s, y: p.y - (p.y - prev.y) * s, w, h: prev.h * s };
}

/** The resource as one policy saw it: its outcome, mutation and unsimulated count come from that policy's rules only. */
export function asPolicy(res: ResourceResult, policy: string): ResourceResult | null {
  const rs = res.results.filter((r) => r.policy === policy);
  if (!rs.length) return null;
  const failed = (action: Action) => rs.some((r) => r.status === "fail" && r.action === action);
  let outcome: Outcome = "passed";
  if (failed("Enforce")) outcome = "blocked";
  else if (failed("Audit")) outcome = "audited";
  else if (failed("Warn")) outcome = "warned";
  else if (rs.some((r) => r.status === "error")) outcome = "unknown";
  else if (rs.every((r) => r.status === "skipped")) outcome = "unmatched";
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
export function findTile(root: HTMLElement | null, id: string | null): HTMLElement | SVGElement | null {
  if (!root || id === null) return null;
  return Array.from(root.querySelectorAll<HTMLElement | SVGElement>("[data-id]")).find((el) => el.getAttribute("data-id") === id) ?? null;
}

/** Icon and ink for one rule result; a fail takes its look from the action that makes it fail. */
export function ruleLook(r: RuleResult): { icon: LucideIcon; ink: string } {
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

export function groupName(name: string, labels: ClusterMapProps["labels"], t: T): string {
  if (name === "__cluster__") return labels.clusterScoped;
  if (name === "__unscheduled__") return t("map_unscheduled");
  if (name === "__nonpod__") return t("map_nonpod");
  return name;
}

export function onKey(action: () => void) {
  return (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      action();
    }
  };
}
