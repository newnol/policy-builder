import { exceptionFor } from "./admission-attachments";
import { celChecks, celContext, evaluateKyvernoCel } from "./cel-evaluation";
import { blockMatch, classicAutogenEligible, invalidRuleSelector } from "./classic-matcher";
import { evaluateLiteralConditions, matchedDenyMessages } from "./deny-conditions";
import {
  dig,
  type Env,
  hasNonemptyField,
  imagesOf,
  kindOf,
  l,
  list,
  nameOf,
  PASS,
  podView,
  type RunOut,
  same,
  str,
  strings,
  toAction,
  type Unit,
  unsupported,
} from "./engine-shared";
import { classicContainerGlobal, glob, isObj, matchPattern, strategicMerge, unsupportedValidationPattern, type MergeChange } from "./pattern";
import { evaluatePodSecurity } from "./pod-security";
import { prepareStaticRule, substituteStatic, UNRESOLVED } from "./static-context";
import type { Obj } from "./types";

interface TargetMatch {
  o: Obj;
  scopeError: RunOut | null;
  autogenned?: boolean;
  resolve: (value: unknown, message?: boolean) => unknown;
}

interface RuleContext {
  policy: string;
  name: string;
  spec: Obj;
  rule: Obj;
  policyActionOverride: string | undefined;
  target: (o: Obj, ns: string, env: Env, pods: boolean) => TargetMatch | null;
  blocked: (scopeError: RunOut | null, actionOverride?: string) => RunOut | null;
}

function validateUnit(ctx: RuleContext, validate: Obj): Unit {
  const { policy, name, spec, policyActionOverride, target, blocked } = ctx;
  const actionOverride = hasNonemptyField(validate["failureActionOverrides"])
    ? "validate.failureActionOverrides"
    : policyActionOverride;
  return {
    policy,
    rule: name,
    type: "validate",
    action: actionOverride ? null : toAction(validate["failureAction"] ?? spec["validationFailureAction"]),
    run: (obj, ns, env) => {
      const match = target(obj, ns, env, true);
      if (!match) return null;
      const { o, scopeError } = match;
      const stop = blocked(scopeError, actionOverride);
      if (stop) return stop;
      if (validate["podSecurity"] !== undefined) {
        const other = ["cel", "pattern", "anyPattern", "deny", "foreach", "manifests", "assert"].find((k) => validate[k] !== undefined);
        if (other) return unsupported("validate.podSecurity + validate." + other);
        if (kindOf(obj) !== "Pod") {
          const kind = kindOf(obj);
          const api = kind === "Job" || kind === "CronJob" ? "batch/v1" : kind === "ReplicationController" ? "v1" : "apps/v1";
          const view = podView(obj);
          if (!view || obj["apiVersion"] !== api) return unsupported("validate.podSecurity: Pod template");
          return evaluatePodSecurity(validate["podSecurity"], view);
        }
        return evaluatePodSecurity(validate["podSecurity"], o);
      }
      const message = str(match.resolve(str(validate["message"]), true));
      if ("deny" in validate) {
        const deny = validate["deny"];
        const otherForms = ["cel", "pattern", "anyPattern", "foreach", "podSecurity", "manifests", "assert"];
        if (!isObj(deny) || Object.keys(deny).some((k) => k !== "conditions") || otherForms.some((k) => k in validate)) {
          return unsupported("validate.deny");
        }
        const resolvedConditions = match.resolve(deny["conditions"]);
        const hit = evaluateLiteralConditions(resolvedConditions);
        if (hit === undefined) return unsupported("validate.deny.conditions");
        if (!hit) return { status: "pass", message: PASS };
        return {
          status: "fail",
          evidence: { kind: "deny", messages: matchedDenyMessages(resolvedConditions) },
          message: message ? same(message) : l("Điều kiện từ chối đã khớp.", "The deny conditions matched."),
        };
      }
      if (isObj(validate["cel"])) {
        const cel = validate["cel"];
        const evalCtx = celContext(o, ns, env);
        return celChecks(list(cel["expressions"]), list(cel["variables"]), evalCtx, message, false, (expression, context) => evaluateKyvernoCel(expression, context, false));
      }
      const patterns =
        validate["pattern"] !== undefined
          ? [validate["pattern"]]
          : Array.isArray(validate["anyPattern"])
            ? validate["anyPattern"]
            : null;
      if (!patterns) {
        const kind = ["foreach", "podSecurity", "manifests", "assert"].find((k) => validate[k] !== undefined);
        return unsupported(`validate.${kind ?? "?"}`);
      }
      const resolvedPatterns = match.resolve(patterns);
      if (!Array.isArray(resolvedPatterns)) return unsupported("{{ variables }}");
      let where: string | null = null;
      let skipped = 0;
      const failures: { index: number; path: string | null }[] = [];
      let unsupportedPattern: string | undefined;
      for (const [index, p] of resolvedPatterns.entries()) {
        const reason = unsupportedValidationPattern(p, classicContainerGlobal(p)?.entry);
        if (reason) {
          unsupportedPattern ??= reason;
          continue;
        }
        const r = matchPattern(o, p, true);
        if (r.status === "unsupported") {
          unsupportedPattern ??= "ordered comparison operand";
          continue;
        }
        if (r.status === "pass") return { status: "pass", message: PASS };
        if (r.status === "skip") skipped++;
        if (r.status === "fail") failures.push({ index, path: r.path });
        where ??= r.path;
      }
      if (unsupportedPattern) return unsupported(`validate.pattern (${unsupportedPattern})`);
      if (skipped > 0 && skipped === resolvedPatterns.length) {
        return { status: "skipped", message: l("Điều kiện anchor không khớp.", "Anchor condition did not match.") };
      }
      const at = where ? ` (${where})` : "";
      return {
        status: "fail",
        evidence: { kind: validate["pattern"] !== undefined ? "pattern" : "anyPattern", failures },
        message: message
          ? same(`${message}${at}`)
          : l(`Tài nguyên không khớp pattern${at}.`, `The resource does not match the pattern${at}.`),
      };
    },
  };
}

