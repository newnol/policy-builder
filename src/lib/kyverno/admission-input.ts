import { gvr } from "./admission-attachments";
import { isObj } from "./pattern";
import type { Obj } from "./types";

export type AdmissionInput = { operation: "CREATE" } |
  { operation: "UPDATE"; oldObject: Obj; namespace: string };

const hasName = (item: unknown): item is Obj => isObj(item) && typeof item["metadata"] === "object" &&
  isObj(item["metadata"]) && typeof item["metadata"]["name"] === "string" && Boolean(item["metadata"]["name"]);

function requestNamespace(doc: Obj, clusterScoped: boolean): string | null {
  const ns = (doc["metadata"] as Obj)["namespace"];
  if (ns !== undefined && typeof ns !== "string") return null;
  if (clusterScoped) return ns ? null : "";
  return ns || "default";
}

function identityProblem(before: Obj, after: Obj): string | undefined {
  const oldMeta = before["metadata"] as Obj;
  const newMeta = after["metadata"] as Obj;
  if (typeof after["apiVersion"] !== "string" || typeof after["kind"] !== "string" ||
      after["apiVersion"] !== before["apiVersion"] || after["kind"] !== before["kind"] ||
      oldMeta["name"] !== newMeta["name"])
    return "UPDATE before and after must have the same apiVersion, kind, and metadata.name";
  const oldUid = oldMeta["uid"];
  const newUid = newMeta["uid"];
  if ([oldUid, newUid].some(uid => uid !== undefined && (typeof uid !== "string" || !uid.trim())))
    return "UPDATE metadata.uid must be a nonempty string when provided";
  if (oldUid !== undefined && newUid !== undefined && oldUid !== newUid)
    return "UPDATE before and after metadata.uid identify different object instances";
  return undefined;
}

export function readAdmissionInput(
  context: Obj[], resources: Obj[], skippedResources: number,
): AdmissionInput | string {
  const entries = context.filter(doc => Object.hasOwn(doc, "admission"));
  if (!entries.length) return { operation: "CREATE" };
  if (entries.length !== 1) return "Context must contain exactly one admission block";
  const block = entries[0]!["admission"];
  if (!isObj(block) || block["operation"] !== "UPDATE" ||
      Object.keys(block).some(key => key !== "operation" && key !== "oldObject"))
    return "Use admission.operation: UPDATE and admission.oldObject only, or omit admission for CREATE";
  const after = resources[0];
  const before = block["oldObject"];
  if (resources.length !== 1 || skippedResources || !hasName(after) || !hasName(before))
    return "UPDATE requires one Resources manifest and one complete admission.oldObject manifest";
  const identityError = identityProblem(before, after);
  if (identityError) return identityError;
  const info = gvr(after["apiVersion"], after["kind"], context);
  if (!info) return "UPDATE resource scope is unknown; provide its served CRD in Context";
  const namespace = requestNamespace(after, info[1]);
  if (namespace === null || namespace !== requestNamespace(before, info[1]))
    return "UPDATE before and after must have the same valid namespace for their resource scope";
  return { operation: "UPDATE", oldObject: before, namespace };
}
