type Obj = Record<string, unknown>;
const isObj = (input: unknown): input is Obj => typeof input === "object" && input !== null && !Array.isArray(input);
const VERSION = "policy.linkerd.io/v1beta1";
const kinds = new Map([["servers", "Server"], ["httproutes", "HTTPRoute"]]);
const namespaceName = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const resourceName = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;
const MAX_LISTS = 64;
const MAX_ITEMS = 256;
const MAX_BYTES = 256_000;
const key = (resource: string, namespace: string) => JSON.stringify([resource, namespace]);
type ListTable = ReadonlyMap<string, readonly Obj[] | null>;

export function parseResourceLists(docs: Obj[]): ListTable {
  const table = new Map<string, readonly Obj[] | null>();
  let count = 0;
  for (const doc of docs) {
    if (doc["kind"] !== undefined || doc["apiVersion"] !== undefined || !Array.isArray(doc["resourceLists"])) continue;
    for (const entry of doc["resourceLists"]) {
      if (++count > MAX_LISTS) return new Map();
      if (!isObj(entry) || entry["apiVersion"] !== VERSION || typeof entry["resource"] !== "string" ||
          !kinds.has(entry["resource"]) || typeof entry["namespace"] !== "string" || !namespaceName.test(entry["namespace"])) continue;
      const id = key(entry["resource"], entry["namespace"]);
      const kind = kinds.get(entry["resource"]);
      const items = entry["items"];
      if (table.has(id) || entry["complete"] !== true ||
          Object.keys(entry).some(k => !["apiVersion", "resource", "namespace", "complete", "items"].includes(k)) ||
          !Array.isArray(items) || items.length > MAX_ITEMS) {
        table.set(id, null);
        continue;
      }
      const seen = new Set<string>();
      const valid = items.every(item => {
        if (!isObj(item) || item["apiVersion"] !== VERSION || item["kind"] !== kind || !isObj(item["metadata"])) return false;
        const { namespace, name } = item["metadata"];
        if (namespace !== entry["namespace"] || typeof name !== "string" || !resourceName.test(name) || seen.has(name)) return false;
        seen.add(name);
        return true;
      });
      if (!valid) { table.set(id, null); continue; }
      try {
        table.set(id, JSON.stringify(items).length <= MAX_BYTES ? items : null);
      } catch {
        table.set(id, null);
      }
    }
  }
  return table;
}

export class OfflineResourceList {
  readonly #table: ListTable;
  readonly #namespace: string;

  constructor(table: ListTable, namespace: string) {
    this.#table = table;
    this.#namespace = namespace;
  }

  list(apiVersion: string, resource: string, namespace: string): { items: readonly Obj[] } {
    if (apiVersion !== VERSION || !kinds.has(resource) || !namespace || namespace !== this.#namespace)
      throw new Error("resource.List: only same-namespace Linkerd servers and httproutes are supported");
    const items = this.#table.get(key(resource, namespace));
    if (!items) throw new Error("resource.List: missing, incomplete or ambiguous snapshot");
    return { items };
  }
}
