import { evaluateWithEngine } from "@/lib/engines";
import { SAMPLE_CONTEXT, SAMPLE_RESOURCES, TEMPLATES } from "@/lib/kyverno/samples";
import type { EngineError, EngineInput, Outcome, ResourceResult, Source } from "@/lib/kyverno/types";
import { createDefaultWorkspace, type WorkspaceEntry } from "@/lib/workspace";
import { OUTCOMES } from "./outcome-meta";

export interface MappedError extends EngineError {
  filePath?: string;
  localLine?: number;
}

export type MobilePane = "editor" | "results";

export type TemplateNotice =
  | { kind: "added"; count: number; example: WorkspaceEntry | null }
  | { kind: "undone"; count: number }
  | { kind: "duplicate" }
  | null;

export const INITIAL: EngineInput = {
  policy: TEMPLATES[0]?.yaml ?? "",
  resources: SAMPLE_RESOURCES,
  context: SAMPLE_CONTEXT,
};

export const DEFAULT_FILES: WorkspaceEntry[] = createDefaultWorkspace(INITIAL);

export const SOURCES: Source[] = ["policy", "resources", "context"];

export const BAR: Record<Outcome, string> = {
  blocked: "bg-block",
  audited: "bg-audit",
  warned: "bg-warn",
  unknown: "bg-unknown",
  passed: "bg-allow",
  unmatched: "bg-idle",
};

export const IMPORT_NOTICES = {
  empty: { vi: "Không có tệp YAML nào được chọn.", en: "No YAML files were selected." },
  failed: { vi: "Không đọc được các tệp đã chọn. Workspace không thay đổi.", en: "Could not read this selection. Your workspace was not changed." },
} as const;

export function safeRun(input: EngineInput) {
  try {
    return evaluateWithEngine(input);
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    return { ok: false as const, errors: [{ source: "policy" as const, message: { vi: text, en: text } }] };
  }
}

export const mostSevere = (resources: ResourceResult[]): string | null => {
  for (const o of OUTCOMES) {
    const hit = resources.find((r) => r.outcome === o);
    if (hit) return hit.id;
  }
  return null;
};

export function resourceGroupOf(r: ResourceResult, groupBy: "namespace" | "node"): string {
  return groupBy === "node"
    ? (r.kind === "Pod" ? r.nodeName || "__unscheduled__" : "__nonpod__")
    : (r.kind === "Namespace" ? r.name : r.namespace || "__cluster__");
}

export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function groupDisplayLabel(name: string, lang: "vi" | "en"): string {
  if (name === "__unscheduled__") return lang === "vi" ? "Chưa có node" : "No node";
  if (name === "__nonpod__") return lang === "vi" ? "Tài nguyên khác" : "Other resources";
  if (name === "__cluster__") return lang === "vi" ? "Cấp cluster" : "Cluster-scoped";
  return name;
}
