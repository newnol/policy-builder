import { expect, it } from "vitest";
import { libraryGroups } from "@/lib/kyverno/library";
import { policyReference } from "@/lib/kyverno/library-references";

it("links every distinct library template to a relevant official reference", () => {
  const ids = new Set(libraryGroups.flatMap((group) => group.items.map((item) => item.id)));
  expect(ids.size).toBeGreaterThan(30);
  const tools = new Map([
    [
      "application-field-validation",
      "https://argo-cd.readthedocs.io/en/stable/user-guide/application-specification/",
    ],
    [
      "applicationset-name-matches-project",
      "https://argo-cd.readthedocs.io/en/stable/operator-manual/applicationset/Template/",
    ],
    [
      "appproject-clusterresourceblacklist",
      "https://argo-cd.readthedocs.io/en/stable/user-guide/projects/",
    ],
    ["prevent-linkerd-pod-injection-override", "https://linkerd.io/2/features/proxy-injection/"],
    ["require-linkerd-mesh-injection", "https://linkerd.io/2/features/proxy-injection/"],
    ["verify-git-repositories", "https://fluxcd.io/flux/components/source/gitrepositories/"],
    [
      "application-prevent-default-project",
      "https://argo-cd.readthedocs.io/en/stable/user-guide/projects/",
    ],
    ["prevent-linkerd-port-skipping", "https://linkerd.io/2/reference/proxy-configuration/"],
  ]);
  for (const id of ids) {
    const ref = policyReference(id);
    if (tools.has(id)) expect(ref?.href, id).toBe(tools.get(id));
    else
      expect(ref?.href, id).toMatch(
        /^https:\/\/kubernetes\.io\/docs\/(?:concepts|reference|tasks|tutorials)\/.+/,
      );
    expect(ref?.label.en, id).toBeTruthy();
    expect(ref?.label.vi, id).toBeTruthy();
  }
  expect(policyReference("constructor")).toBeUndefined();
});

it("points beyond landing pages for specific fields and operations", () => {
  expect(policyReference("disallow-host-path")?.href).toMatch(/#hostpath$/);
  expect(policyReference("disallow-host-ports")?.href).toBe(
    "https://kubernetes.io/docs/concepts/security/pod-security-standards/#baseline",
  );
  expect(policyReference("restrict-node-port")?.href).toMatch(/#type-nodeport$/);
  expect(policyReference("require-pod-requests-limits")?.href).toMatch(/#requests-and-limits$/);
  expect(policyReference("verify-images")?.href).toMatch(/#imagepolicywebhook$/);
});
