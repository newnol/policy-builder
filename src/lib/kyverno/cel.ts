import { Environment } from "@marcbachmann/cel-js";

let env: Environment | null = null;

function environment(): Environment {
  return (env ??= new Environment({
    unlistedVariablesAreDyn: true,
    homogeneousAggregateLiterals: false,
    enableOptionalTypes: true,
  }));
}

/** Evaluates a CEL expression the way an admission policy would; throws on parse or runtime errors. */
export function celEval(expression: string, context: Record<string, unknown>): unknown {
  return environment().evaluate(expression, context);
}

export const celError = (e: unknown): string => (e instanceof Error ? (e.message.split("\n")[0] ?? e.message) : String(e));

const knownRequestFields = new Set(["operation", "name", "namespace", "dryRun", "kind"]);
const unsupportedRoots = new Set(["request", "namespaceObject", "authorizer"]);

function usesUnavailableNativeInput(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(usesUnavailableNativeInput);
  if (!node || typeof node !== "object" || !("op" in node) || !("args" in node)) return false;
  if (node.op === "id") return typeof node.args === "string" && unsupportedRoots.has(node.args);
  if (node.op === "value") return false;
  // Only a direct access to one of our known synthetic request fields is modeled.
  // Bare, indexed, and dynamically selected requests require real admission data.
  if (node.op === "." && Array.isArray(node.args)) {
    const [base, field] = node.args;
    if (base?.op === "id" && base.args === "request")
      return typeof field !== "string" || !knownRequestFields.has(field);
  }
  return usesUnavailableNativeInput(node.args);
}

export function nativeCelInputError(expression: string): string | null {
  try {
    return usesUnavailableNativeInput(environment().parse(expression).ast)
      ? "native CEL admission context"
      : null;
  } catch (e) {
    return `native CEL expression: ${celError(e)}`;
  }
}
