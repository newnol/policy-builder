import { describe, expect, it } from "vitest";
import { layoutCluster, layoutMap, TILE_H, TILE_W } from "@/lib/kyverno/layout";
import type { ResourceResult } from "@/lib/kyverno/types";

const pod = (name: string, nodeName = ""): ResourceResult => ({ id: `Pod/default/${name}`, kind: "Pod", name, namespace: "default", nodeName, images: [], outcome: "passed", knownOutcome: "passed", unevaluated: 0, viaTemplate: false, nodeMissing: false, mutated: false, generated: [], results: [] });

describe("cluster grouping", () => {
  it("groups by provided node and separates unscheduled pods", () => {
    const layout = layoutCluster([pod("a", "node-a"), pod("b"), pod("c", "node-a")], "node");
    expect(layout.platforms.find((p) => p.name === "node-a")?.slots).toHaveLength(2);
    expect(layout.platforms.find((p) => p.name === "__unscheduled__")?.slots).toHaveLength(1);
  });
  it("defaults to namespace grouping", () => {
    expect(layoutCluster([pod("a", "node-a")]).platforms[0].name).toBe("default");
  });
});

it("keeps every resource in a deterministic large cluster layout", async () => {
  const { makeCluster } = await import("./fixtures/large-cluster");
  const resources = makeCluster(1000);
  const first = layoutCluster(resources, "node");
  expect(first.platforms.flatMap((p) => p.slots)).toHaveLength(1000);
  expect(layoutCluster(resources, "node")).toEqual(first);
});

describe("2D map layout", () => {
  const inside = (outer: { x: number; y: number; w: number; h: number }, x: number, y: number, w: number, h: number) =>
    x >= outer.x && y >= outer.y && x + w <= outer.x + outer.w && y + h <= outer.y + outer.h;
  const inNs = (name: string, namespace: string): ResourceResult => ({ ...pod(name), id: `Pod/${namespace}/${name}`, namespace });
  const namespaceObject = (name: string, generated: { kind: string; name: string }[]): ResourceResult => ({
    ...pod(name), id: `Namespace/${name}`, kind: "Namespace", name, namespace: "", generated,
  });

  it("lays out aggregate cards without tile geometry, even in a single large namespace", () => {
    const resources = Array.from({ length: 201 }, (_, i) => inNs(`pod-${i}`, "large"));
    const map = layoutMap(resources, "namespace", { w: 800, h: 440 });
    expect(map.groups[0]?.memberIds).toHaveLength(201);
    expect(map.groups[0]?.slots).toHaveLength(0);
    expect(map.viewBox.h).toBeLessThan(440);
  });

  it("groups by namespace in first-seen order", () => {
    const map = layoutMap([inNs("a", "x"), inNs("b", "y"), inNs("c", "x")]);
    expect(map.groups.map((g) => [g.name, g.slots.length])).toEqual([["x", 2], ["y", 1]]);
  });

  it("groups by node and separates unscheduled pods", () => {
    const map = layoutMap([pod("a", "node-a"), pod("b"), pod("c", "node-a")], "node");
    expect(map.groups.map((g) => [g.name, g.slots.length])).toEqual([["node-a", 2], ["__unscheduled__", 1]]);
  });

  it("keeps a Namespace object out of its namespace tiles but keeps its generated items", () => {
    const ns = namespaceObject("team", [{ kind: "NetworkPolicy", name: "deny-all" }]);
    const g = layoutMap([ns, inNs("a", "team")]).groups[0];
    expect(g?.namespaceId).toBe(ns.id);
    expect(g).toBeDefined();
    if (!g) return;
    expect(g.memberIds).toEqual(["Pod/team/a"]);
    expect(g.generated?.items).toEqual([{ kind: "NetworkPolicy", name: "deny-all", sourceId: "Namespace/team" }]);
  });

  it("shows a Namespace object as a tile in the __nonpod__ group in node mode", () => {
    const ns = namespaceObject("team", []);
    const g = layoutMap([ns, pod("a", "node-a")], "node").groups.find((c) => c.name === "__nonpod__");
    expect(g?.memberIds).toEqual(["Namespace/team"]);
  });

  it("places blocked tiles first, above the divider, with a caption", () => {
    const g = layoutMap([{ ...pod("a"), outcome: "blocked" }, pod("b")]).groups[0];
    expect(g).toBeDefined();
    if (!g) return;
    expect(g.slots[0]?.id).toBe("Pod/default/a");
    expect(g.divider).not.toBeNull();
    expect(g.slots[0]!.y).toBeLessThan(g.divider!.y);
    expect(g.slots[1]!.y).toBeGreaterThan(g.divider!.y);
    expect(g.blockedCaption).not.toBeNull();
  });

  it("has no caption without blocked tiles", () => {
    expect(layoutMap([pod("a")]).groups[0]?.blockedCaption).toBeNull();
  });

  it("has no divider when every tile is blocked", () => {
    expect(layoutMap([{ ...pod("a"), outcome: "blocked" }]).groups[0]?.divider).toBeNull();
  });

  it("keeps every tile inside its card and every card inside the viewBox", async () => {
    const { makeCluster } = await import("./fixtures/large-cluster");
    for (const groupBy of ["namespace", "node"] as const) {
      const map = layoutMap(makeCluster(150), groupBy);
      for (const g of map.groups) {
        expect(inside(map.viewBox, g.x, g.y, g.w, g.h)).toBe(true);
        for (const s of g.slots) expect(inside(g, s.x, s.y, TILE_W, TILE_H)).toBe(true);
      }
    }
  });

  it("does not overlap tiles in either grouping", async () => {
    const { makeCluster } = await import("./fixtures/large-cluster");
    const overlaps = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      a.x < b.x + TILE_W && b.x < a.x + TILE_W && a.y < b.y + TILE_H && b.y < a.y + TILE_H;
    for (const groupBy of ["namespace", "node"] as const) {
      const tiles = layoutMap(makeCluster(150), groupBy).groups.flatMap((g) => g.slots);
      expect(tiles).toHaveLength(150);
      for (let a = 0; a < tiles.length; a++) for (let b = a + 1; b < tiles.length; b++) {
        expect(overlaps(tiles[a]!, tiles[b]!)).toBe(false);
      }
    }
  });

  it("lays out deterministically", async () => {
    const { makeCluster } = await import("./fixtures/large-cluster");
    expect(layoutMap(makeCluster(150))).toEqual(layoutMap(makeCluster(150)));
  });

  it("fits no more cards in the first row of a narrow tall viewport than of a wide one", async () => {
    const { makeCluster } = await import("./fixtures/large-cluster");
    const firstRow = (viewport: { w: number; h: number }) =>
      layoutMap(makeCluster(150), "namespace", viewport).groups.filter((g) => g.y === 0).length;
    expect(firstRow({ w: 500, h: 900 })).toBeLessThanOrEqual(firstRow({ w: 1600, h: 500 }));
  });

  it("gives each tile a sweep fraction in (0, 1] that grows with its x", async () => {
    const { makeCluster } = await import("./fixtures/large-cluster");
    const slots = layoutMap(makeCluster(150)).groups.flatMap((g) => g.slots).sort((a, b) => a.x - b.x);
    for (const s of slots) {
      expect(s.frac).toBeGreaterThan(0);
      expect(s.frac).toBeLessThanOrEqual(1);
    }
    const fracs = slots.map((s) => s.frac);
    expect(fracs).toEqual([...fracs].sort((a, b) => a - b));
  });
});
