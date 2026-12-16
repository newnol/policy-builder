import { ClientOnly } from "@tanstack/react-router";
import { FilePlus2, PanelLeftOpen } from "lucide-react";
import { lazy, Suspense, type MutableRefObject, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import type { DictKey, T } from "@/lib/i18n";
import type { ReviewItem } from "@/lib/import";
import type { TemplatePack } from "@/lib/kyverno/samples";
import type { Lang, ResourceResult, Source } from "@/lib/kyverno/types";
import { cn } from "@/lib/utils";
import type { WorkspaceEntry } from "@/lib/workspace";
import { EditorFileChooser } from "./EditorFileChooser";
import EditorToolbar from "./EditorToolbar";
import ImportReviewPanel from "./ImportReviewPanel";
import { Segmented } from "./parts";
import { RequireLabelsDemo } from "./RequireLabelsDemo";
import { type MappedError, type MobilePane, SOURCES, type TemplateNotice } from "./studio-helpers";
import { WorkspaceFiles } from "./WorkspaceFiles";
import type { RevealLineRequest } from "./YamlEditor";

const YamlEditor = lazy(() => import("./YamlEditor"));

export interface StudioEditorPaneProps {
  lang: Lang;
  t: T;
  mobilePane: MobilePane;
  editorOpen: boolean;
  explorerOpen: boolean;
  saving: boolean;
  dirty: boolean;
  sampleWorkspace: boolean;
  saveStateLabel: DictKey;
  tab: Source;
  files: WorkspaceEntry[];
  appliedFiles: WorkspaceEntry[];
  roleFiles: WorkspaceEntry[];
  activeFile: WorkspaceEntry | null;
  errorPaths: Set<string>;
  errors: MappedError[];
  labelDemoOpen: boolean;
  examplesButton: RefObject<HTMLButtonElement | null>;
  openingLabelDemo: MutableRefObject<boolean>;
  labelDemoRunButton: RefObject<HTMLButtonElement | null>;
  templateNotice: TemplateNotice;
  pendingTemplateAdditions: readonly WorkspaceEntry[];
  addedExample: WorkspaceEntry | null | undefined;
  review: ReviewItem[] | null;
  reviewList: RefObject<HTMLUListElement | null>;
  reviewChecked: ReadonlySet<string>;
  replaceDefaults: boolean;
  reveal: { resource: Pick<ResourceResult, "kind" | "name" | "namespace">; request: number } | null;
  revealRule: { policy: string; rule: string; request: number } | null;
  revealLine: RevealLineRequest | null;
  onStartResize: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onResetWidth: () => void;
  onSetEditorOpen: (open: boolean) => void;
  onToggleExplorer: () => void;
  onAddExamples: (templates: readonly { id: string; yaml: string }[]) => void;
  onAddExample: (tpl: { id: string; yaml: string }) => void;
  onOpenLabelDemo: () => void;
  onCloseLabelDemo: () => void;
  onAddPack: (pack: TemplatePack) => void;
  onSaveExplicit: () => void;
  onSaveInline: () => void;
  onClickError: (err: MappedError) => void;
  onOpenAddedExample: (example: WorkspaceEntry) => void;
  onUndoTemplateAdd: () => void;
  onToggleReviewChecked: (path: string) => void;
  onChangeReviewRole: (path: string, role: Source) => void;
  onChangeReplaceDefaults: (checked: boolean) => void;
  onConfirmReview: (runNow: boolean) => void;
  onCancelReview: () => void;
  onSelectEditorTab: (tab: Source) => void;
  onSelectEditorPath: (path: string) => void;
  onAddFileInTab: () => void;
  onToggleWorkspaceFile: (path: string) => void;
  onRenameWorkspaceFile: (oldPath: string, newPath: string) => { ok: true; path: string } | { ok: false; reason: "empty" | "duplicate" };
  onDeleteWorkspaceFile: (path: string) => void;
  onChangeFileRole: (path: string, nextRole: Source, enabled: boolean) => void;
  onConsumeRevealFocus: (completed: RevealLineRequest) => void;
  onUpdateFileContent: (path: string, value: string) => void;
}

export default function StudioEditorPane({
  lang,
  t,
  mobilePane,
  editorOpen,
  explorerOpen,
  saving,
  dirty,
  sampleWorkspace,
  saveStateLabel,
  tab,
  files,
  appliedFiles,
  roleFiles,
  activeFile,
  errorPaths,
  errors,
  labelDemoOpen,
  examplesButton,
  openingLabelDemo,
  labelDemoRunButton,
  templateNotice,
  pendingTemplateAdditions,
  addedExample,
  review,
  reviewList,
  reviewChecked,
  replaceDefaults,
  reveal,
  revealRule,
  revealLine,
  onStartResize,
  onResetWidth,
  onSetEditorOpen,
  onToggleExplorer,
  onAddExamples,
  onAddExample,
  onOpenLabelDemo,
  onCloseLabelDemo,
  onAddPack,
  onSaveExplicit,
  onSaveInline,
  onClickError,
  onOpenAddedExample,
  onUndoTemplateAdd,
  onToggleReviewChecked,
  onChangeReviewRole,
  onChangeReplaceDefaults,
  onConfirmReview,
  onCancelReview,
  onSelectEditorTab,
  onSelectEditorPath,
  onAddFileInTab,
  onToggleWorkspaceFile,
  onRenameWorkspaceFile,
  onDeleteWorkspaceFile,
  onChangeFileRole,
  onConsumeRevealFocus,
  onUpdateFileContent,
}: StudioEditorPaneProps) {
  return (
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
          onPointerDown={onStartResize}
          onDoubleClick={onResetWidth}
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
            onClick={() => onSetEditorOpen(true)}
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
          <EditorToolbar
            lang={lang}
            t={t}
            files={files}
            editorOpen={editorOpen}
            explorerOpen={explorerOpen}
            saving={saving}
            labelDemoOpen={labelDemoOpen}
            examplesButton={examplesButton}
            openingLabelDemo={openingLabelDemo}
            labelDemoRunButton={labelDemoRunButton}
            onCollapseEditor={() => onSetEditorOpen(false)}
            onToggleExplorer={onToggleExplorer}
            onAddExamples={onAddExamples}
            onAddExample={onAddExample}
            onOpenLabelDemo={onOpenLabelDemo}
            onAddPack={onAddPack}
            onSave={onSaveExplicit}
          />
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
                          onClick={() => onClickError(e)}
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
              onClose={onCloseLabelDemo}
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
              {dirty && templateNotice && <> {t("templateSaveHint")}</>}
            </p>
            {!labelDemoOpen && addedExample && pendingTemplateAdditions.some((entry) => entry === addedExample) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-11 shrink-0 px-2 text-xs lg:h-8"
                onClick={() => onOpenAddedExample(addedExample)}
              >
                {t("openAddedExample")}
              </Button>
            )}
            {pendingTemplateAdditions.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 shrink-0 px-2 text-xs"
                onClick={onUndoTemplateAdd}
                aria-label={t("templateUndoLabel")}
              >
                {t("templateUndo")}
              </Button>
            )}
          </div>
          {review && (
            <ImportReviewPanel
              t={t}
              review={review}
              reviewList={reviewList}
              reviewChecked={reviewChecked}
              replaceDefaults={replaceDefaults}
              onToggleChecked={onToggleReviewChecked}
              onChangeRole={onChangeReviewRole}
              onChangeReplaceDefaults={onChangeReplaceDefaults}
              onConfirm={onConfirmReview}
              onCancel={onCancelReview}
            />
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
                onChangeTab={onSelectEditorTab}
                onSelect={onSelectEditorPath}
                onAdd={onAddFileInTab}
                onToggleEnabled={onToggleWorkspaceFile}
                onRename={onRenameWorkspaceFile}
                onDelete={onDeleteWorkspaceFile}
              />
            )}
            <div className="flex min-h-0 min-w-0 flex-col">
              {!explorerOpen && (
                <div className="border-b px-2 py-1">
                  <Segmented<Source>
                    label={t("editorAria")}
                    value={tab}
                    onChange={onSelectEditorTab}
                    options={SOURCES.map((s) => ({ value: s, label: t(`tab_${s}`) }))}
                  />
                </div>
              )}
              <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5 text-xs">
                {activeFile ? (
                  <EditorFileChooser path={activeFile.path} files={roleFiles} vi={lang === "vi"} select={onSelectEditorPath}>
                    <select
                      aria-label={t("fileRoleLabel")}
                      value={activeFile.role}
                      onChange={(e) => onChangeFileRole(activeFile.path, e.target.value as Source, activeFile.enabled)}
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
                        onRevealFocus={onConsumeRevealFocus}
                        label={t(`tab_${tab}`)}
                        value={activeFile.content}
                        onChange={(value) => onUpdateFileContent(activeFile.path, value)}
                        onSave={onSaveInline}
                      />
                    </Suspense>
                  </ClientOnly>
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
                    <p>{t("noFilesInTab")}</p>
                    <Button size="sm" variant="outline" onClick={onAddFileInTab}>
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
  );
}
