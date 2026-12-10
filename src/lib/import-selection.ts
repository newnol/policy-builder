import { classifySelection, selectionFiles, type SelectionFile, type SelectionReview } from "./import-classify";

const READ_TIMEOUT_MS = 30_000;

function validReply(value: unknown, files: SelectionFile[]): value is SelectionReview {
  if (!value || typeof value !== "object" || !("contents" in value) || !("items" in value)) return false;
  const { contents, items } = value;
  if (!Array.isArray(contents) || !Array.isArray(items) || contents.length !== files.length || items.length !== files.length) return false;
  return files.every(({ path }, i) => {
    const pair: unknown = contents[i];
    const item = items[i];
    return Array.isArray(pair) && pair.length === 2 && pair[0] === path && typeof pair[1] === "string" &&
      item?.path === path && (item.role === "resources" || item.role === "policy") &&
      Number.isSafeInteger(item.docs) && item.docs >= 0 && Array.isArray(item.kinds) &&
      item.kinds.every((kind: unknown) => typeof kind === "string") &&
      (item.error === undefined || typeof item.error === "string");
  });
}

export async function readSelection(files: File[], signal = new AbortController().signal): Promise<SelectionReview> {
  signal.throwIfAborted();
  const selected = selectionFiles(files);
  const local = new AbortController();
  let worker: Worker | undefined;
  let rejectPending: (reason: unknown) => void = () => {};
  const stop = (reason: unknown) => { local.abort(); rejectPending(reason); };
  const cancel = () => stop(signal.reason);
  const timeout = setTimeout(() => stop(new Error("Import timed out")), READ_TIMEOUT_MS);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await new Promise<SelectionReview>((resolve, reject) => {
      rejectPending = reject;
      if (typeof Worker === "undefined" || (selected.length < 8 && selected.every(({file}) => file.size < 128 * 1024))) {
        classifySelection(selected, local.signal).then(resolve, reject);
        return;
      }
      worker = new Worker(new URL("./import-review.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({data}: MessageEvent<unknown>) =>
        validReply(data, selected) ? resolve(data) : reject(new Error("Invalid import result"));
      worker.onerror = () => reject(new Error("Import worker failed"));
      worker.onmessageerror = () => reject(new Error("Import result unreadable"));
      worker.postMessage(selected);
    });
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
    worker?.terminate();
  }
}