function mutateUnit(ctx: RuleContext, mutate: Obj): Unit {
  const { policy, name, target, blocked } = ctx;
  return {
    policy,
    rule: name,
    type: "mutate",
    action: "Audit",
    run: (obj, ns, env) => {
      const match = target(obj, ns, env, true);
      if (!match) return null;
      const { o, scopeError } = match;
      const stop = blocked(scopeError);
      if (stop) return stop;
      if ("autogenned" in match && match.autogenned) return unsupported("mutate: autogen controller patch");
      const patch = mutate["patchStrategicMerge"];
      if (patch === undefined) {
        const kind = ["patchesJson6902", "foreach", "targets"].find((k) => mutate[k] !== undefined);
        return unsupported(`mutate.${kind ?? "?"}`);
      }
      const resolvedPatch = match.resolve(patch);
      if (resolvedPatch === UNRESOLVED) return unsupported("{{ variables }}");
      const changes: MergeChange[] = [];
      const next = strategicMerge(o, resolvedPatch, "", changes);
      if (!changes.length || !isObj(next))
        return { status: "pass", message: l("Không cần sửa gì.", "Nothing to change.") };
      return {
        status: "mutated",
        message: l("Kyverno sửa tài nguyên trước khi lưu.", "Kyverno edits the resource before it is stored."),
        changes,
        obj: next,
      };
    },
  };
}

