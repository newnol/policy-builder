import { expect, it } from "vitest";
import { libraryGroups } from "@/lib/kyverno/library";
import { policyReference } from "@/lib/kyverno/library-references";

it("links every distinct library template to a relevant chapter on kubernetes.io", () => {
  const ids = new Set(libraryGroups.flatMap((group) => group.items.map((item) => item.id)));
  expect(ids.size).toBeGreaterThan(30);
  for (const id of ids) {
    const ref = policyReference(id);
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
