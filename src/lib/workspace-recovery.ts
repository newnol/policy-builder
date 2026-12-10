import type { Source } from "./kyverno/types";
import type { WorkspaceEntry } from "./workspace";

export interface RecoverySnapshot {
  files: WorkspaceEntry[];
  appliedFiles: WorkspaceEntry[];
  disabledPolicies: string[];
  tab: Source;
  activePaths: Record<Source, string>;
}
export interface RecoveryRecord { version: 1; revision: string; snapshot: RecoverySnapshot }
export const RECOVERY_FLAG = "policy-builder.browser-recovery.v1";
const STORE = "recovery";
const KEY = "workspace";
const sources = ["policy", "resources", "context"] as const;
const isSource = (v: unknown): v is Source => (sources as readonly unknown[]).includes(v);
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const smallText = (v: unknown): v is string => typeof v === "string" && v.length <= 4096;
function filesSize(value: unknown): number {
  if (!Array.isArray(value) || value.length > 1024) return Infinity;
  const paths = new Set<string>();
  let size = 0;
  for (const item of value) {
    if (!object(item) || !smallText(item["path"]) || !item["path"].trim() || paths.has(item["path"])
        || !isSource(item["role"]) || typeof item["enabled"] !== "boolean" || typeof item["content"] !== "string") return Infinity;
    paths.add(item["path"]);
    size += item["content"].length + item["path"].length;
  }
  return size;
}
export function validRecovery(value: unknown): value is RecoverySnapshot {
  if (!object(value) || !isSource(value["tab"])) return false;
  const paths = value["activePaths"], disabled = value["disabledPolicies"];
  return object(paths) && sources.every(s => smallText(paths[s]))
    && Array.isArray(disabled) && disabled.length <= 4096 && disabled.every(smallText)
    && filesSize(value["files"]) + filesSize(value["appliedFiles"]) + disabled.reduce((n: number, s: string) => n + s.length, 0) <= 4_000_000;
}
export class RecoveryConflict extends Error {}

// One atomic slot. Check the generation and mutate it in the SAME IDB transaction.
export function mayReplace(current: unknown, expected: string | null): boolean {
  return current === undefined ? expected === null : object(current) && typeof current["revision"] === "string" && current["revision"] === expected;
}
function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("policy-builder-recovery", 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onerror = () => reject(new Error("Storage unavailable"));
    req.onblocked = () => reject(new Error("Storage blocked"));
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => db.close(); resolve(db); };
  });
}
async function transact<T>(mode: IDBTransactionMode, operate: (store: IDBObjectStore, current: unknown) => T): Promise<T> {
  const db = await openStore();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const store = tx.objectStore(STORE);
      let result: T;
      let problem: unknown;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(problem instanceof Error ? problem : new Error("Storage write failed"));
      const req = store.get(KEY);
      req.onsuccess = () => {
        try { result = operate(store, req.result); }
        catch (error) { problem = error; tx.abort(); }
      };
    });
  } finally { db.close(); }
}
export function readRecovery(): Promise<RecoveryRecord | null> {
  return transact("readonly", (_store, current) => {
    if (current === undefined) return null;
    if (!object(current) || current["version"] !== 1 || typeof current["revision"] !== "string" || !validRecovery(current["snapshot"])) {
      throw new Error("Invalid recovery record");
    }
    return {version: 1, revision: current["revision"], snapshot: current["snapshot"]};
  });
}
export async function writeRecovery(snapshot: RecoverySnapshot, expected: string | null): Promise<string> {
  if (!validRecovery(snapshot)) throw new Error("Recovery record exceeds limits");
  return transact("readwrite", (store, current) => {
    if (!mayReplace(current, expected)) throw new RecoveryConflict();
    const revision = crypto.randomUUID();
    store.put({ version: 1, revision, snapshot } satisfies RecoveryRecord, KEY);
    return revision;
  });
}
export function forgetRecovery(): Promise<void> {
  return transact("readwrite", store => { store.delete(KEY); });
}
