import { RuleEvidenceDetails } from "@/components/scene/RuleEvidenceDetails";
import { ClientOnly } from "@tanstack/react-router";
import { WorkspaceRecovery } from "./WorkspaceRecovery";
import type { RecoverySnapshot } from "@/lib/workspace-recovery";
import { ThemePicker } from "./ThemePicker";
import { Check, Play, PanelLeft, PanelLeftClose, PanelLeftOpen, Database, Server, Globe, BarChart3, Boxes, RotateCcw, FolderOpen, Download, Upload, ChevronDown, FileCode2, FilePlus2, Search, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { workloadIcon } from "@/lib/kyverno/workload-icon";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { inputOccurrenceLabel, makeT, scoreScopeLabel, type DictKey } from "@/lib/i18n";
import { evaluateWithEngine } from "@/lib/engines";
import { filterPolicyDocs, listPolicies } from "@/lib/kyverno/engine";
import { readSelection } from "@/lib/import-selection";
import { type ReviewItem } from "@/lib/import";
import {
  addWorkspaceFile,
  applyImportReview,
  compileWorkspace,
  createDefaultWorkspace,
  DEFAULT_PATHS,
  deleteWorkspaceFile,
  findFileForResource,
  findSavedResourceLocation,
  findFileForRule,
  insertExamplePolicies,
  insertExamplePolicy,
  isWorkspaceDirty,
  mapLineToFile,
  nextUntitledPath,
  policySourceMap,
  renameWorkspaceFile,
  setWorkspaceFileRole,
  toggleWorkspaceFile,
  updateWorkspaceFileContent,
  type WorkspaceEntry,
} from "@/lib/workspace";
import { parseWorkspace, serializeWorkspace } from "@/lib/workspace-file";
import { checkInputSize, RunCoordinator } from "@/lib/run-coordinator";
import { findSavedEvidenceRuleSource, findSavedNativeRuleSource } from "@/lib/native-rule-source";
import { evaluateSaveInWorker, SAVE_WORKER_ERROR, shouldUseWorkerForSave } from "@/lib/save-evaluation";
import { SAMPLE_CONTEXT, SAMPLE_RESOURCES, TEMPLATES } from "@/lib/kyverno/samples";
import { TEMPLATE_PACKS, insertTemplatePack } from "@/lib/kyverno/packs";
import type { TemplatePack } from "@/lib/kyverno/samples";
import type {
  EngineError,
  EngineInput,
  EngineOutput,
  Evaluation,
  Lang,
  Outcome,
  ResourceResult,
  Source,
} from "@/lib/kyverno/types";
import { cn } from "@/lib/utils";
import { Panel, Segmented } from "./parts";
import { ACTION_LABEL, OUTCOME_META, OUTCOMES, STATUS_META, TYPE_LABEL } from "./outcome-meta";
import { WorkspaceFiles } from "./WorkspaceFiles";
import { EditorFileChooser } from "./EditorFileChooser";
import { RequireLabelsDemo } from "./RequireLabelsDemo";
import { PolicyLibrary } from "./PolicyLibrary";
import { CoverageNote } from "./CoverageNote";
import type { RevealLineRequest } from "./YamlEditor";

const ClusterMap = lazy(() => import("@/components/scene/ClusterMap"));
const YamlEditor = lazy(() => import("./YamlEditor"));

const INITIAL: EngineInput = {
  policy: TEMPLATES[0]?.yaml ?? "",
  resources: SAMPLE_RESOURCES,
  context: SAMPLE_CONTEXT,
};
const DEFAULT_FILES: WorkspaceEntry[] = createDefaultWorkspace(INITIAL);

interface MappedError extends EngineError {
  filePath?: string;
  localLine?: number;
}

const SOURCES: Source[] = ["policy", "resources", "context"];
const BAR: Record<Outcome, string> = {
  blocked: "bg-block",
  audited: "bg-audit",
  warned: "bg-warn",
  unknown: "bg-unknown",
  passed: "bg-allow",
  unmatched: "bg-idle",
};

function safeRun(input: EngineInput) {
  try {
    return evaluateWithEngine(input);
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    return { ok: false as const, errors: [{ source: "policy" as const, message: { vi: text, en: text } }] };
  }
}

const mostSevere = (resources: ResourceResult[]): string | null => {
  for (const o of OUTCOMES) {
    const hit = resources.find((r) => r.outcome === o);
    if (hit) return hit.id;
  }
  return null;
};

function resourceGroupOf(r: ResourceResult, groupBy: "namespace" | "node"): string {
  return groupBy === "node"
    ? (r.kind === "Pod" ? r.nodeName || "__unscheduled__" : "__nonpod__")
    : (r.kind === "Namespace" ? r.name : r.namespace || "__cluster__");
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const IMPORT_NOTICES = {
  empty: { vi: "Không có tệp YAML nào được chọn.", en: "No YAML files were selected." },
  failed: { vi: "Không đọc được các tệp đã chọn. Workspace không thay đổi.", en: "Could not read this selection. Your workspace was not changed." },
} as const;

type MobilePane = "editor" | "results";

interface Props {
  lang: Lang;
  onLang: (lang: Lang) => void;
}

export function Studio({ lang, onLang }: Props) {
  const t = useMemo(() => makeT(lang), [lang]);
  const mainRef = useRef<HTMLElement>(null);
  const runNotes = useRef<HTMLDivElement>(null);
  const focusRecovery = useRef(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<MobilePane>("editor");
  const [runAnnounced, setRunAnnounced] = useState(false);
  const mobileEditorButton = useRef<HTMLButtonElement>(null);
  const mobileResultsButton = useRef<HTMLButtonElement>(null);

  const showMobilePane = (pane: MobilePane) => {
    setMobilePane(pane);
    const control = (pane === "editor" ? mobileEditorButton : mobileResultsButton).current;
    if (!control?.getClientRects().length) return;
    control.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  const [files, setFiles] = useState<WorkspaceEntry[]>(() => createDefaultWorkspace(INITIAL));
  const [appliedFiles, setAppliedFiles] = useState<WorkspaceEntry[]>(() => createDefaultWorkspace(INITIAL));
  const [activePaths, setActivePaths] = useState<Record<Source, string>>({ ...DEFAULT_PATHS });
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(() => {
    const out = safeRun(INITIAL);
    return out.ok ? out.evaluation : null;
  });
  const [errors, setErrors] = useState<MappedError[]>([]);
  const [revision, setRevision] = useState(0);
  const [tab, setTab] = useState<Source>("policy");
  const [selectedId, setSelectedId] = useState<string | null>(() => mostSevere(evaluation?.resources ?? []));
  const [reveal, setReveal] = useState<{ resource: Pick<ResourceResult, "kind" | "name" | "namespace">; request: number } | null>(null);
  const [revealRule, setRevealRule] = useState<{ policy: string; rule: string; request: number } | null>(null);
  const [revealLine, setRevealLine] = useState<RevealLineRequest | null>(null);
  const [resourceLocationUnavailable, setResourceLocationUnavailable] = useState(false);
  const [ruleSourceUnavailable, setRuleSourceUnavailable] = useState(false);
  const [editorOpen, setEditorOpen] = useState(true);
  const [editorWidth, setEditorWidth] = useState(46);
  const [query, setQuery] = useState("");
  const [groupBy, setGroupBy] = useState<"namespace" | "node">("namespace");
  const [group, setGroup] = useState("");
  const [outcomeFilter, setOutcomeFilter] = useState("all");
  const [kindFilter, setKindFilter] = useState("all");
  const [mapFiltersOpen, setMapFiltersOpen] = useState(false);
  const [scoreDetailsOpen, setScoreDetailsOpen] = useState(false);
  const activeMapFilterCount = Number(Boolean(group)) + Number(kindFilter !== "all") + Number(outcomeFilter !== "all");
  const [focusRequest, setFocusRequest] = useState(0);
  const [fitRequest, setFitRequest] = useState(0);
  const [listLimit, setListLimit] = useState(100);
  const revealResultIndex = useRef<number | null>(null);
  const [disabledPolicies, setDisabledPolicies] = useState<ReadonlySet<string>>(new Set());
  const [review, setReview] = useState<ReviewItem[] | null>(null);
  const [reviewChecked, setReviewChecked] = useState<ReadonlySet<string>>(new Set());
  const [replaceDefaults, setReplaceDefaults] = useState(true);
  const yamlFileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const importContents = useRef(new Map<string, string>());
  const wsInput = useRef<HTMLInputElement>(null);
  const examplesButton = useRef<HTMLButtonElement>(null);
  const [labelDemoOpen, setLabelDemoOpen] = useState(false);
  const openingLabelDemo = useRef(false);
  const labelDemoRunButton = useRef<HTMLButtonElement>(null);
  const [templateNotice, setTemplateNotice] = useState<
    | { kind: "added"; count: number; example: WorkspaceEntry | null }
    | { kind: "undone"; count: number }
    | { kind: "duplicate" }
    | null
  >(null);
  const [lastTemplateAdditions, setLastTemplateAdditions] = useState<readonly WorkspaceEntry[]>([]);
  const latestFiles = useRef(files);
  latestFiles.current = files;

  const [importNotice, setImportNotice] = useState<"empty" | "failed" | null>(null);
  const [readingSelection, setReadingSelection] = useState(false);
  const importOpener = useRef<HTMLButtonElement>(null);
  const readingCancel = useRef<HTMLButtonElement>(null);
  const reviewList = useRef<HTMLUListElement>(null);
  const focusReviewAfterPick = useRef(false);
  useEffect(() => {
    if (!readingSelection && focusReviewAfterPick.current) {
      focusReviewAfterPick.current = false;
      if (document.activeElement === document.body) reviewList.current?.querySelector("input")?.focus();
    }
  }, [readingSelection]);
  const pendingPick = useRef<AbortController | null>(null);
  useEffect(() => () => pendingPick.current?.abort(), []);
  const cancelPick = () => {
    if (document.activeElement === readingCancel.current) importOpener.current?.focus();
    pendingPick.current?.abort();
    pendingPick.current = null;
    setReadingSelection(false);
  };
  const onFilesPicked = async (list: FileList | null) => {
    if (!list?.length) return;
    pendingPick.current?.abort();
    const pick = new AbortController();
    pendingPick.current = pick;
    setImportNotice(null);
    setReadingSelection(true);
    try {
      const { contents, items } = await readSelection(Array.from(list), pick.signal);
      if (pick.signal.aborted) return;
      if (!items.length) {
        if (document.activeElement === readingCancel.current) importOpener.current?.focus();
        setImportNotice("empty");
        return;
      }
      importContents.current = new Map(contents);
      focusReviewAfterPick.current = document.activeElement === readingCancel.current;
      setMobilePane("editor");
      setReview(items);
      setReviewChecked(new Set(items.map(i => i.path)));
      setReplaceDefaults(true);
    } catch {
      if (!pick.signal.aborted && document.activeElement === readingCancel.current) importOpener.current?.focus();
      if (!pick.signal.aborted) setImportNotice("failed");
    } finally {
      if (pendingPick.current === pick) {
        pendingPick.current = null;
        setReadingSelection(false);
      }
    }
  };

  const confirmReview = (runNow: boolean) => {
    if (!review) return;
    const additions: { path: string; role: Source; content: string }[] = [];
    for (const item of review) {
      if (!reviewChecked.has(item.path)) continue;
      const content = importContents.current.get(item.path);
      if (content == null) continue;
      additions.push({ path: item.path, role: item.role, content });
    }
    if (!additions.length) {
      cancelPick();
      setReview(null);
      return;
    }
    const nextFiles = applyImportReview(latestFiles.current, additions, {
      replaceUntouchedDefaults: replaceDefaults,
      defaults: DEFAULT_FILES,
    });
    const firstByRole = new Map<Source, string>();
    for (const item of additions) {
      if (!firstByRole.has(item.role)) firstByRole.set(item.role, item.path);
    }
    setFiles(nextFiles);
    setActivePaths((prev) => {
      const updated = { ...prev };
      for (const [role, path] of firstByRole) updated[role] = path;
      return updated;
    });
    const firstAddition = additions[0];
    if (firstAddition) setTab(firstAddition.role);
    setExplorerOpen(true);
    cancelPick();
    setReview(null);
    if (runNow) saveExplicitly(nextFiles);
  };

  const exportWorkspace = () => {
    const compiled = compileWorkspace(latestFiles.current);
    const blob = new Blob([serializeWorkspace(compiled.input, [...disabledPolicies], latestFiles.current)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "policy-builder-workspace.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const onWorkspacePicked = async (list: FileList | null) => {
    const f = list?.[0];
    if (!f) return;
    const out = parseWorkspace(await f.text());
    if (!out.ok) {
      setErrors([{ source: "policy", message: out.error }]);
      return;
    }
    clearTemplateNotice();
    cancelPick();
    setReview(null);
    const nextDisabled = new Set(out.data.disabledPolicies);
    const nextFiles = out.data.files?.length ? out.data.files : createDefaultWorkspace(out.data.drafts);
    const firstPath = (role: Source) => nextFiles.find((entry) => entry.role === role)?.path ?? DEFAULT_PATHS[role];
    setFiles(nextFiles);
    setActivePaths({
      policy: firstPath("policy"),
      resources: firstPath("resources"),
      context: firstPath("context"),
    });
    setExplorerOpen(true);
    if (applyFiles(nextFiles, nextDisabled)) setDisabledPolicies(nextDisabled);
  };

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const runs = useRef(new RunCoordinator());
  const activeSave = useRef<AbortController | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => () => activeSave.current?.abort(), []);

  const finishRun = (
    nextFiles: WorkspaceEntry[],
    compiled: ReturnType<typeof compileWorkspace>,
    out: EngineOutput,
  ): boolean => {
    if (!out.ok) {
      const mapped: MappedError[] = out.errors.map((e) => {
        const hit = mapLineToFile(compiled.spans[e.source], e.line);
        if (!hit) return e;
        return {
          ...e,
          filePath: hit.path,
          ...(hit.line !== undefined ? { localLine: hit.line } : {}),
        };
      });
      setErrors(mapped);
      return false;
    }
    setErrors([]);
    setAppliedFiles(nextFiles);
    setEvaluation(out.evaluation);
    setRevision((r) => r + 1);
    setResourceLocationUnavailable(false);
    setRuleSourceUnavailable(false);
    setRevealLine((previous) => previous?.path !== undefined ? null : previous);
    const sameInput = compiled.input.resources === appliedCompiled.input.resources;
    setSelectedId((prev) =>
      out.evaluation.resources.some((r) => r.id === prev && (!r.inputOccurrence || sameInput))
        ? prev : mostSevere(out.evaluation.resources),
    );
    return true;
  };
  const applyFiles = (nextFiles: WorkspaceEntry[], disabled: ReadonlySet<string>): boolean => {
    activeSave.current?.abort();
    activeSave.current = null;
    setSaving(false);
    runs.current.begin();
    const compiled = compileWorkspace(nextFiles);
    const tooBig = checkInputSize(compiled.input);
    if (tooBig) {
      setErrors([{ source: "policy", message: tooBig }]);
      return false;
    }
    const out = safeRun({ ...compiled.input, policy: filterPolicyDocs(compiled.input.policy, disabled) });
    return finishRun(nextFiles, compiled, out);
  };
  const clearTemplateNotice = () => {
    setTemplateNotice(null);
    setLastTemplateAdditions([]);
  };
  const apply = (nextFiles: WorkspaceEntry[], openMobileResults = false) => {
    const ran = applyFiles(nextFiles, disabledPolicies);
    setRunAnnounced(ran);
    if (!ran) return;
    clearTemplateNotice();
    if (openMobileResults) showMobilePane("results");
  };
  const saveExplicitly = (nextFiles: WorkspaceEntry[], openMobileResults = false) => {
    const compiled = compileWorkspace(nextFiles);
    if (!shouldUseWorkerForSave(compiled.input)) {
      apply(nextFiles, openMobileResults);
      return;
    }

    activeSave.current?.abort();
    activeSave.current = null;
    const runId = runs.current.begin();
    const tooBig = checkInputSize(compiled.input);
    setRunAnnounced(false);
    if (tooBig) {
      setSaving(false);
      setErrors([{ source: "policy", message: tooBig }]);
      return;
    }

    const controller = new AbortController();
    activeSave.current = controller;
    const sourceFocus = document.activeElement;
    setErrors([]);
    setSaving(true);
    const current = () => !controller.signal.aborted && runs.current.isCurrent(runId);
    const finish = () => {
      activeSave.current = null;
      setSaving(false);
    };
    void evaluateSaveInWorker(
      { input: compiled.input, disabledPolicies: [...disabledPolicies] },
      controller.signal,
    ).then((out) => {
      if (!current()) return;
      finish();
      const ran = finishRun(nextFiles, compiled, out);
      setRunAnnounced(ran);
      if (!ran || latestFiles.current !== nextFiles) return;
      clearTemplateNotice();
      if (openMobileResults && document.activeElement === sourceFocus) showMobilePane("results");
    }).catch(() => {
      if (!current()) return;
      finish();
      setErrors([{ source: "policy", message: SAVE_WORKER_ERROR }]);
    });
  };
  const togglePolicy = (key: string) => {
    const next = new Set(disabledPolicies);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    // Policy visibility is a filter for the last run, not an implicit save.
    if (applyFiles(appliedFiles, next)) setDisabledPolicies(next);
  };

  const recoverySnapshot = useMemo<RecoverySnapshot>(() => ({
    files, appliedFiles, disabledPolicies: [...disabledPolicies], tab, activePaths,
  }), [files, appliedFiles, disabledPolicies, tab, activePaths]);

  function restoreWorkspace(snapshot: RecoverySnapshot) {
    // Restore raw drafts immediately; only the last applied files may generate results.
    activeSave.current?.abort();
    activeSave.current = null;
    const runId = runs.current.begin();
    clearTemplateNotice();
    cancelPick();
    setReview(null);
    setErrors([]);
    setEvaluation(null);
    setSelectedId(null);
    setRunAnnounced(false);
    setSaving(false);
    setReveal(null);
    setRevealRule(null);
    setRevealLine(null);
    setFiles(snapshot.files);
    setAppliedFiles(snapshot.appliedFiles);
    setActivePaths(snapshot.activePaths);
    setTab(snapshot.tab);
    const disabled = new Set(snapshot.disabledPolicies);
    setDisabledPolicies(disabled);
    const compiled = compileWorkspace(snapshot.appliedFiles);
    const sizeError = checkInputSize(compiled.input);
    if (sizeError) { setErrors([{ source: "policy", message: sizeError }]); return; }
    if (!shouldUseWorkerForSave(compiled.input)) {
      finishRun(snapshot.appliedFiles, compiled, safeRun({
        ...compiled.input, policy: filterPolicyDocs(compiled.input.policy, disabled),
      }));
      return;
    }
    const controller = new AbortController();
    activeSave.current = controller;
    setSaving(true);
    void evaluateSaveInWorker({input: compiled.input, disabledPolicies: snapshot.disabledPolicies}, controller.signal).then(out => {
      if (controller.signal.aborted || !runs.current.isCurrent(runId)) return;
      finishRun(snapshot.appliedFiles, compiled, out);
    }).catch(() => {
      if (!controller.signal.aborted && runs.current.isCurrent(runId)) setErrors([{source: "policy", message: SAVE_WORKER_ERROR}]);
    }).finally(() => {
      if (activeSave.current === controller) { activeSave.current = null; setSaving(false); }
    });
  }

  const resetWorkspace = () => {
    if (dirty && !window.confirm(t("resetConfirm"))) return;
    clearTemplateNotice();
    setRunAnnounced(false);
    showMobilePane("editor");
    const next = createDefaultWorkspace(INITIAL);
    const empty = new Set<string>();
    setFiles(next);
    setActivePaths({ ...DEFAULT_PATHS });
    setDisabledPolicies(empty);
    setExplorerOpen(false);
    cancelPick();
    setReview(null);
    setTab("policy");
    applyFiles(next, empty);
  };

  const stageTemplates = (
    entries: WorkspaceEntry[],
    additions: WorkspaceEntry[],
    example: WorkspaceEntry | null = null,
  ) => {
    if (!additions.length) {
      setTemplateNotice({ kind: "duplicate" });
      return;
    }
    setFiles(entries);
    setExplorerOpen(true);
    setLastTemplateAdditions(additions);
    setTemplateNotice({ kind: "added", count: additions.length, example });
  };

  const addExample = (tpl: { id: string; yaml: string }) => {
    const { entries, path, added } = insertExamplePolicy(latestFiles.current, tpl);
    // A duplicate is a no-op, including when the existing file is disabled.
    const example = added ? entries.find((entry) => entry.path === path) : undefined;
    stageTemplates(entries, example ? [example] : [], example);
  };

  const addExamples = (templates: readonly { id: string; yaml: string }[]) => {
    const { entries, additions } = insertExamplePolicies(latestFiles.current, templates);
    stageTemplates(entries, additions, additions.length === 1 ? additions[0] : null);
  };

  const addPack = (pack: TemplatePack) => {
    const { entries, additions } = insertTemplatePack(latestFiles.current, pack);
    stageTemplates(entries, additions);
  };

  // Entries are immutable. Only remove the exact untouched files created by
  // the last insertion, never something that the user edited or replaced.
  const pendingTemplateAdditions = files.filter((entry) => lastTemplateAdditions.includes(entry));
  const addedExample = templateNotice?.kind === "added" ? templateNotice.example : null;
  const openAddedExample = (example: WorkspaceEntry) => {
    if (!latestFiles.current.some((entry) => entry === example)) return;
    setTab("policy");
    setActivePaths((prev) => ({ ...prev, policy: example.path }));
    setEditorOpen(true);
    setReveal(null);
    setRevealRule(null);
    setRevealLine((prev) => ({
      line: 1,
      request: (prev?.request ?? 0) + 1,
      path: example.path,
      focus: true,
    }));
  };
  const undoTemplateAdd = () => {
    const next = latestFiles.current.filter((entry) => !lastTemplateAdditions.includes(entry));
    const count = latestFiles.current.length - next.length;
    if (!count) return;
    setFiles(next);
    setLastTemplateAdditions([]);
    setTemplateNotice({ kind: "undone", count });
    examplesButton.current?.focus();
  };

  const consumeRevealFocus = useCallback((completed: RevealLineRequest) => {
    // A keyed editor can finish loading after a newer jump was requested.
    // Clear only the exact request that successfully focused its document.
    setRevealLine((pending) => pending === completed ? null : pending);
  }, []);

  const cancelRevealFocus = () => {
    setRevealLine((pending) => pending?.focus ? null : pending);
  };
  const selectEditorTab = (nextTab: Source) => {
    cancelRevealFocus();
    setTab(nextTab);
  };
  const selectEditorPath = (path: string) => {
    cancelRevealFocus();
    setActivePaths((prev) => ({ ...prev, [tab]: path }));
  };

  const addFileInTab = () => {
    const path = nextUntitledPath(latestFiles.current, tab);
    const next = addWorkspaceFile(latestFiles.current, { path, role: tab, content: "", enabled: true });
    setFiles(next);
    setActivePaths((prev) => ({ ...prev, [tab]: path }));
    setExplorerOpen(true);
  };

  const jumpToResource = (
    resource: Pick<ResourceResult, "kind" | "name" | "namespace" | "sourceLine" | "inputOccurrence">,
    openEditor = true,
  ) => {
    const draft = latestFiles.current;
    const exact = findSavedResourceLocation(appliedFiles, draft, resource, appliedCompiled.spans.resources);
    const needsExact = resource.sourceLine !== undefined || resource.inputOccurrence !== undefined;
    const target = exact?.path ?? (!needsExact ? findFileForResource(draft, resource) : null);
    setResourceLocationUnavailable(!target);
    setRevealRule(null);
    if (!target) {
      setReveal(null);
      setRevealLine(null);
      return false;
    }
    setTab("resources");
    setActivePaths((prev) => ({ ...prev, resources: target }));
    if (openEditor) setEditorOpen(true);
    if (exact) {
      setReveal(null);
      setRevealLine((previous) => ({ ...exact, request: (previous?.request ?? 0) + 1 }));
    } else {
      setRevealLine(null);
      setReveal((previous) => ({ resource, request: (previous?.request ?? 0) + 1 }));
    }
    return true;
  };

  const jumpToEvidenceSource = (rule: Parameters<typeof findSavedEvidenceRuleSource>[3]) => {
    const exact = findSavedEvidenceRuleSource(appliedFiles, latestFiles.current, disabledPolicies, rule);
    if (!exact) return false;
    setRuleSourceUnavailable(false);
    showMobilePane("editor");
    setTab("policy");
    setActivePaths((prev) => ({ ...prev, policy: exact.path }));
    setEditorOpen(true);
    setReveal(null);
    setRevealRule(null);
    setRevealLine((previous) => ({ ...exact, request: (previous?.request ?? 0) + 1, focus: true }));
    return true;
  };

  const jumpToRule = (policy: string, rule: string) => {
    const drafts = latestFiles.current;
    const identity = { policy, rule };
    const native = evaluation?.policies.some((info) =>
      info.kind === "ValidatingAdmissionPolicy" && info.name === policy && info.rules > 0)
      ? findSavedNativeRuleSource(appliedFiles, drafts, disabledPolicies, identity)
      : null;
    if (native?.status === "unavailable") {
      setRuleSourceUnavailable(true);
      return;
    }
    const exact = native?.location;
    const targetPath = exact?.path ?? findFileForRule(drafts, identity);
    setRuleSourceUnavailable(false);
    showMobilePane("editor");
    setTab("policy");
    if (targetPath) setActivePaths((prev) => ({ ...prev, policy: targetPath }));
    setEditorOpen(true);
    setReveal(null);
    if (exact) {
      setRevealRule(null);
      setRevealLine((previous) => ({
        line: exact.line,
        path: exact.path,
        request: (previous?.request ?? 0) + 1,
        focus: true,
      }));
      return;
    }
    setRevealLine(null);
    setRevealRule((previous) => ({ ...identity, request: (previous?.request ?? 0) + 1 }));
  };

  const selectResource = (id: string, openEditor = true) => {
    setRuleSourceUnavailable(false);
    setSelectedId(id);
    const resource = evaluation?.resources.find((item) => item.id === id);
    if (resource) {
      setFocusRequest((v) => v + 1);
      jumpToResource(resource, openEditor);
    }
  };

  const dirty = useMemo(() => isWorkspaceDirty(files, appliedFiles), [files, appliedFiles]);
  useEffect(() => {
    if (!dirty) return;
    const warnAboutDrafts = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warnAboutDrafts);
    return () => window.removeEventListener("beforeunload", warnAboutDrafts);
  }, [dirty]);
  let saveStateLabel: DictKey = "applied";
  if (saving) saveStateLabel = "running";
  else if (dirty) saveStateLabel = "unsaved";
  const roleFiles = useMemo(() => files.filter((f) => f.role === tab), [files, tab]);
  const activeFile = roleFiles.find((f) => f.path === activePaths[tab]) ?? roleFiles[0] ?? null;
  const errorPaths = useMemo(
    () => new Set(errors.map((e) => e.filePath).filter((p): p is string => Boolean(p))),
    [errors],
  );
  const appliedCompiled = useMemo(() => compileWorkspace(appliedFiles), [appliedFiles]);
  const allPolicies = useMemo(() => listPolicies(appliedCompiled.input.policy), [appliedCompiled.input.policy]);
  const policyFilesCount = useMemo(() => files.filter((f) => f.role === "policy").length, [files]);
  const sourceByPolicy = useMemo(() => policySourceMap(appliedFiles), [appliedFiles]);
  const resources = useMemo(() => evaluation?.resources ?? [], [evaluation]);
  const score = evaluation?.score;
  const selected = resources.find((r) => r.id === selectedId) ?? null;
  const groupLabel = (name: string) => name === "__unscheduled__" ? (lang === "vi" ? "Chưa có node" : "No node")
    : name === "__nonpod__" ? (lang === "vi" ? "Tài nguyên khác" : "Other resources")
    : name === "__cluster__" ? (lang === "vi" ? "Cấp cluster" : "Cluster-scoped") : name;
  const groups = useMemo(() => [...new Set(resources.map((r) => resourceGroupOf(r, groupBy)))].sort(compareText), [resources, groupBy]);
  const kinds = useMemo(() => [...new Set(resources.map((r) => r.kind))].sort(compareText), [resources]);
  const filtered = useMemo(() => resources.filter((r) => {
    const matchesText = `${r.kind} ${r.name} ${r.namespace} ${r.nodeName ?? ""} ${r.images.join(" ")}`.toLowerCase().includes(query.toLowerCase());
    const matchesOutcome = outcomeFilter === "all" || (outcomeFilter === "flagged"
      ? ["blocked", "audited", "warned", "unknown"].includes(r.outcome) : r.outcome === outcomeFilter);
    return matchesText && matchesOutcome && (kindFilter === "all" || r.kind === kindFilter) && (!group || resourceGroupOf(r, groupBy) === group);
  }), [resources, query, outcomeFilter, kindFilter, group, groupBy]);
  const sorted = useMemo(() => [...filtered].sort((a, b) => OUTCOMES.indexOf(a.outcome) - OUTCOMES.indexOf(b.outcome)), [filtered]);
  const outcomeLabels = useMemo(
    () => Object.fromEntries(OUTCOMES.map((o) => [o, t(OUTCOME_META[o].label)])) as Record<Outcome, string>,
    [t],
  );
  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const main = mainRef.current;
    if (!main) return;
    e.preventDefault();
    const rect = main.getBoundingClientRect();
    const onMove = (moveEvent: PointerEvent) => {
      if (rect.width <= 0) return;
      const pct = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      setEditorWidth(Math.min(60, Math.max(28, Math.round(pct))));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const scoreTone =
    score?.value == null ? "text-muted-foreground" : score.value >= 90 ? "text-allow" : score.value >= 60 ? "text-audit-ink" : "text-block";

  const sampleWorkspace = !dirty && !isWorkspaceDirty(appliedFiles, DEFAULT_FILES) && disabledPolicies.size === 0;

  return (
    <div className="flex min-h-screen flex-col">
      <p role="status" aria-atomic="true" className="sr-only">
        {runAnnounced && score && t("runAnnounced").replace("{blocked}", String(score.blocked)).replace("{total}", String(score.total))}
      </p>
      <header className="sticky top-0 z-20 border-b bg-card">
        <div className="mx-auto flex max-w-[1900px] flex-wrap items-center gap-3 px-4 py-2.5">
          <div className="mr-auto flex min-w-0 items-center gap-2">
            <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden />
            <h1 className="truncate text-sm font-semibold tracking-tight text-foreground">Kyverno Policy Studio</h1>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" className="h-8 gap-1.5" ref={importOpener} data-testid="workspace-menu">
                <FolderOpen className="size-3.5" />
                {t("wsMenu")}
                <ChevronDown className="size-3 opacity-70" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56" onCloseAutoFocus={(e) => {
              if (focusRecovery.current) { e.preventDefault(); focusRecovery.current = false; document.getElementById("workspace-recovery")?.focus(); }
            }}>
              <DropdownMenuItem onSelect={() => yamlFileInput.current?.click()}>
                <FileCode2 className="mr-2 size-4" />
                {t("importYamlFiles")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => folderInput.current?.click()}>
                <FolderOpen className="mr-2 size-4" />
                {t("importFolder")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => wsInput.current?.click()}>
                <Upload className="mr-2 size-4" />
                {t("openWs")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={exportWorkspace}>
                <Download className="mr-2 size-4" />
                {t("saveWs")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => { focusRecovery.current = true; setRecoveryOpen(true); }}>
                <Database className="mr-2 size-4" aria-hidden />
                {lang === "vi" ? "Khôi phục trong trình duyệt" : "Browser recovery"}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={resetWorkspace}>
                <RotateCcw className="mr-2 size-4" />
                {t("resetWs")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <span className="hidden h-4 w-px bg-border sm:block" aria-hidden />
          <ThemePicker lang={lang} />
          <Segmented<Lang>
            label={t("langAria")}
            value={lang}
            onChange={onLang}
            options={[
              { value: "vi", label: "Tiếng Việt" },
              { value: "en", label: "English" },
            ]}
          />
          <input
            ref={yamlFileInput}
            type="file"
            multiple
            accept=".yaml,.yml"
            className="hidden"
            onChange={(e) => {
              void onFilesPicked(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={folderInput}
            type="file"
            multiple
            className="hidden"
            {...({ webkitdirectory: "" } as Record<string, string>)}
            onChange={(e) => {
              void onFilesPicked(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={wsInput}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              void onWorkspacePicked(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
        <nav aria-label={t("studioViews")} className="border-t bg-card px-4 py-1 lg:hidden">
          <div className="grid grid-cols-2 gap-1 rounded-md bg-secondary/80 p-0.5">
            <Button
              ref={mobileEditorButton}
              type="button"
              variant="ghost"
              aria-pressed={mobilePane === "editor"}
              aria-controls="studio-editor"
              onClick={() => showMobilePane("editor")}
              className={cn("h-11 min-w-0 justify-center px-2 text-xs", mobilePane === "editor" && "bg-card shadow-xs")}
            >
              <FileCode2 aria-hidden />
              {t("studioEdit")}
              {dirty && (
                <>
                  <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-audit-ink" />
                  <span className="sr-only">{t("unsaved")}</span>
                </>
              )}
            </Button>
            <Button
              ref={mobileResultsButton}
              type="button"
              variant="ghost"
              aria-pressed={mobilePane === "results"}
              aria-controls="studio-results"
              onClick={() => showMobilePane("results")}
              className={cn("h-11 min-w-0 justify-center px-2 text-xs", mobilePane === "results" && "bg-card shadow-xs")}
            >
              <BarChart3 aria-hidden />
              {t("studioResults")}
              {(dirty || (score?.blocked ?? 0) > 0) && (
                <span className="truncate rounded-sm bg-muted px-1 text-[10px] font-normal text-muted-foreground">
                  {dirty ? t("studioPrevious") : t("studioBlocked").replace("{n}", String(score?.blocked ?? 0))}
                </span>
              )}
            </Button>
          </div>
        </nav>
      </header>
      <WorkspaceRecovery lang={lang} snapshot={recoverySnapshot} open={recoveryOpen}
        setOpen={setRecoveryOpen} onClose={() => { setRecoveryOpen(false); importOpener.current?.focus(); }} onRestore={restoreWorkspace} />

      <div className="mx-auto w-full max-w-[1900px]">
        {readingSelection && (
          <div className="flex items-center gap-2 border-b px-4 py-1.5">
            <span role="status" className="text-xs">{lang === "vi" ? "Đang đọc YAML trên máy…" : "Reading YAML locally…"}</span>
            <Button size="sm" variant="ghost" ref={readingCancel} onClick={cancelPick}>{t("importCancel")}</Button>
          </div>
        )}
        {importNotice && (
          <p role="status" data-testid="import-notice" className="border-b px-4 py-2 text-xs">
            {IMPORT_NOTICES[importNotice][lang]}
          </p>
        )}
      </div>
      <main
        ref={mainRef}
        style={{ "--editor-width": editorOpen ? `${editorWidth}%` : "3rem" } as React.CSSProperties}
        className="mx-auto grid w-full max-w-[1900px] flex-1 gap-4 px-4 py-4 motion-safe:transition-[grid-template-columns] motion-safe:duration-200 motion-safe:ease-out lg:grid-cols-[var(--editor-width)_minmax(0,1fr)]"
      >
        {/* ---------- editor ---------- */}
        <section
          id="studio-editor"
          aria-label={t("studioEdit")}
          className={cn("relative min-w-0 lg:sticky lg:top-14 lg:self-start", mobilePane === "results" && "hidden lg:block")}
        >
          {editorOpen && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t("resizeEditor")}
              title={t("resizeEditor")}
              onPointerDown={startResize}
              onDoubleClick={() => setEditorWidth(46)}
              className="group absolute -right-2.5 top-2 bottom-2 z-10 hidden w-2 cursor-col-resize items-center justify-center lg:flex"
            >
              <span className="h-8 w-0.5 rounded-full bg-border transition-colors group-hover:h-12 group-hover:bg-primary/60" />
            </div>
          )}
          {!editorOpen && (
            <div className="hidden justify-center rounded-lg border bg-card lg:flex p-1.5 shadow-[0_1px_2px_oklch(0.24_0.035_258/0.04)]">
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                onClick={() => setEditorOpen(true)}
                aria-expanded={false}
                aria-controls="editor-content"
                aria-label={lang === "vi" ? "Mở editor" : "Open editor"}
              >
                <PanelLeftOpen className="size-4" />
              </Button>
            </div>
          )}
          <div id="editor-content" className={editorOpen ? "block" : "lg:hidden"}>
            <section className="overflow-hidden rounded-lg border bg-card shadow-[0_1px_2px_oklch(0.24_0.035_258/0.04)]">
              <div className="flex flex-wrap items-center gap-2 border-b px-2.5 py-2 sm:px-3">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="hidden size-8 shrink-0 lg:inline-flex"
                  onClick={() => setEditorOpen(false)}
                  aria-expanded={editorOpen}
                  aria-controls="editor-content"
                  aria-label={lang === "vi" ? "Thu gọn editor" : "Collapse editor"}
                >
                  <PanelLeftClose className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-11 gap-1.5 px-2.5 text-xs lg:h-8"
                  data-testid="toggle-file-rail"
                  aria-expanded={explorerOpen}
                  aria-label={t("toggleFileRail")}
                  onClick={() => setExplorerOpen((open) => !open)}
                >
                  <PanelLeft className="size-3.5" />
                  <span>{t("filesLabel")}</span>
                  <span className="text-[11px] tabular-nums text-muted-foreground">({files.length})</span>
                </Button>
                <div className="contents sm:ml-auto sm:flex sm:min-w-0 sm:flex-wrap sm:items-center sm:gap-2 lg:contents">
                  <PolicyLibrary lang={lang} files={files} addExamples={addExamples} />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-11 gap-1.5 text-xs lg:h-8"
                        ref={examplesButton}
                        data-testid="examples-menu"
                        aria-label={t("examples")}
                        title={t("examples")}
                      >
                        <FilePlus2 className="size-3.5" />
                        <span className="lg:sr-only xl:not-sr-only">{t("examples")}</span>
                        <ChevronDown className="hidden size-3 opacity-70 sm:block" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="w-72 max-w-[calc(100vw-2rem)]"
                      onCloseAutoFocus={(event) => {
                        if (!openingLabelDemo.current) return;
                        openingLabelDemo.current = false;
                        if (labelDemoRunButton.current) {
                          event.preventDefault();
                          labelDemoRunButton.current.focus();
                        }
                      }}
                    >
                      <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                        {t("addExampleHint")}
                      </DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      {TEMPLATES.map((tpl) => {
                        const alreadyPresent = files.some(
                          (entry) => entry.role === "policy" && entry.content.trim() === tpl.yaml.trim(),
                        );
                        return (
                          <DropdownMenuItem key={tpl.id} onSelect={() => addExample(tpl)} className="gap-2 text-xs">
                            <span className="min-w-0 flex-1 truncate">{tpl.title[lang]}</span>
                            {alreadyPresent && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
                          </DropdownMenuItem>
                        );
                      })}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        aria-controls={labelDemoOpen ? "require-labels-demo" : undefined}
                        aria-expanded={labelDemoOpen}
                        onSelect={() => {
                          openingLabelDemo.current = true;
                          setTemplateNotice((previous) =>
                            previous?.kind === "added" && previous.example
                              ? { ...previous, example: null }
                              : previous,
                          );
                          setLabelDemoOpen(true);
                        }}
                        className="text-xs"
                      >
                        {t("labelDemoTitle")}: <code>require-labels</code>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel>{t("templatePacks")}</DropdownMenuLabel>
                      <div className="px-2 pb-1 text-xs text-muted-foreground">{t("packCreateOnly")}</div>
                      {TEMPLATE_PACKS.map((pack) => (
                        <DropdownMenuItem key={pack.id} data-testid={`pack-${pack.id}`} onSelect={() => addPack(pack)} className="flex-col items-start gap-0.5">
                          <span className="font-medium">{pack.title[lang]}</span>
                          <span className="text-xs text-muted-foreground">{pack.desc[lang]}</span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button size="sm" className="ml-auto h-11 sm:ml-0 lg:ml-auto lg:h-8" aria-busy={saving} onClick={() => saveExplicitly(latestFiles.current, true)}>
                    <Play />
                    {t("save")}
                  </Button>
                </div>
              </div>
              {errors.length > 0 && (
                <div role="alert" className="border-b border-block/30 bg-block/8 px-3.5 py-2.5 text-xs">
                  <p className="font-medium text-block">{t("errTitle")}</p>
                  <ul className="mt-1 max-h-32 space-y-1 overflow-auto break-words">
                    {errors.map((e, i) => {
                      const lineNum = e.localLine ?? e.line;
                      const text = `${t(`tab_${e.source}`)}${e.filePath ? ` · ${e.filePath}` : ""}${lineNum ? ` (${t("line")} ${lineNum})` : ""}: ${e.message[lang]}`;
                      return (
                        <li key={i} className="font-mono">
                          {e.filePath ? (
                            <button
                              type="button"
                              className="max-w-full cursor-pointer text-left break-words underline decoration-dotted underline-offset-2 hover:text-primary"
                              onClick={() => {
                                setTab(e.source);
                                setActivePaths((prev) => ({ ...prev, [e.source]: e.filePath! }));
                                setEditorOpen(true);
                                setReveal(null);
                                setRevealRule(null);
                                setRevealLine((prev) => ({
                                  line: lineNum ?? 1,
                                  request: (prev?.request ?? 0) + 1,
                                  path: e.filePath!,
                                  focus: true,
                                }));
                              }}
                            >
                              {text}
                            </button>
                          ) : (
                            text
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {labelDemoOpen && (
                <RequireLabelsDemo
                  lang={lang}
                  runButton={labelDemoRunButton}
                  onClose={() => {
                    setLabelDemoOpen(false);
                    examplesButton.current?.focus();
                  }}
                />
              )}
              {sampleWorkspace && (
                <p className="border-b bg-muted/40 px-3 py-1 text-xs leading-5 text-muted-foreground">
                  <strong className="mr-1.5 font-semibold text-foreground">{t("studioSample")}</strong>
                  {t("studioSampleHint")}
                </p>
              )}
              <div className={cn(templateNotice && "flex flex-wrap items-center gap-x-2 gap-y-1 border-b bg-muted/40 px-3 py-1.5")}>
                <p role="status" aria-atomic="true" data-testid="template-notice" className="min-w-0 text-xs text-foreground">
                  {templateNotice?.kind === "added" &&
                    t(templateNotice.count === 1 ? "templateAddedOne" : "templateAdded").replace("{n}", String(templateNotice.count))}
                  {templateNotice?.kind === "duplicate" && t("templateDuplicate")}
                  {templateNotice?.kind === "undone" && t(templateNotice.count === 1 ? "templateUndoneOne" : "templateUndone").replace("{n}", String(templateNotice.count))}
                  {dirty && templateNotice && (
                    <> {t("templateSaveHint")}</>
                  )}
                </p>
                {!labelDemoOpen && addedExample && pendingTemplateAdditions.some((entry) => entry === addedExample) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-11 shrink-0 px-2 text-xs lg:h-8"
                    onClick={() => openAddedExample(addedExample)}
                  >
                    {t("openAddedExample")}
                  </Button>
                )}
                {pendingTemplateAdditions.length > 0 && (
                  <Button type="button" size="sm" variant="ghost" className="h-8 shrink-0 px-2 text-xs"
                    onClick={undoTemplateAdd} aria-label={t("templateUndoLabel")}>
                    {t("templateUndo")}
                  </Button>
                )}
              </div>
              {review && (
                <div className="border-b bg-accent p-3" data-testid="import-review">
                  <p className="text-[13px] font-semibold text-accent-foreground">{t("reviewTitle")}</p>
                  <ul ref={reviewList} className="mt-1.5 max-h-48 space-y-1 overflow-auto">
                    {review.map((item) => (
                      <li key={item.path} className="flex flex-wrap items-center gap-2 text-xs">
                        <label className="inline-flex min-w-0 items-center gap-1">
                          <input
                            type="checkbox"
                            checked={reviewChecked.has(item.path)}
                            aria-label={item.path}
                            onChange={() =>
                              setReviewChecked((prev) => {
                                const n = new Set(prev);
                                if (n.has(item.path)) n.delete(item.path);
                                else n.add(item.path);
                                return n;
                              })
                            }
                          />
                          <span className="truncate font-mono">{item.path}</span>
                        </label>
                        <select
                          aria-label={`${item.path} role`}
                          value={item.role}
                          className="h-7 rounded-md border bg-background px-1"
                          onChange={(e) =>
                            setReview((items) => items?.map((x) => (x.path === item.path ? { ...x, role: e.target.value as Source } : x)) ?? null)
                          }
                        >
                          {SOURCES.map((s) => (
                            <option key={s} value={s}>
                              {t(`tab_${s}`)}
                            </option>
                          ))}
                        </select>
                        <span className={item.error ? "font-medium text-block" : "text-muted-foreground"}>
                          {item.error ? item.error : `${item.docs} doc · ${item.kinds.join(", ") || "?"}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <label className="mt-2 inline-flex items-center gap-1.5 text-xs text-accent-foreground">
                    <input
                      type="checkbox"
                      checked={replaceDefaults}
                      onChange={(e) => setReplaceDefaults(e.target.checked)}
                    />
                    {t("replaceDefaults")}
                  </label>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" className="h-8" onClick={() => confirmReview(true)}>
                      {t("importAddRun")}
                    </Button>
                    <Button size="sm" variant="outline" className="h-8" onClick={() => confirmReview(false)}>
                      {t("importAddDraft")}
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8" onClick={() => { cancelPick(); setReview(null); }}>
                      {t("importCancel")}
                    </Button>
                  </div>
                </div>
              )}
              <div
                className={cn(
                  "grid grid-cols-1",
                  explorerOpen ? "md:grid-cols-[clamp(9.5rem,30%,12rem)_minmax(0,1fr)]" : "md:grid-cols-1",
                  "lg:h-[calc(100dvh-7.5rem)] lg:min-h-[460px]",
                )}
              >
                {explorerOpen && (
                  <WorkspaceFiles
                    role={tab}
                    entries={files}
                    appliedEntries={appliedFiles}
                    activePath={activeFile?.path ?? null}
                    errorPaths={errorPaths}
                    lang={lang}
                    t={t}
                    onChangeTab={selectEditorTab}
                    onSelect={selectEditorPath}
                    onAdd={addFileInTab}
                    onToggleEnabled={(path) => {
                      const next = toggleWorkspaceFile(latestFiles.current, path);
                      setFiles(next);
                      if (!dirty) applyFiles(next, disabledPolicies);
                    }}
                    onRename={(oldPath, newPath) => {
                      const res = renameWorkspaceFile(latestFiles.current, oldPath, newPath);
                      if (!res.ok) return res;
                      setFiles(res.entries);
                      setActivePaths((prev) => (prev[tab] === oldPath ? { ...prev, [tab]: res.path } : prev));
                      return { ok: true, path: res.path };
                    }}
                    onDelete={(path) => {
                      const wasEnabled = latestFiles.current.find((entry) => entry.path === path)?.enabled ?? false;
                      const next = deleteWorkspaceFile(latestFiles.current, path);
                      setFiles(next);
                      if (wasEnabled && !dirty) applyFiles(next, disabledPolicies);
                    }}
                  />
                )}
                <div className="flex min-h-0 min-w-0 flex-col">
                  {!explorerOpen && (
                    <div className="border-b px-2 py-1">
                      <Segmented<Source>
                        label={t("editorAria")}
                        value={tab}
                        onChange={selectEditorTab}
                        options={SOURCES.map((s) => ({ value: s, label: t(`tab_${s}`) }))}
                      />
                    </div>
                  )}
                  <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5 text-xs">
                    {activeFile ? (
                      <EditorFileChooser path={activeFile.path} files={roleFiles} vi={lang === "vi"} select={selectEditorPath}>
                        <select
                          aria-label={t("fileRoleLabel")}
                          value={activeFile.role}
                          onChange={(e) => {
                            const nextRole = e.target.value as Source;
                            const next = setWorkspaceFileRole(latestFiles.current, activeFile.path, nextRole);
                            setFiles(next);
                            setTab(nextRole);
                            setActivePaths((prev) => ({ ...prev, [nextRole]: activeFile.path }));
                            if (activeFile.enabled && !dirty) applyFiles(next, disabledPolicies);
                          }}
                          className="h-6 shrink-0 rounded border bg-background px-1.5 text-[11px] text-foreground"
                        >
                          {SOURCES.map((s) => (
                            <option key={s} value={s}>
                              {t(`tab_${s}`)}
                            </option>
                          ))}
                        </select>
                      </EditorFileChooser>
                    ) : <span className="flex-1 font-mono">{tab}.yaml</span>}
                    <p
                      data-testid="save-state"
                      className={cn("shrink-0 text-[11px] font-medium", saving || dirty ? "text-audit-ink" : "text-allow")}
                    >
                      {t(saveStateLabel)}
                    </p>
                  </div>
                  {tab === "resources" && (
                    <p className="border-b bg-muted/30 px-3 py-1 text-[11px] text-muted-foreground">{t("secretNote")}</p>
                  )}
                  <div className="h-[clamp(25rem,62dvh,42rem)] min-h-0 flex-1 lg:h-auto lg:min-h-[380px]">
                    {activeFile ? (
                      <ClientOnly fallback={null}>
                        <Suspense
                          fallback={<p className="p-3 text-sm text-muted-foreground">{t("loadingEditor")}</p>}
                        >
                          <YamlEditor
                            key={`${tab}:${activeFile.path}`}
                            reveal={tab === "resources" ? reveal : null}
                            revealRule={tab === "policy" ? revealRule : null}
                            revealLine={revealLine?.path && revealLine.path !== activeFile.path ? null : revealLine}
                            onRevealFocus={consumeRevealFocus}
                            label={t(`tab_${tab}`)}
                            value={activeFile.content}
                            onChange={(value) => setFiles((prev) => updateWorkspaceFileContent(prev, activeFile.path, value))}
                            onSave={() => saveExplicitly(latestFiles.current)}
                          />
                        </Suspense>
                      </ClientOnly>
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
                        <p>{t("noFilesInTab")}</p>
                        <Button size="sm" variant="outline" onClick={addFileInTab}>
                          <FilePlus2 className="size-3.5" />
                          {t("newFile")}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </section>
          </div>
        </section>

        {/* ---------- cluster ---------- */}
        <section
          id="studio-results"
          aria-label={t("studioResults")}
          className={cn("min-w-0 space-y-2.5", mobilePane === "editor" && "hidden lg:block")}
        >
          <section
            className="rounded-lg border bg-card px-3 py-2 shadow-[0_1px_2px_oklch(0.24_0.035_258/0.04)]"
            data-testid="score"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2.5">
                <p className={cn("text-xl font-semibold leading-none tabular-nums tracking-tight", scoreTone)} data-testid="score-value">
                  {score?.value ?? "–"}
                  <span className="text-sm font-medium text-muted-foreground">/100</span>
                </p>
                <p className="text-xs font-medium text-muted-foreground">{t("score")}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs tabular-nums text-muted-foreground">{scoreScopeLabel(t, score)}</p>
                {(score?.blocked ?? 0) > 0 && (
                  <span className="text-xs font-medium text-block-ink">
                    {t("studioBlocked").replace("{n}", String(score?.blocked ?? 0))}
                  </span>
                )}
                <Button type="button" variant="ghost" size="sm" className="h-9 gap-1 px-2 text-xs lg:h-7"
                  aria-expanded={scoreDetailsOpen} aria-controls="studio-score-breakdown"
                  onClick={() => setScoreDetailsOpen((open) => !open)}>
                  {lang === "vi" ? "Chi tiết điểm" : "Score details"}
                  <ChevronDown className={cn("size-3.5", scoreDetailsOpen && "rotate-180")} aria-hidden />
                </Button>
              </div>
            </div>
            <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              {score &&
                OUTCOMES.map((o) => {
                  const n = resources.filter((r) => r.outcome === o).length;
                  return n ? <span key={o} className={BAR[o]} style={{ width: `${(100 * n) / score.total}%` }} /> : null;
                })}
            </div>
            <ul id="studio-score-breakdown" hidden={!scoreDetailsOpen} className={cn("mt-2 flex-wrap gap-1.5", scoreDetailsOpen ? "flex" : "hidden")}>
              {OUTCOMES.map((o) => {
                const n = resources.filter((r) => r.outcome === o).length;
                const active = outcomeFilter === o;
                return (
                  <li key={o} data-outcome={o}>
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => setOutcomeFilter((cur) => (cur === o ? "all" : o))}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        active
                          ? "bg-accent font-medium text-accent-foreground ring-1 ring-primary/45"
                          : "hover:bg-muted/70",
                      )}
                    >
                      <span className={cn("size-2 rounded-xs", OUTCOME_META[o].dot)} aria-hidden />
                      <span className={cn("font-mono font-medium tabular-nums", n === 0 && !active && "text-muted-foreground")}>{n}</span>
                      <span className={active ? "text-accent-foreground" : "text-muted-foreground"}>
                        {t(OUTCOME_META[o].label)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {evaluation && <CoverageNote evaluation={evaluation} t={t} onViewNotes={() => runNotes.current?.focus()} />}
            {dirty && evaluation && (
              <p className="mt-2 text-xs font-medium text-audit-ink" data-testid="stale-note">
                {t("staleRun")}
              </p>
            )}
          </section>

          <Panel
            title={t("cluster")}
            actions={
              <Button variant="outline" size="sm" className="h-7 px-2.5 text-xs" onClick={() => setFitRequest((v) => v + 1)}>
                <RotateCcw className="size-3.5" />
                {lang === "vi" ? "Tổng quan" : "Fit view"}
              </Button>
            }
          >
            <div className="flex flex-wrap items-center gap-2 border-b bg-muted/25 px-3.5 py-2 text-xs">
              <div className="relative min-w-28 flex-1">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <input
                  className="h-10 w-full rounded-md border bg-background pr-2.5 pl-8 text-xs lg:h-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); setListLimit(100); }}
                  placeholder={lang === "vi" ? "Tìm tên, namespace, node, image..." : "Search name, namespace, node, image..."}
                  aria-label={lang === "vi" ? "Tìm tài nguyên" : "Search resources"}
                />
              </div>
              <Button type="button" variant="outline" size="sm" className="h-10 shrink-0 gap-1.5 px-2 text-xs lg:h-8"
                aria-expanded={mapFiltersOpen} aria-controls="studio-map-filters"
                onClick={() => setMapFiltersOpen((open) => !open)}>
                <SlidersHorizontal className="size-3.5" aria-hidden />
                {lang === "vi" ? "Bộ lọc" : "Filters"}
                {activeMapFilterCount > 0 && <span className="tabular-nums">({activeMapFilterCount})</span>}
              </Button>
              <output aria-atomic="true" className="tabular-nums text-muted-foreground">
                <span aria-hidden="true">{filtered.length}/{resources.length}</span>
                <span className="sr-only">
                  {lang === "vi"
                    ? `Hiển thị ${filtered.length} trong số ${resources.length} tài nguyên.`
                    : `Resources shown: ${filtered.length} of ${resources.length}.`}
                </span>
              </output>
              {(query || group || kindFilter !== "all" || outcomeFilter !== "all") && (
                <button
                  type="button"
                  className="cursor-pointer rounded px-1.5 py-1 text-xs font-medium text-primary hover:bg-accent"
                  onClick={() => { setQuery(""); setGroup(""); setKindFilter("all"); setOutcomeFilter("all"); }}
                >
                  {lang === "vi" ? "Xóa lọc" : "Clear"}
                </button>
              )}
            </div>
            <div id="studio-map-filters" hidden={!mapFiltersOpen}
              className={cn("flex-wrap items-center gap-2 border-b bg-muted/25 px-3 py-2 text-xs", mapFiltersOpen ? "flex" : "hidden")}>
              <select aria-label={lang === "vi" ? "Nhóm theo" : "Group by"} className="h-8 rounded-md border bg-background px-2 text-xs" value={groupBy} onChange={(e) => { setGroupBy(e.target.value as "namespace" | "node"); setGroup(""); }}><option value="namespace">Namespace</option><option value="node">Node</option></select>
              <select aria-label={lang === "vi" ? "Lọc nhóm" : "Filter group"} className="h-8 max-w-[160px] rounded-md border bg-background px-2 text-xs" value={group} onChange={(e) => { setGroup(e.target.value); setListLimit(100); }}><option value="">{lang === "vi" ? "Tất cả nhóm" : "All groups"}</option>{groups.map((g) => <option key={g || "cluster"} value={g}>{groupLabel(g)}</option>)}</select>
              <select aria-label={lang === "vi" ? "Lọc loại" : "Filter kind"} className="h-8 rounded-md border bg-background px-2 text-xs" value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}><option value="all">{lang === "vi" ? "Mọi loại" : "All kinds"}</option>{kinds.map((kind) => <option key={kind} value={kind}>{kind}</option>)}</select>
              <select aria-label={lang === "vi" ? "Lọc trạng thái" : "Filter outcome"} className="h-8 rounded-md border bg-background px-2 text-xs" value={outcomeFilter} onChange={(e) => setOutcomeFilter(e.target.value)}><option value="all">{lang === "vi" ? "Mọi trạng thái" : "All outcomes"}</option><option value="flagged">{lang === "vi" ? "Cần chú ý" : "Flagged"}</option>{OUTCOMES.map((o) => <option key={o} value={o}>{t(OUTCOME_META[o].label)}</option>)}</select>
            </div>
            {filtered.length === 0 && <p className="border-b px-3.5 py-2 text-xs text-muted-foreground">{lang === "vi" ? "Không có tài nguyên khớp bộ lọc." : "No resources match the current filters."}</p>}
            {filtered.length > 200 && <p className="border-b px-3.5 py-2 text-xs text-muted-foreground">{lang === "vi" ? "Đang gom nhóm để giữ hiệu năng. Bấm nhóm để xem chi tiết." : "Grouped for performance. Select a group to see details."}</p>}
            <div className="relative h-[clamp(20rem,54dvh,34rem)] bg-scene lg:h-[clamp(27rem,calc(100dvh-12rem),58rem)]">
              <Suspense
                fallback={
                  <p className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    {t("loadingScene")}
                  </p>
                }
              >
                <ClusterMap
                  resources={filtered}
                  groupBy={groupBy}
                  focusRequest={focusRequest}
                  fitRequest={fitRequest}
                  onGroupSelect={(name) => { setGroup(name); setListLimit(100); }}
                  revision={revision}
                  selectedId={selectedId}
                  onSelect={(id) => selectResource(id, false)}
                  onRevealEvidenceSource={jumpToEvidenceSource}
                  labels={{ outcome: outcomeLabels, clusterScoped: t("clusterScoped") }}
                  lang={lang}
                />
              </Suspense>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t bg-muted/25 px-3.5 py-2 text-[11px] text-muted-foreground">
              <ul aria-label={t("legend")} className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {(
                  [
                    { dot: "bg-mutate", key: "lg_mutate" },
                    { dot: "bg-generate", key: "lg_generate" },
                  ] satisfies { dot: string; key: DictKey }[]
                ).map((item) => (
                  <li key={item.key} className="flex items-center gap-1.5">
                    <span className={cn("size-2 rounded-xs", item.dot)} aria-hidden />
                    {t(item.key)}
                  </li>
                ))}
                <li>{t(evaluation?.operation === "UPDATE" ? "simUpdateNote" : "simNote")}</li>
              </ul>
              <span>{t("map_hint")}</span>
            </div>
          </Panel>

          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title={t("details")}>
              <div className="p-3.5" data-testid="details">
                {!selected && <p className="text-sm text-muted-foreground">{t("pickHint")}</p>}
                {selected && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-mono text-sm font-medium text-foreground">
                          {selected.namespace ? <span className="text-muted-foreground">{selected.namespace}/</span> : null}
                          {selected.name}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                          {selected.kind}
                          {selected.inputOccurrence && ` · ${inputOccurrenceLabel(t, selected)}`}
                          {selected.images.length ? ` · ${selected.images.join(", ")}` : ""}
                        </p>
                      </div>
                      <span className={cn("shrink-0 rounded-sm px-2 py-0.5 text-[11px] font-medium", OUTCOME_META[selected.outcome].badge)}>
                        {t(OUTCOME_META[selected.outcome].label)}
                      </span>
                    </div>
                    <p className="text-[13px] leading-relaxed text-foreground">{t(OUTCOME_META[selected.outcome].exp)}</p>
                    {resourceLocationUnavailable && (
                      <p role="status" className="text-xs text-muted-foreground">{t("staleResourceLocation")}</p>
                    )}
                    <output
                      aria-atomic="true"
                      className={cn("block text-xs text-muted-foreground", !ruleSourceUnavailable && "sr-only")}
                    >
                      {ruleSourceUnavailable ? t("unavailableRuleSource") : ""}
                    </output>
                    {selected.unevaluated > 0 && (
                      <p className="text-xs font-medium text-audit-ink">
                        {selected.unevaluated} {t("incRules")}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <WorkloadGlyph resource={selected} />
                        <span>{workloadIcon(selected.labels ?? {}, selected.images).evidence}</span>
                      </span>
                      {selected.kind === "Pod" && (
                        <span>
                          Node:{" "}
                          {selected.nodeName
                            ? selected.nodeMissing
                              ? `${selected.nodeName} (${lang === "vi" ? "không có trong input" : "not in input"})`
                              : selected.nodeName
                            : lang === "vi"
                              ? "Chưa có"
                              : "Unscheduled"}
                        </span>
                      )}
                      {selected.viaTemplate && (
                        <span>
                          {lang === "vi" ? "Từ template controller" : "Controller pod template"}
                        </span>
                      )}
                      {!!selected.owners?.length && (
                        <span>
                          Owner:{" "}
                          {selected.owners.map((o, i) => {
                            const match = resources.filter((row) => row.kind === o.kind &&
                              row.name === o.name && row.namespace === selected.namespace);
                            const owner = match[0] ?? { kind: o.kind, name: o.name, namespace: selected.namespace };
                            return (
                              <span key={i}>
                                {i > 0 ? ", " : ""}
                                {match.length > 1 ? (
                                  <span title={t("ambiguousOwner")}>{o.kind}/{o.name}</span>
                                ) : (
                                  <button
                                    type="button"
                                    className="cursor-pointer underline decoration-dotted underline-offset-2 hover:text-primary"
                                    onClick={() => {
                                      if (jumpToResource(owner)) showMobilePane("editor");
                                    }}
                                  >
                                    {o.kind}/{o.name}
                                  </button>
                                )}
                              </span>
                            );
                          })}
                        </span>
                      )}
                    </div>
                    {selected.results.length === 0 && (
                      <p className="border-t pt-2.5 text-xs text-muted-foreground">{t("noResults")}</p>
                    )}
                    {selected.results.length > 0 && (
                      <ul className="divide-y divide-border/70 border-t">
                        {selected.results.map((r, i) => (
                          <li key={i} className="py-2.5 last:pb-0">
                            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                              <button
                                type="button"
                                className="cursor-pointer truncate text-left font-mono text-xs font-medium underline decoration-dotted underline-offset-2 hover:text-primary"
                                onClick={() => {
                                  if (r.evidence?.kind === "cel") setRuleSourceUnavailable(!jumpToEvidenceSource(r));
                                  else jumpToRule(r.policy, r.rule);
                                }}
                              >
                                {r.policy}
                                {r.rule !== r.policy ? ` / ${r.rule}` : ""}
                              </button>
                              <span className={cn("shrink-0 rounded-sm px-1.5 py-0.5 text-[11px] font-medium", STATUS_META[r.status].badge)}>
                                {t(STATUS_META[r.status].label)}
                              </span>
                            </div>
                            <p className={cn("mt-0.5 text-[11px] font-medium", TYPE_LABEL[r.type].text)}>
                              {TYPE_LABEL[r.type].label}
                              {r.action && (r.type === "validate" || r.type === "verifyImages") ? ` · ${ACTION_LABEL[r.action]}` : ""}
                            </p>
                            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{r.message[lang]}</p>
                            {r.evidence && <RuleEvidenceDetails evidence={r.evidence} lang={lang} />}
                            {r.changes.map((c) => (
                              <p key={c} className="mt-1 break-all font-mono text-xs text-mutate">
                                + {c}
                              </p>
                            ))}
                          </li>
                        ))}
                      </ul>
                    )}
                    {selected.afterYaml && (
                      <div className="border-t pt-2.5" data-testid="mutation-diff">
                        <p className="text-xs font-medium text-foreground">{t("diffTitle")}</p>
                        {selected.outcome === "blocked" && (
                          <p className="mt-0.5 text-[11px] font-medium text-audit-ink">{t("hypothetical")}</p>
                        )}
                        <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                          <div className="min-w-0">
                            <p className="text-[11px] text-muted-foreground">{t("beforeYaml")}</p>
                            <pre className="mt-0.5 max-h-40 overflow-auto rounded-md bg-muted/70 p-2 font-mono text-[11px]">{selected.beforeYaml}</pre>
                          </div>
                          <div className="min-w-0">
                            <p className="text-[11px] text-muted-foreground">{t("afterYaml")}</p>
                            <pre className="mt-0.5 max-h-40 overflow-auto rounded-md bg-muted/70 p-2 font-mono text-[11px]">{selected.afterYaml}</pre>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </Panel>

            <Panel title={`${t("allResources")} (${filtered.length}/${resources.length})`}>
              <ul className="max-h-[420px] divide-y divide-border/70 overflow-auto" data-testid="resource-list">
                {sorted.slice(0, listLimit).map((r, index) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      ref={(button) => {
                        if (!button || revealResultIndex.current !== index) return;
                        revealResultIndex.current = null;
                        const list = button.closest("ul");
                        button.focus({ preventScroll: true });
                        if (list) {
                          const item = button.getBoundingClientRect();
                          const viewport = list.getBoundingClientRect();
                          if (item.bottom > viewport.bottom) list.scrollTop += item.bottom - viewport.bottom;
                          else if (item.top < viewport.top) list.scrollTop += item.top - viewport.top;
                        }
                      }}
                      aria-pressed={r.id === selectedId}
                      onClick={() => selectResource(r.id)}
                      className={cn(
                        "grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 px-3.5 py-2 text-left transition-colors duration-150 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        r.id === selectedId && "bg-accent/80",
                      )}
                    >
                      <span className={cn("size-2 rounded-xs", OUTCOME_META[r.outcome].dot)} aria-hidden />
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 truncate font-mono text-xs text-foreground">
                          <WorkloadGlyph resource={r} />
                          <span className="truncate">
                            {r.namespace ? <span className="text-muted-foreground">{r.namespace}/</span> : null}
                            <span className="font-medium">{r.name}</span>
                          </span>
                        </span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {r.kind}
                          {r.inputOccurrence && ` · ${inputOccurrenceLabel(t, r)}`}
                          {r.kind === "Pod" && r.nodeName ? ` · ${r.nodeName}` : ""}
                        </span>
                      </span>
                      <span className={cn("shrink-0 text-[11px] font-medium tabular-nums", OUTCOME_META[r.outcome].text)}>
                        {t(OUTCOME_META[r.outcome].label)}
                        {r.unevaluated > 0 && <span className="ml-1 font-semibold text-audit-ink">+{r.unevaluated}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {sorted.length > listLimit && <button type="button" className="w-full border-t p-2 text-xs text-muted-foreground underline hover:text-foreground" onClick={(event) => {
                if (event.detail === 0 && sorted.length <= listLimit + 100) {
                  revealResultIndex.current = listLimit;
                }
                setListLimit((v) => v + 100);
              }}>{lang === "vi" ? "Xem thêm" : "Show more"} ({listLimit}/{sorted.length})</button>}
            </Panel>
          </div>

          {evaluation && (
            <Panel title={t("policies")}>
              <ul className="divide-y divide-border/70 px-3.5 text-xs">
                {(allPolicies.length ? allPolicies : evaluation.policies).map((p) => {
                  const key = `${p.kind}/${p.name}`;
                  const off = disabledPolicies.has(key);
                  const srcPath = sourceByPolicy.get(key);
                  return (
                    <li key={key} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 font-mono">
                      <label className="inline-flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={!off}
                          onChange={() => togglePolicy(key)}
                          className="size-3.5 cursor-pointer accent-primary"
                          aria-label={`${key} ${lang === "vi" ? "bật/tắt trong mô phỏng" : "toggle in simulation"}`}
                        />
                        <span className={cn("font-medium", off && "text-muted-foreground line-through")}>{key}</span>
                      </label>
                      <span className="font-sans text-muted-foreground">
                        · {p.rules} {t("rulesWord")} · {p.types.map((x) => TYPE_LABEL[x].label).join(", ")}
                        {p.actions.length ? ` · ${p.actions.map((a) => ACTION_LABEL[a]).join(", ")}` : ""}
                      </span>
                      {policyFilesCount > 1 && srcPath && (
                        <button
                          type="button"
                          onClick={() => {
                            setTab("policy");
                            setActivePaths((prev) => ({ ...prev, policy: srcPath }));
                            setEditorOpen(true);
                            showMobilePane("editor");
                          }}
                          className="ml-auto cursor-pointer rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          {srcPath}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {evaluation.warnings.length > 0 && (
                <div
                  ref={runNotes}
                  role="region"
                  aria-label={t("warnings")}
                  tabIndex={-1}
                  className="scroll-mt-40 border-t bg-muted/25 px-3.5 py-2.5 text-xs"
                >
                  <p className="font-medium text-audit-ink">{t("warnings")}</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {evaluation.warnings.map((w) => (
                      <li key={w.en}>{w[lang]}</li>
                    ))}
                  </ul>
                </div>
              )}
            </Panel>
          )}
        </section>
      </main>
      <footer className="border-t bg-card/60">
        <div className="mx-auto max-w-[1900px] px-4 py-2.5">
          <a
            className="text-xs text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground"
            href="https://github.com/newnol/policy-builder/blob/main/docs/local-data.md"
            target="_blank"
            rel="noreferrer"
          >
            {t("privacyLink")}
          </a>
        </div>
      </footer>
    </div>
  );
}

function WorkloadGlyph({ resource }: { resource: ResourceResult }) {
  const identity = workloadIcon(resource.labels ?? {}, resource.images);
  const icons = { postgresql: Database, redis: Server, nginx: Globe, grafana: BarChart3, generic: Boxes };
  const Icon = icons[identity.icon];
  return <Icon className="size-4 shrink-0" aria-label={identity.icon} />;
}
