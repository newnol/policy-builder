import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import ClusterMap, { type ClusterMapProps } from "@/components/scene/ClusterMap";
import { DICT } from "@/lib/i18n";
import type { Lang, Outcome, ResourceResult, RuleResult } from "@/lib/kyverno/types";

afterEach(cleanup);

const LABELS = {
  outcome: {
    blocked: "Blocked",
    audited: "Reported",
    warned: "Warned",
    passed: "Compliant",
    unknown: "Not evaluated",
    unmatched: "Out of scope",
  } satisfies Record<Outcome, string>,
  clusterScoped: "Cluster-scoped",
};

const rule = (policy: string, name: string, action: RuleResult["action"], status: RuleResult["status"], type: RuleResult["type"] = "validate"): RuleResult => ({
  policy,
  rule: name,
  type,
  action,
  status,
  message: { vi: `${name} (vi)`, en: `${name} message` },
  changes: [],
});

const resource = (
  kind: string,
  name: string,
  namespace: string,
  outcome: Outcome,
  results: RuleResult[],
  extra: Partial<ResourceResult> = {},
): ResourceResult => ({
  id: namespace ? `${kind}/${namespace}/${name}` : `${kind}/${name}`,
  kind,
  name,
  namespace,
  outcome,
  knownOutcome: outcome,
  unevaluated: 0,
  mutated: false,
  generated: [],
  results,
  images: [],
  viaTemplate: false,
  nodeMissing: false,
  ...extra,
});

/** demo: web (blocked), api (passing), worker (audit fail); pay: db (error); cluster: viewer (no results). */
const CLUSTER: ResourceResult[] = [
  resource("Pod", "web", "demo", "blocked", [
    rule("no-latest", "check-tag", "Enforce", "fail"),
    rule("add-defaults", "set-labels", "Enforce", "mutated", "mutate"),
    rule("add-defaults", "require-probes", "Audit", "pass"),
  ], { mutated: true, nodeName: "node-1" }),
  resource("Pod", "api", "demo", "passed", [
    rule("no-latest", "check-tag", "Enforce", "pass"),
    rule("require-team", "check-team", "Audit", "pass"),
  ], { nodeName: "node-1" }),
  resource("Pod", "worker", "demo", "audited", [
    rule("require-team", "check-team", "Audit", "fail"),
  ], { nodeName: "node-2" }),
  resource("Pod", "db", "pay", "unknown", [
    rule("require-team", "check-team", "Audit", "error"),
  ], { unevaluated: 1 }),
  resource("ClusterRole", "viewer", "", "unmatched", []),
];

type HarnessProps = Partial<ClusterMapProps> & { resources?: ResourceResult[] };

/** Keeps selectedId in state the way Studio does, and forwards selections to the spy. */
function Harness({ onSelect = vi.fn(), ...props }: HarnessProps & { onSelect?: (id: string) => void }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  return (
    <ClusterMap
      resources={CLUSTER}
      revision={0}
      groupBy="namespace"
      focusRequest={0}
      fitRequest={0}
      onGroupSelect={vi.fn()}
      labels={LABELS}
      lang="en"
      {...props}
      selectedId={selectedId}
      onSelect={(id) => {
        setSelectedId(id);
        onSelect(id);
      }}
    />
  );
}

function renderMap(props: HarnessProps & { onSelect?: (id: string) => void } = {}) {
  return render(<Harness {...props} />);
}

const tile = (label: RegExp) => screen.getByRole("button", { name: label });

describe("ClusterMap groups", () => {
  it("renders one group per namespace plus the cluster-scoped group", () => {
    renderMap();

    const groupNames = screen
      .getAllByRole("group")
      .map((g) => g.getAttribute("aria-label"))
      .filter((name) => name !== DICT.map_aria.en);
    expect(groupNames.sort()).toEqual(["Cluster-scoped", "demo", "pay"]);
  });
});

describe("ClusterMap namespace cards", () => {
  it.each(["blocked", "unknown"] as const)("shows and opens a %s Namespace verdict on its card", (outcome) => {
    const onSelect = vi.fn();
    const namespace = resource("Namespace", "demo", "", outcome, [
      rule("check-namespace", "require-team", "Enforce", outcome === "blocked" ? "fail" : "error"),
    ]);
    renderMap({ resources: [namespace], onSelect });

    const card = screen.getByRole("group", { name: "demo" });
    fireEvent.click(within(card).getByRole("button", { name: `Namespace demo: ${LABELS.outcome[outcome]}` }));

    expect(onSelect).toHaveBeenCalledWith(namespace.id);
    expect(within(screen.getByRole("dialog", { name: "demo" })).getByText(LABELS.outcome[outcome])).toBeInTheDocument();
  });
});

