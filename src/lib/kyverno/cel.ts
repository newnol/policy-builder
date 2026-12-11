import { OfflineResourceList } from "./resource-list-context";
import { offlineRegex } from "./cel-network";
import { offlineSets, registerKyvernoOfflineHelpers } from "./cel-offline-helpers";
import { Environment } from "@marcbachmann/cel-js";

let env: Environment | null = null;
let kyvernoEnv: Environment | null = null;

function environment(kyverno = false): Environment {
  const create = () => new Environment({
    unlistedVariablesAreDyn: true,
    homogeneousAggregateLiterals: false,
    enableOptionalTypes: true,
  });
  if (kyverno) {
    if (!kyvernoEnv) {
      kyvernoEnv = registerKyvernoOfflineHelpers(create());
      kyvernoEnv.registerType("OfflineResourceList", OfflineResourceList);
      kyvernoEnv.registerFunction("OfflineResourceList.List(string, string, string): map",
        (receiver: OfflineResourceList, apiVersion: string, resource: string, namespace: string) =>
          receiver.list(apiVersion, resource, namespace));
    }
    return kyvernoEnv;
  }
  env ??= create();
  return env;
}

/** Evaluates a CEL expression the way an admission policy would; throws on parse or runtime errors. */
export function celEval(expression: string, context: Record<string, unknown>, kyverno = false): unknown {
  return environment(kyverno).evaluate(expression, kyverno ? { ...context, sets: offlineSets, regex: offlineRegex } : context);
}

export const celError = (e: unknown): string => (e instanceof Error ? (e.message.split("\n")[0] ?? e.message) : String(e));

/** A parsed literal false is independent of every admission input. */
export function isCelLiteralFalse(expression: string): boolean {
  try {
    const ast = environment().parse(expression).ast;
    return ast.op === "value" && ast.args === false;
  } catch {
    return false;
  }
}

/** Recognize actual CEL identifiers, not string literals or field names. */
export function usesCelIdentifier(expression: string, identifier: string): boolean {
  const contains = (node: unknown): boolean => {
    if (Array.isArray(node)) return node.some(contains);
    if (!node || typeof node !== "object" || !("op" in node) || !("args" in node)) return false;
    if (node.op === "id") return node.args === identifier;
    return node.op !== "value" && contains(node.args);
  };
  try {
    return contains(environment().parse(expression).ast);
  } catch {
    return false; // The evaluator handles invalid CEL expressions independently.
  }
}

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


/** Guard admission data even when CEL presence checks would otherwise return false. */
export function kyvernoCelInputError(expression: string, userInfo: boolean, namespaceObject: boolean): string | null {
  if (!namespaceObject && usesCelIdentifier(expression, "namespaceObject")) return "namespaceObject: missing or ambiguous Namespace input";
  const usesIdentity = (node: unknown): boolean => {
    if (Array.isArray(node)) return node.some(usesIdentity);
    if (!node || typeof node !== "object" || !("op" in node) || !("args" in node)) return false;
    if (node.op === "id") return node.args === "request";
    if (node.op === "value") return false;
    if (node.op === "." && Array.isArray(node.args)) {
      const [base, field] = node.args;
      if (base?.op === "id" && base.args === "request" && knownRequestFields.has(field)) return false;
    }
    return usesIdentity(node.args);
  };
  if (userInfo) return null;
  try {
    return usesIdentity(environment().parse(expression).ast) ? "request.userInfo: missing caller input or indirect request access" : null;
  } catch {
    return null; // The evaluator reports malformed expressions.
  }
}
