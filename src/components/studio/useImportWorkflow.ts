import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { type ReviewItem } from "@/lib/import";
import { readSelection } from "@/lib/import-selection";
import type { Source } from "@/lib/kyverno/types";
import { applyImportReview, compileWorkspace, createDefaultWorkspace, DEFAULT_PATHS, type WorkspaceEntry } from "@/lib/workspace";
import { parseWorkspace, serializeWorkspace } from "@/lib/workspace-file";
import { DEFAULT_FILES, type MappedError, type MobilePane } from "./studio-helpers";

export interface UseImportWorkflowOptions {
  importOpener: RefObject<HTMLButtonElement | null>;
  latestFiles: RefObject<WorkspaceEntry[]>;
  disabledPolicies: ReadonlySet<string>;
  setFiles: Dispatch<SetStateAction<WorkspaceEntry[]>>;
  setActivePaths: Dispatch<SetStateAction<Record<Source, string>>>;
  setTab: (tab: Source) => void;
  setExplorerOpen: (open: boolean) => void;
  setMobilePane: (pane: MobilePane) => void;
  setErrors: (errors: MappedError[]) => void;
  setDisabledPolicies: (disabled: ReadonlySet<string>) => void;
  clearTemplateNotice: () => void;
  saveExplicitly: (nextFiles: WorkspaceEntry[], openMobileResults?: boolean) => void;
  applyFiles: (nextFiles: WorkspaceEntry[], disabled: ReadonlySet<string>) => boolean;
}

export function useImportWorkflow({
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
}: UseImportWorkflowOptions) {
  const [review, setReview] = useState<ReviewItem[] | null>(null);
  const [reviewChecked, setReviewChecked] = useState<ReadonlySet<string>>(new Set());
  const [replaceDefaults, setReplaceDefaults] = useState(true);
  const yamlFileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const importContents = useRef(new Map<string, string>());
  const wsInput = useRef<HTMLInputElement>(null);

  const [importNotice, setImportNotice] = useState<"empty" | "failed" | null>(null);
  const [readingSelection, setReadingSelection] = useState(false);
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
      setReviewChecked(new Set(items.map((i) => i.path)));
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

  return {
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
  };
}
