import type { GenItem, ResourceResult } from "./types";

export const CELL = 1.5;
export const PLATFORM_H = 0.3;
const PAD = 0.7;
const GAP = 1.3;

export interface Slot {
  id: string;
  x: number;
  z: number;
  /** 0-1 position along the cluster's width; drives when the scan reaches it. */
  frac: number;
}

export interface Platform {
  name: string;
  x: number;
  z: number;
  w: number;
  d: number;
  slots: Slot[];
  generated: (GenItem & { x: number; z: number })[];
}

export interface ClusterLayout {
  platforms: Platform[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Namespace (or node) each resource lives in, in first-seen order; shared by the 3D and 2D layouts. */
export function groupResources(resources: ResourceResult[], groupBy: "namespace" | "node"): Map<string, ResourceResult[]> {
  const groups = new Map<string, ResourceResult[]>();
  for (const r of resources) {
    const home = groupBy === "node"
      ? (r.kind === "Pod" ? r.nodeName || "__unscheduled__" : "__nonpod__")
      : (r.kind === "Namespace" ? r.name : r.namespace || "__cluster__");
    const group = groups.get(home) ?? [];
    group.push(r);
    groups.set(home, group);
  }
  return groups;
}

/** One platform per namespace, resources on a grid; pure so the scene only draws it. */
export function layoutCluster(resources: ResourceResult[], groupBy: "namespace" | "node" = "namespace"): ClusterLayout {
  const groups = groupResources(resources, groupBy);
  const perRow = groups.size > 4 ? Math.ceil(groups.size / 2) : groups.size;
  const platforms: Platform[] = [];
  let x = 0;
  let z = 0;
  let rowDepth = 0;
  let i = 0;
  for (const [name, members] of groups) {
    if (i > 0 && i % perRow === 0) {
      x = 0;
      z += rowDepth + GAP;
      rowDepth = 0;
    }
    const cols = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(members.length))));
    const rows = Math.ceil(members.length / cols);
    const generated = members.flatMap((m) => m.generated).slice(0, 4);
    const back = generated.length ? 1.1 : 0;
    const w = cols * CELL + PAD;
    const d = rows * CELL + PAD + back;
    const cx = x + w / 2;
    const cz = z + d / 2;
    platforms.push({
      name,
      x: cx,
      z: cz,
      w,
      d,
      slots: members.map((m, k) => ({
        id: m.id,
        x: cx - w / 2 + PAD / 2 + CELL / 2 + (k % cols) * CELL,
        z: cz - d / 2 + back + PAD / 2 + CELL / 2 + Math.floor(k / cols) * CELL,
        frac: 0,
      })),
      generated: generated.map((g, k) => ({
        ...g,
        x: cx - w / 2 + PAD / 2 + 0.45 + k * (w - PAD - 0.9) / Math.max(generated.length - 1, 1),
        z: cz - d / 2 + 0.55,
      })),
    });
    x += w + GAP;
    rowDepth = Math.max(rowDepth, d);
    i += 1;
  }
  const minX = Math.min(0, ...platforms.map((p) => p.x - p.w / 2));
  const maxX = Math.max(1, ...platforms.map((p) => p.x + p.w / 2));
  const minZ = Math.min(0, ...platforms.map((p) => p.z - p.d / 2));
  const maxZ = Math.max(1, ...platforms.map((p) => p.z + p.d / 2));
  for (const p of platforms) for (const s of p.slots) s.frac = (s.x - minX) / (maxX - minX);
  return { platforms, minX, maxX, minZ, maxZ };
}

// 2D map units are SVG user units (≈ CSS px at zoom 1).
export const TILE_W = 164;
export const MAP_AGGREGATE_ABOVE = 200;
export const TILE_H = 40;
const TILE_GAP = 8;
const CARD_PAD = 12;
const CARD_HEAD = 40;
const CAPTION = 20;
const GEN_H = 26;
const CARD_GAP = 28;
const MARGIN = 24;

export interface MapSlot {
  id: string;
  /** Top-left corner of the tile. */
  x: number;
  y: number;
  /** 0-1 position along the map's width; drives when the scan reaches it. */
  frac: number;
}

export interface MapGroup {
  /** Namespace name, node name, "__cluster__", "__unscheduled__" or "__nonpod__". */
  name: string;
  /** Top-left corner of the card. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Ids of resources drawn as tiles in this card (excludes the Namespace object in namespace mode). */
  memberIds: string[];
  /** The Namespace represented by the card header, if present. */
  namespaceId: string | null;
  /** Blocked tiles first, then the rest, each in input order. */
  slots: MapSlot[];
  /** Baseline position of the "blocked at admission" caption; null without a blocked tile. */
  blockedCaption: { x: number; y: number } | null;
  /** Hairline between blocked and admitted tiles; null unless both exist. */
  divider: { x1: number; x2: number; y: number } | null;
  /** Footer line with every generated item of the group's resources, each tagged with its source id. */
  generated: { x: number; x2: number; y: number; items: (GenItem & { sourceId: string })[] } | null;
}

export interface ClusterMap {
  groups: MapGroup[];
  viewBox: { x: number; y: number; w: number; h: number };
}