describe("ClusterMap tiles", () => {
  it("names each resource tile with its kind, name and outcome label", () => {
    renderMap();

    expect(tile(/Pod web.*Blocked/)).toBeInTheDocument();
    expect(tile(/Pod api.*Compliant/)).toBeInTheDocument();
    expect(tile(/Pod db.*Not evaluated/)).toBeInTheDocument();
  });

  it("calls onSelect with the tile id and opens a dialog named after the resource", () => {
    const onSelect = vi.fn();
    renderMap({ onSelect });

    fireEvent.click(tile(/Pod web/));

    expect(onSelect).toHaveBeenCalledWith("Pod/demo/web");
    expect(screen.getByRole("dialog", { name: "web" })).toBeInTheDocument();
  });
});

describe("ClusterMap dialog", () => {
  it("shows structured validation evidence for a non-Pod resource", () => {
    const failure: RuleResult = {
      ...rule("deploy-policy", "deploy-rule", "Enforce", "fail"),
      evidence: { kind: "cel", validationIndex: 1, expression: "object.spec.replicas > 1" },
    };
    renderMap({ resources: [resource("Deployment", "frontend", "demo", "blocked", [failure])] });
    fireEvent.click(tile(/Deployment frontend/));
    const evidence = within(screen.getByRole("region", { name: "Explain result" }));
    expect(evidence.getByText("object.spec.replicas > 1")).toBeInTheDocument();
  });

  it("explains the actual Enforce failure rather than an earlier Audit failure and flags incomplete coverage", () => {
    renderMap({ resources: [resource("Pod", "test", "demo", "blocked", [
      rule("audit-first", "report-tag", "Audit", "fail"),
      rule("enforce-next", "reject-tag", "Enforce", "fail"),
      rule("unknown-yet", "cannot-check", "Enforce", "error"),
    ], { unevaluated: 1 })] });
    fireEvent.click(tile(/Pod test/));

    const explanation = within(screen.getByRole("region", { name: "Explain result" }));
    expect(explanation.getByText("Applied simulation run")).toBeInTheDocument();
    expect(explanation.getByText("An Enforce violation would block this resource.")).toBeInTheDocument();
    expect(explanation.getByText("enforce-next / reject-tag")).toBeInTheDocument();
    expect(explanation.getByText(/reject-tag message/)).toBeInTheDocument();
    expect(explanation.getByText("Rules not simulated: 1.")).toBeInTheDocument();
    expect(explanation.queryByText(/audit-first|unknown-yet/)).not.toBeInTheDocument();
  });

  it.each([
    ["audited", "Audit", "fail", /Audit violation.*not blocked/],
    ["warned", "Warn", "fail", /Warn violation.*not block/],
    ["unknown", "Enforce", "error", /could not determine a complete result/],
    ["unmatched", null, "skipped", /No rule was applied to this resource/],
  ] as const)("describes %s with its existing evidence only", (outcome, action, status, summary) => {
    const known = { ...rule("the-policy", "the-rule", action, status), changes: ["PRIVATE"] };
    renderMap({ resources: [resource("Pod", "test", "demo", outcome, [known], {
      unevaluated: status === "error" ? 1 : 0,
    })] });
    fireEvent.click(tile(/Pod test/));

    const explanation = within(screen.getByRole("region", { name: "Explain result" }));
    expect(explanation.getByText(summary)).toBeInTheDocument();
    expect(explanation.getByText("the-policy / the-rule")).toBeInTheDocument();
    expect(explanation.getByText(/the-rule message/)).toBeInTheDocument();
    expect(explanation.queryByText(/PRIVATE/)).not.toBeInTheDocument();
  });

  it("prefers a recorded mutation over a passing rule for a compliant Pod", () => {
    renderMap({ resources: [resource("Pod", "test", "demo", "passed", [
      rule("passing-policy", "check", "Enforce", "pass"),
      { ...rule("mutation-policy", "add", null, "mutated", "mutate"), changes: ["PRIVATE"] },
    ])] });
    fireEvent.click(tile(/Pod test/));

    const explanation = within(screen.getByRole("region", { name: "Explain result" }));
    expect(explanation.getByText("mutation-policy / add")).toBeInTheDocument();
    expect(explanation.getByText(/add message/)).toBeInTheDocument();
    expect(explanation.queryByText(/passing-policy|PRIVATE/)).not.toBeInTheDocument();
  });

  it("localizes the explanation and does not guess why a rule failed without a reason", () => {
    const noMessage = { ...rule("guessed-cause", "some-rule", "Enforce", "fail"), message: { en: "", vi: "" } };
    renderMap({ lang: "vi", resources: [resource("Pod", "test", "demo", "blocked", [noMessage])] });
    fireEvent.click(tile(/Pod test/));

    const explanation = within(screen.getByRole("region", { name: "Giải thích kết quả" }));
    expect(explanation.getByText("Một vi phạm Enforce sẽ chặn tài nguyên này.")).toBeInTheDocument();
    expect(explanation.getByText(/không có lý do chi tiết/)).toBeInTheDocument();
  });

  it("lists failing and mutated policies and hides passing ones behind a count button", () => {
    renderMap();
    fireEvent.click(tile(/Pod web/));
    const dialog = screen.getByRole("dialog", { name: "web" });

    expect(within(dialog).getByRole("button", { name: /no-latest/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /add-defaults/ })).toBeInTheDocument();
    expect(within(dialog).queryByText("require-probes")).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: DICT.map_more_pass.en.replace("{n}", "1") }));

    expect(within(dialog).getByText("require-probes")).toBeInTheDocument();
  });

  it("closes on Escape", () => {
    renderMap();
    fireEvent.click(tile(/Pod web/));
    expect(screen.getByRole("dialog", { name: "web" })).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("ignores Escape pressed outside the map and closes on Escape from the dialog", () => {
    render(
      <>
        <button type="button">Outside</button>
        <Harness />
      </>,
    );
    fireEvent.click(tile(/Pod web/));

    fireEvent.keyDown(screen.getByRole("button", { name: "Outside" }), { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "web" })).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes from its close button", () => {
    renderMap();
    fireEvent.click(tile(/Pod web/));

    fireEvent.click(screen.getByRole("button", { name: DICT.map_close.en }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("ClusterMap policy filter", () => {
  it("filters the map in place when a policy is picked in the dialog", () => {
    renderMap();
    fireEvent.click(tile(/Pod web/));
    fireEvent.click(within(screen.getByRole("dialog", { name: "web" })).getByRole("button", { name: /no-latest/ }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(tile(/Pod worker/)).toHaveAttribute("aria-disabled", "true");
    expect(tile(/Pod web/)).not.toHaveAttribute("aria-disabled");
    expect(screen.getByText(DICT.map_filtered.en.replace("{n}", "2").replace("{total}", "5"))).toBeInTheDocument();
  });

  it("removes every disabled tile when the filter is cleared", () => {
    renderMap();
    fireEvent.click(tile(/Pod web/));
    fireEvent.click(within(screen.getByRole("dialog", { name: "web" })).getByRole("button", { name: /no-latest/ }));

    fireEvent.click(screen.getByRole("button", { name: DICT.map_clear_filter.en }));

    const tiles = screen.getAllByRole("button", { name: /^(Pod|ClusterRole) / });
    expect(tiles).toHaveLength(5);
    tiles.forEach((t) => expect(t).not.toHaveAttribute("aria-disabled"));
  });

  it("shows the filtered policy's own result on each tile", () => {
    renderMap({ policy: "require-team" });

    expect(tile(/Pod web/)).toHaveAttribute("aria-disabled", "true");
    expect(tile(/Pod worker.*Reported/)).toBeInTheDocument();
    expect(tile(/Pod db.*Not evaluated/)).toBeInTheDocument();
  });

  it("uses the same policy verdict and rules in the tile and its details", () => {
    renderMap({ policy: "add-defaults" });
    fireEvent.click(tile(/Pod web.*Compliant/));

    const dialog = screen.getByRole("dialog", { name: "web" });
    expect(within(dialog).getByText("Compliant")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /no-latest/ })).not.toBeInTheDocument();
    const explanation = within(within(dialog).getByRole("region", { name: "Explain result" }));
    expect(explanation.getByText(/No violation was found/)).toBeInTheDocument();
    expect(explanation.queryByText(/no-latest/)).not.toBeInTheDocument();
  });

  it("says the policy matches nothing when no resource matches it", () => {
    renderMap({ policy: "ghost" });

    expect(screen.getByText(DICT.map_policy_zero.en.replace("{p}", "ghost"))).toBeInTheDocument();
  });
});

describe("ClusterMap grouping by node", () => {
  it("puts pods without a node under the unscheduled group and non-pods under the non-pod group", () => {
    renderMap({ groupBy: "node" });

    expect(within(screen.getByRole("group", { name: DICT.map_unscheduled.en })).getByRole("button", { name: /Pod db/ })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: DICT.map_nonpod.en })).getByRole("button", { name: /ClusterRole viewer/ })).toBeInTheDocument();
  });
});

describe("ClusterMap language", () => {
  it("names the zoom buttons in Vietnamese when lang is vi", () => {
    renderMap({ lang: "vi" as Lang });

    expect(screen.getByRole("button", { name: DICT.map_zoom_in.vi })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: DICT.map_zoom_out.vi })).toBeInTheDocument();
  });
});

