import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { makeT, type DictKey } from "@/lib/i18n";
import { listPolicies } from "@/lib/kyverno/engine";
import { buildKyvernoTestManifest, buildMarkdownReport } from "@/lib/kyverno/export-reports";
import { insertTemplatePack } from "@/lib/kyverno/packs";
import { extractPolicyDocsByKey } from "@/lib/kyverno/parity-ledger";
import type { TemplatePack } from "@/lib/kyverno/samples";
import type { Evaluation, Lang, Outcome, ResourceResult, Source } from "@/lib/kyverno/types";
import { computeWhatIfDiff, type WhatIfBaseline } from "@/lib/kyverno/what-if";
import { findSavedEvidenceRuleSource, findSavedNativeRuleSource } from "@/lib/native-rule-source";
import { cn } from "@/lib/utils";
import {
  addWorkspaceFile,
  compileWorkspace,
  createDefaultWorkspace,
  DEFAULT_PATHS,
  deleteWorkspaceFile,
  findFileForResource,
  findFileForRule,
  findSavedResourceLocation,
  insertExamplePolicies,
  insertExamplePolicy,
  isWorkspaceDirty,
  nextUntitledPath,
  policySourceMap,
  renameWorkspaceFile,
  setWorkspaceFileRole,
  toggleWorkspaceFile,
  updateWorkspaceFileContent,
  type WorkspaceEntry,
} from "@/lib/workspace";
import ClusterMapPanel from "./ClusterMapPanel";
import { OUTCOME_META, OUTCOMES } from "./outcome-meta";
import PoliciesPanel from "./PoliciesPanel";
import ResourceDetailsPanel from "./ResourceDetailsPanel";
import ResourceListPanel from "./ResourceListPanel";
import ScoreCard from "./ScoreCard";
import {
  compareText,
  DEFAULT_FILES,
  IMPORT_NOTICES,
  INITIAL,
  type MobilePane,
  mostSevere,
  resourceGroupOf,
  safeRun,
  type TemplateNotice,
} from "./studio-helpers";
import StudioEditorPane from "./StudioEditorPane";
import StudioHeader from "./StudioHeader";
import { useImportWorkflow } from "./useImportWorkflow";
import { useStudioEvaluation } from "./useStudioEvaluation";
import { WorkspaceRecovery } from "./WorkspaceRecovery";
import type { RevealLineRequest } from "./YamlEditor";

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
  const [initialEval] = useState<Evaluation | null>(() => {
    const out = safeRun(INITIAL);
    return out.ok ? out.evaluation : null;
  });
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [tab, setTab] = useState<Source>("policy");
  const [selectedId, setSelectedId] = useState<string | null>(() => mostSevere(initialEval?.resources ?? []));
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
  const [baseline, setBaseline] = useState<WhatIfBaseline | null>(null);
  const [changedOnly, setChangedOnly] = useState(false);
  const [exportStatus, setExportStatus] = useState("");

  const importOpener = useRef<HTMLButtonElement>(null);
  const examplesButton = useRef<HTMLButtonElement>(null);
  const [labelDemoOpen, setLabelDemoOpen] = useState(false);
  const openingLabelDemo = useRef(false);
  const labelDemoRunButton = useRef<HTMLButtonElement>(null);
  const [templateNotice, setTemplateNotice] = useState<TemplateNotice>(null);
  const [lastTemplateAdditions, setLastTemplateAdditions] = useState<readonly WorkspaceEntry[]>([]);
  const latestFiles = useRef(files);
  latestFiles.current = files;

  const appliedCompiled = useMemo(() => compileWorkspace(appliedFiles), [appliedFiles]);
  const latestAppliedResources = useRef(appliedCompiled.input.resources);
  latestAppliedResources.current = appliedCompiled.input.resources;

  const clearTemplateNotice = () => {
    setTemplateNotice(null);
    setLastTemplateAdditions([]);
  };

  // Deferred ref so restore hook can clear import workflow state without circular hook initialization.
  const clearImportRef = useRef<() => void>(() => {});

  const {
    evaluation,
    errors,
    setErrors,
    revision,
    runAnnounced,
    setRunAnnounced,
    disabledPolicies,
    setDisabledPolicies,
    saving,
    applyFiles,
    saveExplicitly,
    togglePolicy,
    restoreWorkspace,
  } = useStudioEvaluation({
    initialEvaluation: initialEval,
    latestFiles,
    appliedFiles,
    setAppliedFiles,
    latestAppliedResources,
    clearTemplateNotice,
    showMobilePane,
    onRunSuccess: (nextEvaluation, sameInput) => {
      setResourceLocationUnavailable(false);
      setRuleSourceUnavailable(false);
      setRevealLine((previous) => previous?.path !== undefined ? null : previous);
      setSelectedId((prev) =>
        nextEvaluation.resources.some((r) => r.id === prev && (!r.inputOccurrence || sameInput))
          ? prev : mostSevere(nextEvaluation.resources),
      );
    },
    onBeginRestore: (snapshot) => {
      clearTemplateNotice();
      clearImportRef.current();
      setBaseline(null);
      setChangedOnly(false);
      setExportStatus("");
      setSelectedId(null);
      setReveal(null);
      setRevealRule(null);
      setRevealLine(null);
      setFiles(snapshot.files);
      setAppliedFiles(snapshot.appliedFiles);
      setActivePaths(snapshot.activePaths);
      setTab(snapshot.tab);
    },
  });

  const {
    review,
    setReview,
    reviewChecked,
    setReviewChecked,
    replaceDefaults,
    setReplaceDefaults,
    yamlFileInput,
    folderInput,
    wsInput,
    importNotice,
    readingSelection,
    readingCancel,
    reviewList,
    cancelPick,
    onFilesPicked,
    confirmReview,
    exportWorkspace,
    onWorkspacePicked,
  } = useImportWorkflow({
    importOpener,
    latestFiles,
    disabledPolicies,
    setFiles,
    setActivePaths,
    setTab,
    setExplorerOpen,
    setMobilePane,
    setErrors,
    setDisabledPolicies,
    clearTemplateNotice,
    saveExplicitly,
    applyFiles,
  });

  clearImportRef.current = () => {
    cancelPick();
    setReview(null);
  };

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const recoverySnapshot = useMemo(() => ({
    files, appliedFiles, disabledPolicies: [...disabledPolicies], tab, activePaths,
  }), [files, appliedFiles, disabledPolicies, tab, activePaths]);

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

  const resetWorkspace = () => {
    if (dirty && !window.confirm(t("resetConfirm"))) return;
    clearTemplateNotice();
    setRunAnnounced(false);
    setBaseline(null);
    setChangedOnly(false);
    setExportStatus("");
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

  let saveStateLabel: DictKey = "applied";
  if (saving) saveStateLabel = "running";
  else if (dirty) saveStateLabel = "unsaved";

  const roleFiles = useMemo(() => files.filter((f) => f.role === tab), [files, tab]);
  const activeFile = roleFiles.find((f) => f.path === activePaths[tab]) ?? roleFiles[0] ?? null;
  const errorPaths = useMemo(
    () => new Set(errors.map((e) => e.filePath).filter((p): p is string => Boolean(p))),
    [errors],
  );
  const allPolicies = useMemo(() => listPolicies(appliedCompiled.input.policy), [appliedCompiled.input.policy]);
  const policyRevisions = useMemo(() => extractPolicyDocsByKey(appliedCompiled.input.policy), [appliedCompiled.input.policy]);
  const policyFilesCount = useMemo(() => files.filter((f) => f.role === "policy").length, [files]);
  const sourceByPolicy = useMemo(() => policySourceMap(appliedFiles), [appliedFiles]);
  const resources = useMemo(() => evaluation?.resources ?? [], [evaluation]);
  const whatIfDiff = useMemo(
    () => (baseline && evaluation ? computeWhatIfDiff(baseline.evaluation, evaluation) : null),
    [baseline, evaluation],
  );
  const deltaById = whatIfDiff?.byId;
  const score = evaluation?.score;
  const selected = resources.find((r) => r.id === selectedId) ?? null;
  const groups = useMemo(() => [...new Set(resources.map((r) => resourceGroupOf(r, groupBy)))].sort(compareText), [resources, groupBy]);
  const kinds = useMemo(() => [...new Set(resources.map((r) => r.kind))].sort(compareText), [resources]);
  const filtered = useMemo(() => resources.filter((r) => {
    const matchesText = `${r.kind} ${r.name} ${r.namespace} ${r.nodeName ?? ""} ${r.images.join(" ")}`.toLowerCase().includes(query.toLowerCase());
    const matchesOutcome = outcomeFilter === "all" || (outcomeFilter === "flagged"
      ? ["blocked", "audited", "warned", "unknown"].includes(r.outcome) : r.outcome === outcomeFilter);
    const matchesDelta = !changedOnly || !deltaById || (deltaById.get(r.id)?.delta ?? "unchanged") !== "unchanged";
    return matchesText && matchesOutcome && matchesDelta && (kindFilter === "all" || r.kind === kindFilter) && (!group || resourceGroupOf(r, groupBy) === group);
  }), [resources, query, outcomeFilter, changedOnly, deltaById, kindFilter, group, groupBy]);
  const sorted = useMemo(() => [...filtered].sort((a, b) => OUTCOMES.indexOf(a.outcome) - OUTCOMES.indexOf(b.outcome)), [filtered]);
  const outcomeLabels = useMemo(
    () => Object.fromEntries(OUTCOMES.map((o) => [o, t(OUTCOME_META[o].label)])) as Record<Outcome, string>,
    [t],
  );

  const downloadTextFile = (filename: string, mimeType: string, content: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
    setExportStatus(t("exportDownloadedStatus").replace("{file}", filename));
  };

  const copyMarkdownReport = async () => {
    if (!evaluation) return;
    const report = buildMarkdownReport({ evaluation, lang, whatIfDiff, policyRevisions });
    try {
      await navigator.clipboard.writeText(report);
      setExportStatus(t("exportCopiedStatus"));
    } catch {
      setExportStatus(t("exportCopyFailedStatus"));
    }
  };

  const downloadMarkdownReport = () => {
    if (!evaluation) return;
    const report = buildMarkdownReport({ evaluation, lang, whatIfDiff, policyRevisions });
    downloadTextFile("policy-builder-report.md", "text/markdown;charset=utf-8", report);
  };

  const downloadKyvernoTest = () => {
    if (!evaluation) return;
    const manifest = buildKyvernoTestManifest({ evaluation, entries: appliedFiles, disabledPolicies });
    downloadTextFile("kyverno-test.yaml", "application/yaml;charset=utf-8", manifest);
  };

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
      <StudioHeader
        lang={lang}
        onLang={onLang}
        t={t}
        dirty={dirty}
        score={score}
        mobilePane={mobilePane}
        onShowMobilePane={showMobilePane}
        importOpener={importOpener}
        mobileEditorButton={mobileEditorButton}
        mobileResultsButton={mobileResultsButton}
        focusRecovery={focusRecovery}
        yamlFileInput={yamlFileInput}
        folderInput={folderInput}
        wsInput={wsInput}
        onFilesPicked={onFilesPicked}
        onWorkspacePicked={onWorkspacePicked}
        onExportWorkspace={exportWorkspace}
        onCopyMarkdownReport={evaluation ? copyMarkdownReport : undefined}
        onDownloadMarkdownReport={evaluation ? downloadMarkdownReport : undefined}
        onDownloadKyvernoTest={evaluation ? downloadKyvernoTest : undefined}
        onOpenRecovery={() => setRecoveryOpen(true)}
        onResetWorkspace={resetWorkspace}
      />
      <WorkspaceRecovery
        lang={lang}
        snapshot={recoverySnapshot}
        open={recoveryOpen}
        setOpen={setRecoveryOpen}
        onClose={() => { setRecoveryOpen(false); importOpener.current?.focus(); }}
        onRestore={restoreWorkspace}
      />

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
        {exportStatus && (
          <p role="status" data-testid="export-status" className="border-b px-4 py-1.5 text-xs text-muted-foreground">
            {exportStatus}
          </p>
        )}
      </div>

      <main
        ref={mainRef}
        style={{ "--editor-width": editorOpen ? `${editorWidth}%` : "3rem" } as React.CSSProperties}
        className="mx-auto grid w-full max-w-[1900px] flex-1 gap-4 px-4 py-4 motion-safe:transition-[grid-template-columns] motion-safe:duration-200 motion-safe:ease-out lg:grid-cols-[var(--editor-width)_minmax(0,1fr)]"
      >
        <StudioEditorPane
          lang={lang}
          t={t}
          mobilePane={mobilePane}
          editorOpen={editorOpen}
          explorerOpen={explorerOpen}
          saving={saving}
          dirty={dirty}
          sampleWorkspace={sampleWorkspace}
          saveStateLabel={saveStateLabel}
          tab={tab}
          files={files}
          appliedFiles={appliedFiles}
          roleFiles={roleFiles}
          activeFile={activeFile}
          errorPaths={errorPaths}
          errors={errors}
          labelDemoOpen={labelDemoOpen}
          examplesButton={examplesButton}
          openingLabelDemo={openingLabelDemo}
          labelDemoRunButton={labelDemoRunButton}
          templateNotice={templateNotice}
          pendingTemplateAdditions={pendingTemplateAdditions}
          addedExample={addedExample}
          review={review}
          reviewList={reviewList}
          reviewChecked={reviewChecked}
          replaceDefaults={replaceDefaults}
          reveal={reveal}
          revealRule={revealRule}
          revealLine={revealLine}
          onStartResize={startResize}
          onResetWidth={() => setEditorWidth(46)}
          onSetEditorOpen={setEditorOpen}
          onToggleExplorer={() => setExplorerOpen((open) => !open)}
          onAddExamples={addExamples}
          onAddExample={addExample}
          onOpenLabelDemo={() => {
            openingLabelDemo.current = true;
            setTemplateNotice((previous) =>
              previous?.kind === "added" && previous.example
                ? { ...previous, example: null }
                : previous,
            );
            setLabelDemoOpen(true);
          }}
          onCloseLabelDemo={() => {
            setLabelDemoOpen(false);
            examplesButton.current?.focus();
          }}
          onAddPack={addPack}
          onSaveExplicit={() => saveExplicitly(latestFiles.current, true)}
          onSaveInline={() => saveExplicitly(latestFiles.current)}
          onClickError={(e) => {
            const lineNum = e.localLine ?? e.line;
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
          onOpenAddedExample={openAddedExample}
          onUndoTemplateAdd={undoTemplateAdd}
          onToggleReviewChecked={(path) =>
            setReviewChecked((prev) => {
              const n = new Set(prev);
              if (n.has(path)) n.delete(path);
              else n.add(path);
              return n;
            })
          }
          onChangeReviewRole={(path, role) =>
            setReview((items) => items?.map((x) => (x.path === path ? { ...x, role } : x)) ?? null)
          }
          onChangeReplaceDefaults={setReplaceDefaults}
          onConfirmReview={confirmReview}
          onCancelReview={() => { cancelPick(); setReview(null); }}
          onSelectEditorTab={selectEditorTab}
          onSelectEditorPath={selectEditorPath}
          onAddFileInTab={addFileInTab}
          onToggleWorkspaceFile={(path) => {
            const next = toggleWorkspaceFile(latestFiles.current, path);
            setFiles(next);
            if (!dirty) applyFiles(next, disabledPolicies);
          }}
          onRenameWorkspaceFile={(oldPath, newPath) => {
            const res = renameWorkspaceFile(latestFiles.current, oldPath, newPath);
            if (!res.ok) return res;
            setFiles(res.entries);
            setActivePaths((prev) => (prev[tab] === oldPath ? { ...prev, [tab]: res.path } : prev));
            return { ok: true, path: res.path };
          }}
          onDeleteWorkspaceFile={(path) => {
            const wasEnabled = latestFiles.current.find((entry) => entry.path === path)?.enabled ?? false;
            const next = deleteWorkspaceFile(latestFiles.current, path);
            setFiles(next);
            if (wasEnabled && !dirty) applyFiles(next, disabledPolicies);
          }}
          onChangeFileRole={(path, nextRole, enabled) => {
            const next = setWorkspaceFileRole(latestFiles.current, path, nextRole);
            setFiles(next);
            setTab(nextRole);
            setActivePaths((prev) => ({ ...prev, [nextRole]: path }));
            if (enabled && !dirty) applyFiles(next, disabledPolicies);
          }}
          onConsumeRevealFocus={consumeRevealFocus}
          onUpdateFileContent={(path, value) => setFiles((prev) => updateWorkspaceFileContent(prev, path, value))}
        />

        {/* ---------- cluster ---------- */}
        <section
          id="studio-results"
          aria-label={t("studioResults")}
          className={cn("min-w-0 space-y-2.5", mobilePane === "editor" && "hidden lg:block")}
        >
          <ScoreCard
            lang={lang}
            t={t}
            score={score}
            scoreTone={scoreTone}
            resources={resources}
            evaluation={evaluation}
            dirty={dirty}
            outcomeFilter={outcomeFilter}
            scoreDetailsOpen={scoreDetailsOpen}
            hasBaseline={baseline !== null}
            whatIfDiff={whatIfDiff}
            changedOnly={changedOnly}
            onPinBaseline={() => {
              if (!evaluation) return;
              setBaseline({ evaluation, pinnedAt: new Date().toISOString() });
              setChangedOnly(false);
            }}
            onClearBaseline={() => {
              setBaseline(null);
              setChangedOnly(false);
            }}
            onToggleChangedOnly={() => {
              setChangedOnly((prev) => !prev);
              setListLimit(100);
            }}
            onToggleScoreDetails={() => setScoreDetailsOpen((open) => !open)}
            onToggleOutcomeFilter={(o) => setOutcomeFilter((cur) => (cur === o ? "all" : o))}
            onViewNotes={() => runNotes.current?.focus()}
          />

          <ClusterMapPanel
            lang={lang}
            t={t}
            resources={resources}
            filtered={filtered}
            groups={groups}
            kinds={kinds}
            query={query}
            groupBy={groupBy}
            group={group}
            kindFilter={kindFilter}
            outcomeFilter={outcomeFilter}
            changedOnly={changedOnly}
            deltaById={deltaById}
            mapFiltersOpen={mapFiltersOpen}
            activeMapFilterCount={activeMapFilterCount}
            focusRequest={focusRequest}
            fitRequest={fitRequest}
            revision={revision}
            selectedId={selectedId}
            outcomeLabels={outcomeLabels}
            operation={evaluation?.operation}
            onFitView={() => setFitRequest((v) => v + 1)}
            onQueryChange={(value) => { setQuery(value); setListLimit(100); }}
            onToggleFilters={() => setMapFiltersOpen((open) => !open)}
            onClearFilters={() => { setQuery(""); setGroup(""); setKindFilter("all"); setOutcomeFilter("all"); setChangedOnly(false); }}
            onGroupByChange={(next) => { setGroupBy(next); setGroup(""); }}
            onGroupChange={(next) => { setGroup(next); setListLimit(100); }}
            onKindFilterChange={setKindFilter}
            onOutcomeFilterChange={setOutcomeFilter}
            onSelectResource={(id) => selectResource(id, false)}
            onRevealEvidenceSource={jumpToEvidenceSource}
          />

          <div className="grid gap-4 xl:grid-cols-2">
            <ResourceDetailsPanel
              lang={lang}
              t={t}
              selected={selected}
              resources={resources}
              resourceLocationUnavailable={resourceLocationUnavailable}
              ruleSourceUnavailable={ruleSourceUnavailable}
              onJumpToOwner={(owner) => {
                if (jumpToResource(owner)) showMobilePane("editor");
              }}
              onRevealRule={(r) => {
                if (r.evidence?.kind === "cel") setRuleSourceUnavailable(!jumpToEvidenceSource(r));
                else jumpToRule(r.policy, r.rule);
              }}
            />

            <ResourceListPanel
              lang={lang}
              t={t}
              totalCount={resources.length}
              sorted={sorted}
              listLimit={listLimit}
              selectedId={selectedId}
              deltaById={deltaById}
              onSelectResource={(id) => selectResource(id)}
              onShowMore={() => setListLimit((v) => v + 100)}
            />
          </div>

          {evaluation && (
            <PoliciesPanel
              lang={lang}
              t={t}
              evaluation={evaluation}
              allPolicies={allPolicies}
              disabledPolicies={disabledPolicies}
              policyFilesCount={policyFilesCount}
              sourceByPolicy={sourceByPolicy}
              policyRevisions={policyRevisions}
              runNotes={runNotes}
              onTogglePolicy={togglePolicy}
              onOpenPolicyFile={(srcPath) => {
                setTab("policy");
                setActivePaths((prev) => ({ ...prev, policy: srcPath }));
                setEditorOpen(true);
                showMobilePane("editor");
              }}
            />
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
