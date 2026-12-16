import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { makeT } from "@/lib/i18n";
import { MAP_AGGREGATE_ABOVE, TILE_W, type MapGroup } from "@/lib/kyverno/layout";
import type { ResourceResult } from "@/lib/kyverno/types";
import { cn } from "@/lib/utils";
import {
  asPolicy,
  type ClusterMapProps,
  findTile,
  groupName,
  LOOK,
  MAX_POLICY_LINKS,
  POP_GAP,
} from "./cluster-map-helpers";
import ClusterMapCard from "./ClusterMapCard";
import ClusterMapDetails from "./ClusterMapDetails";
import ClusterMapTile from "./ClusterMapTile";
import { useClusterMapViewport } from "./useClusterMapViewport";

export type { ClusterMapProps };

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
  deltaById,
}: ClusterMapProps) {
  const t = useMemo(() => makeT(lang), [lang]);
  const popRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);
  // Bumped on each tile open so the close button takes focus once the popover has rendered.
  const [openSeq, setOpenSeq] = useState(0);
  const [showPass, setShowPass] = useState(false);
  // Bumped on each policy pick so the filter chip's clear button takes focus once it has rendered.
  const [chipSeq, setChipSeq] = useState(0);
  const [internalPolicy, setInternalPolicy] = useState<string | null>(null);
  const policy = controlledPolicy !== undefined ? controlledPolicy : internalPolicy;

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

  const popRes = popoverOpen && selectedId !== null ? (shownById.get(selectedId) ?? null) : null;
  const popOpen = popRes !== null;

  const {
    rootRef,
    svgRef,
    scanRef,
    lastInputRef,
    clickedIdRef,
    map,
    viewport,
    vb,
    fitted,
    far,
    onPointerDown,
    onPointerMove,
    endDrag,
    onClickCapture,
    zoom,
    revealTile,
  } = useClusterMapViewport({
    resources,
    groupBy,
    shownById,
    selectedId,
    focusRequest,
    fitRequest,
    revision,
    popOpen,
    onDismissPopover: () => setPopoverOpen(false),
  });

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
  }, [popOpen, selectedId, rootRef]);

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
  }, [popOpen, selectedId, vb, viewport, showPass, map, byId, rootRef]);

  // Under the active policy, a resource it did not match: its tile is dimmed and must not open.
  const isOff = (id: string) => !shownById.has(id);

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
            <ClusterMapCard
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
                    <ClusterMapTile
                      key={slot.id}
                      slot={slot}
                      res={shown ?? raw}
                      off={shown === null}
                      delta={deltaById?.get(slot.id)}
                      groupBy={groupBy}
                      far={far}
                      selected={slot.id === selectedId}
                      labels={labels}
                      t={t}
                      onOpen={openTile}
                      onFocus={() => revealTile(slot)}
                    />
                  ))}
            </ClusterMapCard>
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
        <ClusterMapDetails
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