describe("ClusterMap aggregate mode", () => {
  const LARGE: ResourceResult[] = Array.from({ length: 201 }, (_, i) => {
    const namespace = ["alpha", "beta", "gamma"][i % 3] ?? "alpha";
    return resource("Pod", `p-${i}`, namespace, "passed", []);
  });

  it("keeps only the selected matching pod reachable, opens its evidence and returns focus", () => {
    const picked = LARGE[200]!;
    const data = [...LARGE.slice(0, -1), { ...picked, outcome: "blocked" as const, results: [rule("gate", "check", "Enforce", "fail")] }];
    const props: ClusterMapProps = { resources: data, selectedId: picked.id, onSelect: vi.fn(), revision: 1,
      groupBy: "namespace", focusRequest: 0, fitRequest: 0, onGroupSelect: vi.fn(), labels: LABELS, lang: "en" };
    const view = render(<ClusterMap {...props} />);
    const selected = screen.getByRole("button", { name: /Pod p-200.*Blocked/ });
    expect(screen.getAllByRole("button", { name: /^Pod / })).toEqual([selected]);
    fireEvent.keyDown(selected, { key: "Enter" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(selected).toHaveFocus();
    view.rerender(<ClusterMap {...props} policy="unrelated" />);
    expect(screen.queryAllByRole("button", { name: /^Pod / })).toHaveLength(0);
  });

  it("replaces pod tiles with one button per namespace group", () => {
    const onGroupSelect = vi.fn();
    renderMap({ resources: LARGE, onGroupSelect });

    expect(screen.queryAllByRole("button", { name: /^Pod / })).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /^alpha:/ }));

    expect(onGroupSelect).toHaveBeenCalledWith("alpha");
  });
});

