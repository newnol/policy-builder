import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { layoutMap, TILE_H, TILE_W, type MapSlot } from "@/lib/kyverno/layout";
import type { ResourceResult } from "@/lib/kyverno/types";
import { DEFAULT_VIEWPORT, FAR_SCALE, fitView, panTo, type ViewBox, zoomView } from "./cluster-map-helpers";

export interface UseClusterMapViewportOptions {
  resources: ResourceResult[];
  groupBy: "namespace" | "node";
  shownById: Map<string, ResourceResult>;
  selectedId: string | null;
  focusRequest: number;
  fitRequest: number;
  revision: number;
  popOpen: boolean;
  onDismissPopover: () => void;
}

export function useClusterMapViewport({
  resources,
  groupBy,
  shownById,
  selectedId,
  focusRequest,
  fitRequest,
  revision,
  popOpen,
  onDismissPopover,
}: UseClusterMapViewportOptions) {
  const rootRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const scanRef = useRef<SVGRectElement>(null);
  const dragRef = useRef<{ x: number; y: number; view: ViewBox } | null>(null);
  const draggedRef = useRef(false);
  const dragTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Last input on the map; only keyboard focus may pan the view. Never reset by a timer, so touch compat focus is covered.
  const lastInputRef = useRef<"keyboard" | "pointer" | null>(null);
  const handledFocus = useRef(focusRequest);
  const clickedIdRef = useRef<string | null>(null);

  const [viewport, setViewport] = useState(DEFAULT_VIEWPORT);
  const [fitted, setFitted] = useState(false);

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
  const fittedView = useMemo(() => fitView(map.viewBox, viewport), [map, viewport]);
  const [vb, setVb] = useState<ViewBox>(fittedView);
  const maxW = fittedView.w * 2;
  const endX = map.viewBox.x + map.viewBox.w;
  const far = Math.min(viewport.w / vb.w, viewport.h / vb.h) < FAR_SCALE;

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

  useEffect(() => () => clearTimeout(dragTimer.current), []);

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
    if (popOpen && e.target instanceof Element && !e.target.closest('[role="button"]')) onDismissPopover();
  };

  const zoom = (k: number) => setVb((prev) => zoomView(prev, k, { x: prev.x + prev.w / 2, y: prev.y + prev.h / 2 }, maxW));

  // Keyboard focus pans (never zooms) so a partly visible tile sits fully inside the view.
  // A pointer or touch tap never moves the map; only focus that follows keyboard input may pan it.
  const revealTile = ({ x, y }: MapSlot) => {
    if (lastInputRef.current !== "keyboard") return;
    setVb((prev) => ({ ...prev, x: panTo(x, TILE_W, prev.x, prev.w), y: panTo(y, TILE_H, prev.y, prev.h) }));
  };

  return {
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
  };
}
