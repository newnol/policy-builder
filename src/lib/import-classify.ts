import { reviewImport, type ReviewItem } from "./import";
export interface SelectionReview { contents: [string, string][]; items: ReviewItem[] }
export type SelectionFile = { file: File; path: string };
export const selectionFiles = (files: File[]): SelectionFile[] =>
  files.filter(f => /\.ya?ml$/i.test(f.name)).map(file => ({ file, path: file.webkitRelativePath || file.name }));

// Read in bounded batches. In the fallback path each batch also yields the UI thread.
export async function classifySelection(files: SelectionFile[], signal?: AbortSignal): Promise<SelectionReview> {
  const result: SelectionReview = { contents: [], items: [] };
  for (let i = 0; i < files.length; i += 4) {
    signal?.throwIfAborted();
    const batch = await Promise.all(files.slice(i, i + 4).map(async ({file, path}) => ({path, content: await file.text()})));
    signal?.throwIfAborted();
    for (const f of batch) result.contents.push([f.path, f.content]);
    result.items.push(...reviewImport(batch));
    if (signal && i + 4 < files.length) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return result;
}
