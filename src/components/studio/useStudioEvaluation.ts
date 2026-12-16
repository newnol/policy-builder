import { useEffect, useRef, useState, type RefObject } from "react";
import { filterPolicyDocs } from "@/lib/kyverno/engine";
import type { EngineOutput, Evaluation } from "@/lib/kyverno/types";
import { checkInputSize, RunCoordinator } from "@/lib/run-coordinator";
import { evaluateSaveInWorker, SAVE_WORKER_ERROR, shouldUseWorkerForSave } from "@/lib/save-evaluation";
import { compileWorkspace, mapLineToFile, type WorkspaceEntry } from "@/lib/workspace";
import type { RecoverySnapshot } from "@/lib/workspace-recovery";
import { type MappedError, type MobilePane, safeRun } from "./studio-helpers";

export interface UseStudioEvaluationOptions {
  initialEvaluation: Evaluation | null;
  latestFiles: RefObject<WorkspaceEntry[]>;
  appliedFiles: WorkspaceEntry[];
  setAppliedFiles: (files: WorkspaceEntry[]) => void;
  latestAppliedResources: RefObject<string>;
  clearTemplateNotice: () => void;
  showMobilePane: (pane: MobilePane) => void;
  onRunSuccess: (evaluation: Evaluation, sameInput: boolean) => void;
  onBeginRestore: (snapshot: RecoverySnapshot) => void;
}

export function useStudioEvaluation({
  initialEvaluation,
  latestFiles,
  appliedFiles,
  setAppliedFiles,
  latestAppliedResources,
  clearTemplateNotice,
  showMobilePane,
  onRunSuccess,
  onBeginRestore,
}: UseStudioEvaluationOptions) {
  const [evaluation, setEvaluation] = useState<Evaluation | null>(initialEvaluation);
  const [errors, setErrors] = useState<MappedError[]>([]);
  const [revision, setRevision] = useState(0);
  const [runAnnounced, setRunAnnounced] = useState(false);
  const [disabledPolicies, setDisabledPolicies] = useState<ReadonlySet<string>>(new Set());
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
    const sameInput = compiled.input.resources === latestAppliedResources.current;
    setErrors([]);
    setAppliedFiles(nextFiles);
    setEvaluation(out.evaluation);
    setRevision((r) => r + 1);
    onRunSuccess(out.evaluation, sameInput);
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

  function restoreWorkspace(snapshot: RecoverySnapshot) {
    // Restore raw drafts immediately; only the last applied files may generate results.
    activeSave.current?.abort();
    activeSave.current = null;
    const runId = runs.current.begin();
    setErrors([]);
    setEvaluation(null);
    setRunAnnounced(false);
    setSaving(false);
    const disabled = new Set(snapshot.disabledPolicies);
    setDisabledPolicies(disabled);
    onBeginRestore(snapshot);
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
    void evaluateSaveInWorker({ input: compiled.input, disabledPolicies: snapshot.disabledPolicies }, controller.signal).then((out) => {
      if (controller.signal.aborted || !runs.current.isCurrent(runId)) return;
      finishRun(snapshot.appliedFiles, compiled, out);
    }).catch(() => {
      if (!controller.signal.aborted && runs.current.isCurrent(runId)) setErrors([{ source: "policy", message: SAVE_WORKER_ERROR }]);
    }).finally(() => {
      if (activeSave.current === controller) { activeSave.current = null; setSaving(false); }
    });
  }

  return {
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
  };
}