/** Flat 2D counterpart of layoutCluster: one card per group, tiles on a grid, sized for an SVG viewBox. */
export function layoutMap(
  resources: ResourceResult[],
  groupBy: "namespace" | "node" = "namespace",
  viewport: { w: number; h: number } = { w: 1000, h: 540 },
): ClusterMap {
  const aggregate = resources.length > MAP_AGGREGATE_ABOVE;
  const cards = Array.from(groupResources(resources, groupBy), ([name, members]) =>
    makeCard(name, members, groupBy, aggregate),
  );
  const measure = (perRow: number) => {
    let w = 0;
    let h = 0;
    let rowW = 0;
    let rowH = 0;
    for (const [index, card] of cards.entries()) {
      rowW += card.w + (index % perRow === 0 ? 0 : CARD_GAP);
      rowH = Math.max(rowH, card.h);
      if ((index + 1) % perRow === 0 || index === cards.length - 1) {
        w = Math.max(w, rowW);
        h += rowH + (h ? CARD_GAP : 0);
        rowW = 0;
        rowH = 0;
      }
    }
    return { w: Math.max(1, w), h: Math.max(1, h) };
  };
  const fit = ({ w, h }: { w: number; h: number }) =>
    Math.min(viewport.w / (w + 2 * MARGIN), viewport.h / (h + 2 * MARGIN));
  let bestColumns = 1;
  let bounds = measure(bestColumns);
  // Test nearby counts for small layouts and sample wider grids for very large clusters.
  for (let columns = 2; columns <= cards.length; ) {
    const candidate = measure(columns);
    if (fit(candidate) > fit(bounds) + 1e-9) {
      bestColumns = columns;
      bounds = candidate;
    }
    if (columns === cards.length) break;
    columns = Math.min(cards.length, columns + Math.max(1, Math.floor(columns / 8)));
  }

  let x = 0;
  let y = 0;
  let rowH = 0;
  for (const [index, card] of cards.entries()) {
    if (index > 0 && index % bestColumns === 0) {
      x = 0;
      y += rowH + CARD_GAP;
      rowH = 0;
    }
    card.x = x;
    card.y = y;
    for (const slot of card.slots) {
      slot.x += x;
      slot.y += y;
      slot.frac = (slot.x + TILE_W / 2) / bounds.w;
    }
    if (card.blockedCaption) {
      card.blockedCaption.x += x;
      card.blockedCaption.y += y;
    }
    if (card.divider) {
      card.divider.x1 += x;
      card.divider.x2 += x;
      card.divider.y += y;
    }
    if (card.generated) {
      card.generated.x += x;
      card.generated.x2 += x;
      card.generated.y += y;
    }
    x += card.w + CARD_GAP;
    rowH = Math.max(rowH, card.h);
  }
  return { groups: cards, viewBox: { x: -MARGIN, y: -MARGIN, w: bounds.w + MARGIN * 2, h: bounds.h + MARGIN * 2 } };
}

function makeCard(name: string, all: ResourceResult[], groupBy: "namespace" | "node", aggregate: boolean): MapGroup {
  const namespace = groupBy === "namespace" ? all.find((r) => r.kind === "Namespace") : undefined;
  const members = namespace ? all.filter((r) => r.kind !== "Namespace") : all;
  const memberIds = members.map((r) => r.id);
  const namespaceId = namespace?.id ?? null;
  const namespaceWidth = namespace ? 280 : 0;
  if (aggregate) {
    return {
      name, x: 0, y: 0, w: 280, h: 80, memberIds, namespaceId, slots: [],
      blockedCaption: null, divider: null, generated: null,
    };
  }

  const blocked = members.filter((r) => r.outcome === "blocked");
  const admitted = members.filter((r) => r.outcome !== "blocked");
  const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(Math.max(members.length, 1)))));
  const w = Math.max(namespaceWidth, CARD_PAD * 2 + cols * TILE_W + (cols - 1) * TILE_GAP);

  const slots: MapSlot[] = [];
  let cy = CARD_HEAD;
  let blockedCaption: MapGroup["blockedCaption"] = null;
  let divider: MapGroup["divider"] = null;
  if (blocked.length) {
    blockedCaption = { x: CARD_PAD, y: cy + 10 };
    cy += CAPTION;
    slots.push(...tilesAt(blocked, cy, cols));
    cy += gridHeight(blocked.length, cols);
    if (admitted.length) {
      divider = { x1: CARD_PAD, x2: w - CARD_PAD, y: cy + 10 };
      cy += 20;
    }
  }
  slots.push(...tilesAt(admitted, cy, cols));
  cy += gridHeight(admitted.length, cols);

  const items = all.flatMap((r) => r.generated.map((g) => ({ ...g, sourceId: r.id })));
  let generated: MapGroup["generated"] = null;
  if (items.length) {
    generated = { x: CARD_PAD, x2: w - CARD_PAD, y: cy + 8, items };
    cy += GEN_H + 8;
  }
  return { name, x: 0, y: 0, w, h: cy + CARD_PAD, memberIds, namespaceId, slots, blockedCaption, divider, generated };
}

function tilesAt(list: ResourceResult[], top: number, cols: number): MapSlot[] {
  return list.map((r, k) => ({
    id: r.id,
    x: CARD_PAD + (k % cols) * (TILE_W + TILE_GAP),
    y: top + Math.floor(k / cols) * (TILE_H + TILE_GAP),
    frac: 0,
  }));
}

function gridHeight(n: number, cols: number): number {
  return n ? Math.ceil(n / cols) * (TILE_H + TILE_GAP) - TILE_GAP : 0;
}