function generateUnit(ctx: RuleContext, generate: Obj): Unit {
  const { policy, name, target, blocked } = ctx;
  const { name: generateName, namespace, ...otherFields } = generate;
  let templateError: string | undefined;
  try {
    if ([generateName, namespace].some((value) => value !== undefined && typeof value !== "string"))
      templateError = "generate target fields";
    else if (JSON.stringify(otherFields).includes("{{")) templateError = "generate {{ variables }}";
  } catch {
    templateError = "generate YAML values";
  }
  return {
    policy,
    rule: name,
    type: "generate",
    action: "Audit",
    run: (obj, ns, env) => {
      const match = target(obj, ns, env, false);
      if (!match) return null;
      const { o, scopeError } = match;
      const stop = blocked(scopeError);
      if (stop) return stop;
      // Generate only models target identity. Do not claim success if the
      // rule needs substitutions anywhere outside the supported target fields.
      if (templateError) return unsupported(templateError);
      const subst = (text: string) =>
        text.replace(
          /(?<![\\{])\{\{\s*request\.(object\.metadata\.name|(?:object\.metadata\.)?namespace)\s*\}\}(?!\})/g,
          (_, field: string) => field === "object.metadata.name" ? nameOf(o) : ns,
        );
      const targetName = subst(str(generateName, name));
      const into = subst(str(namespace, ns));
      if ([targetName, into].some((value) => value.includes("{{")))
        return unsupported("generate {{ variables }}");
      const item = { kind: str(generate["kind"], "Resource"), name: targetName };
      return {
        status: "generated",
        message: l(
          `Tạo ${item.kind} "${item.name}"${into ? ` trong namespace ${into}` : ""}.`,
          `Creates ${item.kind} "${item.name}"${into ? ` in namespace ${into}` : ""}.`,
        ),
        generated: [item],
      };
    },
  };
}

function verifyImagesUnit(ctx: RuleContext, verify: Obj[]): Unit {
  const { policy, name, spec, policyActionOverride, target, blocked } = ctx;
  const actions = new Set(verify.map((entry) => toAction(entry["failureAction"] ?? spec["validationFailureAction"])));
  const mixedActions = actions.size > 1;
  return {
    policy,
    rule: name,
    type: "verifyImages",
    action: policyActionOverride || mixedActions ? null : toAction(verify[0]?.["failureAction"] ?? spec["validationFailureAction"]),
    run: (obj, ns, env) => {
      const match = target(obj, ns, env, true);
      if (!match) return null;
      const { o, scopeError } = match;
      const stop = blocked(scopeError, policyActionOverride);
      if (stop) return stop;
      const refs = verify.flatMap((v) => [
        ...strings(v["imageReferences"]),
        ...(typeof v["image"] === "string" ? [v["image"]] : []),
      ]);
      const checked = imagesOf(o).filter((img) => refs.some((r) => glob(r, img)));
      if (!checked.length) return null;
      if (mixedActions) return unsupported("verifyImages mixed failureActions");
      const crypto = ["attestors", "attestations", "verifyDigest", "mutateDigest", "required", "skipImageReferences", "type", "key", "keyless", "roots", "repository"].find((key) =>
        verify.some((entry) => entry[key] !== undefined));
      if (crypto) return unsupported(`verifyImages.${crypto}: registry and cryptographic verification`);
      const unsigned = checked.filter((img) => !env.signed.some((s) => glob(s, img)));
      if (!unsigned.length)
        return { status: "pass", message: l("Giả định image đã ký theo dữ liệu mẫu; chưa xác minh chữ ký.", "Assumed signed from fixture data; no signature was verified.") };
      return {
        status: "fail",
        message: l(
          `Dữ liệu mẫu chưa đánh dấu đã ký (không xác minh chữ ký): ${unsigned.join(", ")}`,
          `Fixture does not mark these images as signed (no signature was verified): ${unsigned.join(", ")}`,
        ),
      };
    },
  };
}

