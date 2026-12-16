import { celError, celEval, kyvernoCelInputError } from "./cel";
import { type Env, groupOf, kindOf, l, nameOf, PASS, type RunOut, same, str } from "./engine-shared";
import { isObj } from "./pattern";
import type { Obj } from "./types";

export function setCelVariables(
  variables: unknown[],
  ctx: Obj,
  lazyVariables: boolean,
  evaluateExpression: typeof celEval,
): void {
  const vars: Obj = {};
  ctx["variables"] = vars;
  let evaluating = variables.length;
  for (const [index, v] of variables.entries()) {
    if (!isObj(v)) continue;
    const name = str(v["name"]);
    const evaluate = () => evaluateExpression(str(v["expression"]), ctx);
    if (!lazyVariables) {
      vars[name] = evaluate();
      continue;
    }
    // Kyverno resolves variables only when referenced, using declarations above them.
    let cached: { value: unknown } | undefined;
    Object.defineProperty(vars, name, {
      enumerable: true,
      get() {
        if (index >= evaluating) throw new Error(`Variable referenced before declaration: ${name}`);
        if (cached) return cached.value;
        const previous = evaluating;
        evaluating = index;
        try {
          cached = { value: evaluate() };
          return cached.value;
        } finally {
          evaluating = previous;
        }
      },
    });
  }
}

export function celDiagnostic(
  v: Obj,
  expr: string,
  fallback: string,
  ctx: Obj,
  evaluateExpression: typeof celEval,
): string {
  let message = str(v["message"], fallback || `failed expression: ${expr}`);
  if (typeof v["messageExpression"] === "string") {
    try {
      const dynamic = evaluateExpression(v["messageExpression"], ctx);
      if (typeof dynamic === "string" && dynamic.trim() && !/[\r\n]/.test(dynamic)) message = dynamic;
    } catch {
      // A broken diagnostic must not alter the validation verdict.
    }
  }
  return message;
}

export function celChecks(
  validations: unknown[],
  variables: unknown[],
  ctx: Record<string, unknown>,
  fallback: string,
  lazyVariables = false,
  evaluateExpression = celEval,
): RunOut {
  try {
    setCelVariables(variables, ctx, lazyVariables, evaluateExpression);
    for (const [validationIndex, v] of validations.entries()) {
      if (!isObj(v)) continue;
      const expr = str(v["expression"]);
      const verdict = evaluateExpression(expr, ctx);
      if (typeof verdict !== "boolean") throw new Error("Expected a boolean CEL validation result");
      if (verdict) continue;
      const message = celDiagnostic(v, expr, fallback, ctx, evaluateExpression);
      const paramName = isObj(ctx["params"]) ? nameOf(ctx["params"]) : "";
      return {
        status: "fail",
        message: same(message),
        evidence: { kind: "cel", validationIndex, expression: expr, ...(paramName && { paramName }) },
      };
    }
    return { status: "pass", message: PASS };
  } catch (e) {
    return {
      status: "error",
      message: l(`Không đánh giá được biểu thức CEL: ${celError(e)}`, `Could not evaluate the CEL expression: ${celError(e)}`),
    };
  }
}

export const celContext = (o: Obj, ns: string, env: Env): Record<string, unknown> => {
  const snapshots = env.paramDocs.filter((d) => d["apiVersion"] === "v1" && kindOf(d) === "Namespace" && nameOf(d) === ns);
  const unique = new Set(snapshots.map((d) => JSON.stringify(d)));
  const snapshot = unique.size === 1 ? snapshots[0] : undefined;
  const namespaceObject = !ns || kindOf(o) === "Namespace" ? null : snapshot;
  return {
    object: o,
    oldObject: env.admission.operation === "UPDATE" ? env.admission.oldObject : null,
    request: {
      operation: env.admission.operation,
      name: nameOf(o),
      namespace: ns,
      dryRun: false,
      kind: { group: groupOf(o), version: str(o["apiVersion"], "v1").split("/").pop(), kind: kindOf(o) },
      ...(env.staticInputs.userInfo ? { userInfo: env.staticInputs.userInfo } : {}),
    },
    ...(namespaceObject !== undefined ? { namespaceObject } : {}),
  };
};

export function evaluateKyvernoCel(expression: string, ctx: Record<string, unknown>, allowOfflineHelpers = true): unknown {
  const issue = kyvernoCelInputError(expression, (ctx["request"] as Obj)["userInfo"] !== undefined, "namespaceObject" in ctx);
  if (issue) throw new Error(issue);
  return celEval(expression, ctx, allowOfflineHelpers);
}
