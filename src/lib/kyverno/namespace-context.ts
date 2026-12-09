import { isObj, matchSelector } from "./pattern";
import type { Obj } from "./types";

export type NamespaceLabels = Record<string, string>;
export type NamespaceSnapshots = Map<string, Map<string, NamespaceLabels>>;

export const NAMESPACE_NAME = "kubernetes.io/metadata.name";
const CONFLICT = "conflicting Namespace labels";
const MISSING = "Namespace labels were not supplied";

export function namespaceInputIndeterminate(match: boolean | string): boolean {
  return match === `namespaceSelector: ${CONFLICT}` || match === `namespaceSelector: ${MISSING}`;
}

export function rememberNamespace(
  index: NamespaceSnapshots,
  name: string,
  labels: NamespaceLabels,
) {
  const snapshot = Object.assign(Object.create(null), labels, {
    [NAMESPACE_NAME]: name,
  }) as NamespaceLabels;
  const signature = JSON.stringify(
    Object.keys(snapshot)
      .sort()
      .map((key) => [key, snapshot[key]]),
  );
  let candidates = index.get(name);
  if (!candidates) index.set(name, (candidates = new Map()));
  candidates.set(signature, snapshot);
}

/** Compare the result of the whole supported selector, not whether unrelated labels differ. */
export function namespaceLabelMatch(
  selector: Obj,
  ns: string,
  candidates: ReadonlyMap<string, NamespaceLabels> | undefined,
): boolean | string {
  if (!candidates?.size) {
    const labels = isObj(selector["matchLabels"]) ? selector["matchLabels"] : {};
    const expressions = Array.isArray(selector["matchExpressions"])
      ? selector["matchExpressions"].filter(isObj)
      : [];
    const nameLabels = Object.hasOwn(labels, NAMESPACE_NAME)
      ? { [NAMESPACE_NAME]: labels[NAMESPACE_NAME] }
      : {};
    const nameExpressions = expressions.filter((expr) => expr["key"] === NAMESPACE_NAME);
    if (
      !matchSelector(
        { matchLabels: nameLabels, matchExpressions: nameExpressions },
        { [NAMESPACE_NAME]: ns },
      )
    )
      return false;
    const needsLabels =
      Object.keys(labels).some((key) => key !== NAMESPACE_NAME) ||
      nameExpressions.length !== expressions.length;
    return needsLabels ? MISSING : true;
  }
  let expected: boolean | undefined;
  for (const labels of candidates.values()) {
    const current = matchSelector(selector, labels);
    if (expected !== undefined && current !== expected) return CONFLICT;
    expected = current;
  }
  return expected ?? false;
}