export function unitsFromKyvernoV1(doc: Obj): Unit[] {
  const policy = nameOf(doc) || "policy";
  const spec = isObj(doc["spec"]) ? doc["spec"] : {};
  const home = kindOf(doc) === "Policy" ? str(dig(doc, "metadata", "namespace"), "default") : null;
  const controllers = dig(doc, "metadata", "annotations", "pod-policies.kyverno.io/autogen-controllers");
  const selected = typeof controllers === "string" ? controllers.split(",") : [];
  const annotationError = controllers !== undefined &&
    (typeof controllers !== "string" || selected.includes("all"));
  const autogen = !selected.includes("none") && classicAutogenEligible(list(spec["rules"]));
  const units: Unit[] = [];
  const policyActionOverride = hasNonemptyField(spec["validationFailureActionOverrides"])
    ? "spec.validationFailureActionOverrides"
    : undefined;

  for (const [i, raw] of list(spec["rules"]).entries()) {
    if (!isObj(raw)) continue;
    const rule = raw;
    const selectorIssue = invalidRuleSelector(rule);
    const selectorError = selectorIssue ? unsupported(selectorIssue) : null;
    const name = str(rule["name"], `rule-${i + 1}`);
    const scoped = (o: Obj, ns: string, env: Env) => {
      const match = blockMatch(rule["match"], o, ns, env, false, selectorError !== null);
      if (match === false) return null;
      if (selectorError) return { o, scopeError: selectorError };
      const exclude = blockMatch(rule["exclude"], o, ns, env, true);
      if (exclude === true) return null;
      const unsupportedFilter =
        typeof match === "string" ? `match.${match}` : typeof exclude === "string" ? `exclude.${exclude}` : null;
      return { o, scopeError: unsupportedFilter ? unsupported(unsupportedFilter) : null };
    };
    const target = (o: Obj, ns: string, env: Env, pods: boolean): TargetMatch | null => {
      if (home !== null && (ns !== home || kindOf(o) === "Namespace")) return null;
      const direct = scoped(o, ns, env);
      const canAutogen = autogen && (controllers === undefined || annotationError || selected.includes(kindOf(o)));
      const view = !direct && pods && canAutogen ? podView(o) : null;
      const matched = direct ?? (view ? scoped(view, ns, env) : null);
      if (!matched) return null;
      const unresolved = () => UNRESOLVED as unknown;
      if (annotationError) return { ...matched, scopeError: unsupported("metadata.annotations: autogen-controllers"), resolve: unresolved };
      if (matched.scopeError) return { ...matched, resolve: unresolved };
      if (env.exceptions.length) {
        const effectiveRule = direct ? name : `${kindOf(o) === "CronJob" ? "autogen-cronjob" : "autogen"}-${name}`;
        const e = exceptionFor(env.exceptions, home ? `${home}/${policy}` : policy, effectiveRule,
          (block, exclude) => blockMatch(block, o, ns, env, exclude));
        if (e?.error) return { ...matched, scopeError: unsupported(e.error), resolve: unresolved };
        if (e?.skip) return { ...matched, resolve: unresolved, scopeError: { status: "skipped" as const,
          message: l(`Bỏ qua theo PolicyException ${e.skip}.`, `Skipped by PolicyException ${e.skip}.`) } };
      }
      const prep = prepareStaticRule(rule, matched.o, ns, env.staticInputs);
      if ("skip" in prep) return null;
      if ("error" in prep) return { ...matched, scopeError: unsupported(prep.error), resolve: unresolved };
      return { ...matched, autogenned: !direct, resolve: (value: unknown, message = false) => substituteStatic(value, prep.scope, message) };
    };
    const blocked = (scopeError: RunOut | null, actionOverride?: string): RunOut | null => {
      if (scopeError) return scopeError;
      if (rule["celPreconditions"] !== undefined) return unsupported("celPreconditions");
      if (spec["applyRules"] === "One") return unsupported("spec.applyRules: One");
      if (actionOverride) return unsupported(actionOverride);
      return null;
    };

    const ctx: RuleContext = { policy, name, spec, rule, policyActionOverride, target, blocked };
    const validate = rule["validate"];
    if (isObj(validate)) units.push(validateUnit(ctx, validate));
    const mutate = rule["mutate"];
    if (isObj(mutate)) units.push(mutateUnit(ctx, mutate));
    const generate = rule["generate"];
    if (isObj(generate)) units.push(generateUnit(ctx, generate));
    const verify = list(rule["verifyImages"]).filter(isObj);
    if (verify.length) units.push(verifyImagesUnit(ctx, verify));
  }
  return units;
}
