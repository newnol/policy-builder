import { compareStrings } from "./policy-canonical";
import type { Evaluation, Outcome, ResourceResult } from "./types";

export interface WhatIfBaseline {
  evaluation: Evaluation;
  pinnedAt: string;
}

export type DeltaKind =
  | "newly-blocked"
  | "newly-flagged"
  | "newly-compliant"
  | "severity-up"
  | "severity-down"
  | "added"
  | "removed"
  | "unchanged";

export interface ResourceDelta {
  id: string;
  kind: string;
  name: string;
  namespace: string;
  beforeOutcome: Outcome | null;
  afterOutcome: Outcome | null;
  delta: DeltaKind;
}

export interface WhatIfDiff {
  beforeScore: number | null;
  afterScore: number | null;
  scoreDelta: number | null;
  newlyBlocked: number;
  newlyFlagged: number;
  newlyCompliant: number;
  severityChanged: number;
  added: number;
  removed: number;
  changedCount: number;
  deltas: ResourceDelta[];
  byId: Map<string, ResourceDelta>;
}

const OUTCOME_RANK: Record<Outcome, number> = {
  blocked: 5,
  unknown: 4,
  audited: 3,
  warned: 2,
  passed: 1,
  unmatched: 0,
};

const FLAGGED_OUTCOMES = new Set<Outcome>(["blocked", "unknown", "audited", "warned"]);

const DELTA_PRIORITY: readonly DeltaKind[] = [
  "newly-blocked",
  "newly-flagged",
  "severity-up",
  "added",
  "severity-down",
  "newly-compliant",
  "removed",
  "unchanged",
];

function classifyDelta(before: Outcome | null, after: Outcome | null): DeltaKind {
  if (before === null && after !== null) return "added";
  if (before !== null && after === null) return "removed";
  if (before === null || after === null || before === after) return "unchanged";
  if (before !== "blocked" && after === "blocked") return "newly-blocked";
  if (FLAGGED_OUTCOMES.has(before) && after === "passed") return "newly-compliant";
  if (!FLAGGED_OUTCOMES.has(before) && FLAGGED_OUTCOMES.has(after)) return "newly-flagged";
  return OUTCOME_RANK[after] > OUTCOME_RANK[before] ? "severity-up" : "severity-down";
}

export function computeWhatIfDiff(baseline: Evaluation, current: Evaluation): WhatIfDiff {
  const beforeMap = new Map<string, ResourceResult>(baseline.resources.map((r) => [r.id, r]));
  const afterMap = new Map<string, ResourceResult>(current.resources.map((r) => [r.id, r]));
  const ids = [...new Set([...beforeMap.keys(), ...afterMap.keys()])].sort(compareStrings);

  let newlyBlocked = 0;
  let newlyFlagged = 0;
  let newlyCompliant = 0;
  let severityChanged = 0;
  let added = 0;
  let removed = 0;
  const deltas: ResourceDelta[] = [];

  for (const id of ids) {
    const prev = beforeMap.get(id) ?? null;
    const next = afterMap.get(id) ?? null;
    const sample = next ?? prev;
    if (!sample) continue;

    const beforeOutcome = prev?.outcome ?? null;
    const afterOutcome = next?.outcome ?? null;
    const delta = classifyDelta(beforeOutcome, afterOutcome);

    switch (delta) {
      case "newly-blocked":
        newlyBlocked += 1;
        break;
      case "newly-flagged":
        newlyFlagged += 1;
        break;
      case "newly-compliant":
        newlyCompliant += 1;
        break;
      case "severity-up":
      case "severity-down":
        severityChanged += 1;
        break;
      case "added":
        added += 1;
        break;
      case "removed":
        removed += 1;
        break;
      case "unchanged":
        break;
    }

    deltas.push({
      id,
      kind: sample.kind,
      name: sample.name,
      namespace: sample.namespace,
      beforeOutcome,
      afterOutcome,
      delta,
    });
  }

  deltas.sort((a, b) => {
    const pa = DELTA_PRIORITY.indexOf(a.delta);
    const pb = DELTA_PRIORITY.indexOf(b.delta);
    if (pa !== pb) return pa - pb;
    return compareStrings(a.id, b.id);
  });

  const beforeScore = baseline.score.value;
  const afterScore = current.score.value;
  const scoreDelta = beforeScore !== null && afterScore !== null ? afterScore - beforeScore : null;
  const changedCount = newlyBlocked + newlyFlagged + newlyCompliant + severityChanged + added + removed;

  return {
    beforeScore,
    afterScore,
    scoreDelta,
    newlyBlocked,
    newlyFlagged,
    newlyCompliant,
    severityChanged,
    added,
    removed,
    changedCount,
    deltas,
    byId: new Map(deltas.map((d) => [d.id, d])),
  };
}