describe("ClusterMap policy links", () => {
  it("opts in for the active policy and clears when the policy changes", () => {
    const { container, rerender } = renderMap({ policy: "no-latest" });
    const label = DICT.map_show_links.en;
    const toggle = screen.getByRole("button", { name: label, pressed: false });
    expect(container.querySelector("[data-policy-links]")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: label, pressed: true })).toBe(toggle);
    const links = container.querySelector("[data-policy-links]")!;
    expect(links.querySelectorAll("line")).toHaveLength(2);
    expect(links).toHaveAttribute("aria-hidden", "true");
    expect(links.querySelector("[role], [tabindex]")).toBeNull();
    rerender(<Harness policy="require-team" />);
    expect(container.querySelector("[data-policy-links]")).toBeNull();
    expect(screen.getByRole("button", { name: label, pressed: false })).toBeInTheDocument();
  });

  it.each([[24, true], [25, false], [201, false]] as const)("bounds overlay availability for %i matches", (n, available) => {
    const resources = Array.from({ length: n }, (_, i) => resource("Pod", `p-${i}`, "demo", "passed", [
      rule("gate", "check", "Enforce", "pass"),
    ]));
    renderMap({ resources, policy: "gate" });
    expect(!!screen.queryByRole("button", { name: DICT.map_show_links.en })).toBe(available);
  });
});

