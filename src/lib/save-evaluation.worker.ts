/// <reference lib="webworker" />

import { evaluateWithEngine } from "./engines";
import { filterPolicyDocs } from "./kyverno/engine";
import { isSaveEvaluationRequest } from "./save-evaluation-wire";

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

workerScope.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (!isSaveEvaluationRequest(event.data)) {
    workerScope.postMessage(null);
    return;
  }
  const { input, disabledPolicies } = event.data;
  const policy = filterPolicyDocs(input.policy, new Set(disabledPolicies));
  workerScope.postMessage(evaluateWithEngine({ ...input, policy }));
});
