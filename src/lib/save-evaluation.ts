import type { EngineInput, EngineOutput, L } from "./kyverno/types";
import {
  isSaveEvaluationOutput,
  isSaveEvaluationRequest,
  type SaveEvaluationRequest,
} from "./save-evaluation-wire";

// A deliberately narrow first slice: keep short Saves and non-Save paths unchanged.
export const SAVE_WORKER_MIN_CHARS = 64 * 1024;
export const SAVE_WORKER_TIMEOUT_MS = 30_000;

export const SAVE_WORKER_ERROR: L = {
  vi: "Không chạy được phép đánh giá này trong nền. Bản nháp được giữ lại. Hãy thử lại, chia nhỏ đầu vào hoặc mở bằng trình duyệt mới hơn.",
  en: "This background evaluation could not run. Your drafts were kept. Try again, split the input, or open it in a newer browser.",
};

export function shouldUseWorkerForSave(input: EngineInput): boolean {
  return (
    input.policy.length + input.resources.length + input.context.length >= SAVE_WORKER_MIN_CHARS
  );
}

/** Runs only owned local code, sending the YAML to a worker in this tab, not a server. */
export function evaluateSaveInWorker(
  request: SaveEvaluationRequest,
  signal: AbortSignal,
): Promise<EngineOutput> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Cancelled"));
      return;
    }
    if (!isSaveEvaluationRequest(request)) {
      reject(new Error("Invalid background evaluation input"));
      return;
    }
    // Construction can throw when module workers are unavailable or blocked.
    const worker = new Worker(new URL("./save-evaluation.worker.ts", import.meta.url), {
      type: "module",
    });
    let settled = false;
    const cleanup = () => {
      if (settled) return false;
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener("abort", onAbort);
      worker.terminate();
      return true;
    };
    const onAbort = () => {
      if (cleanup()) reject(new Error("Cancelled"));
    };
    const onError = () => {
      if (cleanup()) reject(new Error("Background evaluation failed"));
    };
    const timeout = setTimeout(onError, SAVE_WORKER_TIMEOUT_MS);
    signal.addEventListener("abort", onAbort, { once: true });
    worker.addEventListener(
      "error",
      (event) => {
        event.preventDefault();
        onError();
      },
      { once: true },
    );
    worker.addEventListener("messageerror", onError, { once: true });
    worker.addEventListener(
      "message",
      (event: MessageEvent<unknown>) => {
        if (!isSaveEvaluationOutput(event.data)) {
          onError();
          return;
        }
        if (cleanup()) resolve(event.data);
      },
      { once: true },
    );
    try {
      worker.postMessage(request);
    } catch {
      onError();
    }
  });
}