describe("ClusterMap zoom bounds", () => {
  const viewBox = () => screen.getByRole("group", { name: DICT.map_aria.en })
    .getAttribute("viewBox")!.split(" ").map(Number);

  it("zooms out from the fitted view for a one-Pod cluster", () => {
    renderMap({ resources: [CLUSTER[0]!] });
    const before = viewBox();
    fireEvent.click(screen.getByRole("button", { name: DICT.map_zoom_out.en }));
    expect(viewBox()[2]).toBeGreaterThan(before[2]!);
  });

  it("fits a tall non-aggregate map to the viewport aspect ratio and can reveal tile names", () => {
    const resources = Array.from({ length: 200 }, (_, i) => resource("Pod", `sample-${i}`, "demo", "passed", []));
    renderMap({ resources });
    const [, , w, h] = viewBox();
    expect(w! / h!).toBeCloseTo(1000 / 540);
    expect(screen.queryByText("sample-0")).not.toBeInTheDocument();

    const zoomIn = screen.getByRole("button", { name: DICT.map_zoom_in.en });
    for (let i = 0; i < 15; i++) fireEvent.click(zoomIn);
    expect(screen.getByText("sample-0")).toBeInTheDocument();
  });
});

describe("ClusterMap fit state", () => {
  it("marks the root as fitted once mounted", () => {
    const { container } = renderMap();

    expect(container.firstElementChild).toHaveAttribute("data-map-fitted");
  });
});

