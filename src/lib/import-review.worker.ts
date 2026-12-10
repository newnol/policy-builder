import { classifySelection, type SelectionFile } from "./import-classify";
self.onmessage = async ({ data }: MessageEvent<SelectionFile[]>) => {
  try { self.postMessage(await classifySelection(data)); }
  catch { self.postMessage(null); }
};