describe("ClusterMap filter guards", () => {
  it("makes an off tile unfocusable and ignores its clicks", () => {
    const onSelect = vi.fn();
    renderMap({ policy: "no-latest", onSelect });

    const off = tile(/Pod worker/);
    expect(off).toHaveAttribute("tabindex", "-1");
    expect(off).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(off);

    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the generated footer of an off resource inert", () => {
    const withGenerated = CLUSTER.map((r) => (r.id === "Pod/demo/worker" ? { ...r, generated: [{ kind: "NetworkPolicy", name: "deny-all" }] } : r));
    renderMap({ resources: withGenerated, policy: "no-latest" });

    const footer = screen.getByRole("button", { name: new RegExp(`^${DICT.map_generated.en}`) });
    expect(footer).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(footer);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the view box when a tile is selected and a policy is then picked", () => {
    renderMap();
    const svg = screen.getByRole("group", { name: DICT.map_aria.en });
    const before = svg.getAttribute("viewBox");

    fireEvent.click(tile(/Pod web/));
    fireEvent.click(within(screen.getByRole("dialog", { name: "web" })).getByRole("button", { name: /no-latest/ }));

    expect(svg.getAttribute("viewBox")).toBe(before);
  });

  it("restores the fitted view box when fitRequest changes", () => {
    const { rerender } = renderMap();
    const svg = screen.getByRole("group", { name: DICT.map_aria.en });
    const fitted = svg.getAttribute("viewBox");

    fireEvent.click(screen.getByRole("button", { name: DICT.map_zoom_in.en }));
    expect(svg.getAttribute("viewBox")).not.toBe(fitted);

    rerender(<Harness fitRequest={1} />);
    expect(svg.getAttribute("viewBox")).toBe(fitted);
  });

  it("closes the dialog when its resource is removed and does not reopen it when the resource returns", () => {
    const { rerender } = renderMap();
    fireEvent.click(tile(/Pod web/));
    expect(screen.getByRole("dialog", { name: "web" })).toBeInTheDocument();

    rerender(<Harness resources={CLUSTER.filter((r) => r.id !== "Pod/demo/web")} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    rerender(<Harness resources={CLUSTER} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("names tiles and the dialog close button in Vietnamese when lang is vi", () => {
    const labelsVi = { ...LABELS, outcome: { ...LABELS.outcome, blocked: "Bị chặn" } };
    renderMap({ lang: "vi", labels: labelsVi });

    expect(tile(/Pod web.*Bị chặn/)).toBeInTheDocument();
    fireEvent.click(tile(/Pod web/));

    expect(screen.getByRole("button", { name: DICT.map_close.vi })).toBeInTheDocument();
  });
});

describe("ClusterMap focus pan", () => {
  const svgEl = () => screen.getByRole("group", { name: DICT.map_aria.en });
  const viewBoxOf = (): [number, number, number, number] => {
    const [x = 0, y = 0, w = 0, h = 0] = svgEl().getAttribute("viewBox")?.split(" ").map(Number) ?? [];
    return [x, y, w, h];
  };

  /** Zoom to the minimum width so some tiles are partly outside the view. */
  const zoomIn = () => {
    for (let i = 0; i < 8; i++) fireEvent.click(screen.getByRole("button", { name: DICT.map_zoom_in.en }));
  };

  /** A tile whose rect is not fully inside the current viewBox, read from the DOM. */
  const tileNearEdge = () => {
    const [vx, vy, vw, vh] = viewBoxOf();
    return Array.from(document.querySelectorAll("[data-id]")).find((el) => {
      const r = el.querySelector("rect");
      if (!r) return false;
      const x = Number(r.getAttribute("x"));
      const y = Number(r.getAttribute("y"));
      const w = Number(r.getAttribute("width"));
      const h = Number(r.getAttribute("height"));
      return x < vx || y < vy || x + w > vx + vw || y + h > vy + vh;
    });
  };

  it("pans the view on keyboard focus so a partly visible tile fits", () => {
    renderMap();
    zoomIn();
    const [x, y, w, h] = viewBoxOf();
    const el = tileNearEdge();
    expect(el).toBeDefined();

    fireEvent.keyDown(el!, { key: "Tab" });
    fireEvent.focus(el!);

    const [nx, ny, nw, nh] = viewBoxOf();
    expect(nx !== x || ny !== y).toBe(true);
    expect([nw, nh]).toEqual([w, h]);
  });

  it("does not move the view when a partly visible tile is clicked", () => {
    renderMap();
    zoomIn();
    const before = svgEl().getAttribute("viewBox");
    const el = tileNearEdge();
    expect(el).toBeDefined();

    fireEvent.pointerDown(el!);
    fireEvent.focus(el!);
    fireEvent.click(el!);

    expect(svgEl().getAttribute("viewBox")).toBe(before);
  });

  it("does not move the view when a click on the map also sends a focus request, as Studio does", () => {
    function StudioLike() {
      const [selectedId, setSelectedId] = useState<string | null>(null);
      const [focusRequest, setFocusRequest] = useState(0);
      return (
        <ClusterMap resources={CLUSTER} revision={0} groupBy="namespace" focusRequest={focusRequest} fitRequest={0}
          onGroupSelect={vi.fn()} labels={LABELS} lang="en" selectedId={selectedId}
          onSelect={(id) => { setSelectedId(id); setFocusRequest((v) => v + 1); }} />
      );
    }
    render(<StudioLike />);
    zoomIn();
    const before = svgEl().getAttribute("viewBox");
    const el = tileNearEdge();
    expect(el).toBeDefined();

    fireEvent.pointerDown(el!);
    fireEvent.click(el!);

    expect(svgEl().getAttribute("viewBox")).toBe(before);
  });

  it("does not move the view when a touch tap focuses a partly visible tile", () => {
    renderMap();
    zoomIn();
    fireEvent.keyDown(screen.getByRole("button", { name: DICT.map_zoom_in.en }), { key: "Tab" });
    const before = svgEl().getAttribute("viewBox");
    const el = tileNearEdge();
    expect(el).toBeDefined();

    fireEvent.pointerDown(el!, { pointerType: "touch" });
    fireEvent.focus(el!);
    fireEvent.click(el!);

    expect(svgEl().getAttribute("viewBox")).toBe(before);
  });
});

describe("ClusterMap policy focus and drag", () => {
  it("moves focus to the filter chip's clear button after a policy is picked", () => {
    renderMap();
    fireEvent.click(tile(/Pod web/));
    fireEvent.click(within(screen.getByRole("dialog", { name: "web" })).getByRole("button", { name: /no-latest/ }));

    expect(document.activeElement).toBe(screen.getByRole("button", { name: DICT.map_clear_filter.en }));
  });

  it("still selects a tile after a drag on the map", async () => {
    const onSelect = vi.fn();
    renderMap({ onSelect });
    const svg = screen.getByRole("group", { name: DICT.map_aria.en });
    // jsdom has no screen matrix or pointer capture; stub them so the drag branch runs.
    Object.assign(svg, { getScreenCTM: () => ({ a: 1, d: 1 }), setPointerCapture: () => {} });

    fireEvent.pointerDown(svg, { clientX: 0, clientY: 0 });
    fireEvent.pointerMove(svg, { clientX: 40, clientY: 0 });
    fireEvent.pointerUp(svg, { clientX: 40, clientY: 0 });
    // The drag's own click was not delivered; the flag resets on the next macrotask.
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.click(tile(/Pod web/));

    expect(onSelect).toHaveBeenCalledWith("Pod/demo/web");
    expect(screen.getByRole("dialog", { name: "web" })).toBeInTheDocument();
  });
});
