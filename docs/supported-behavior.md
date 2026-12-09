# Supported policy behavior

The browser simulator implements a subset of Kyverno admission semantics. The fixtures in `src/test/fixtures/kyverno-matrix.ts` encode the browser simulator’s expected outcomes and run in CI via `src/test/support-matrix.test.ts`. These tests check local behavior, not full upstream parity. The static app always evaluates locally, without a cluster or the Kyverno CLI.

## Kyverno v1 (`kyverno.io/v1` ClusterPolicy/Policy)

| Behavior                                                                          | Status      | Notes                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validate` with `pattern` / `anyPattern`                                          | Supported   | Pattern anchors and operators covered in `pattern.ts`                                                                                                                                                                                   |
| `validate.deny`                                                                   | Unsupported | Even with `Enforce`, a deny condition is not simulated; this is distinct from blocking on a failed supported pattern.                                                                                                                   |
| `validate.message` request variables                                              | Partial     | Resolves simple request name and namespace fields (including `request.object.metadata.name` and `request.object.metadata.namespace`) and `request.operation` (`CREATE`). Other placeholders stay literal and do not change the verdict. |
| `validate` with CEL `expression`                                                  | Partial     | Common CEL operators; complex expressions may be unsupported                                                                                                                                                                            |
| `validationFailureAction` Enforce / Audit / Warn                                  | Supported   | Enforce rejects, Audit reports, Warn warns                                                                                                                                                                                              |
| `validate.failureActionOverrides`, legacy `spec.validationFailureActionOverrides` | Unsupported | Matching validation rules (and image checks governed by legacy overrides) report unknown without assuming the default action.                                                                                                           |
| `spec.applyRules: One`                                                            | Unsupported | The simulator does not guess which rule would run first.                                                                                                                                                                                |
| `match` / `exclude` with `subjects`, `roles`, or `clusterRoles`                   | Unsupported | Reports unknown when the scope depends on the caller. Resource filters that settle the scope on their own still apply.                                                                                                                  |
| `mutate` with `patchStrategicMerge`                                               | Supported   | Runs before validate, matching admission order                                                                                                                                                                                          |
| `mutate` with `patchesJson6902`, `foreach`, `targets`                             | Unsupported | Rule result is `error`; resource shows "not evaluated", never a silent pass                                                                                                                                                             |
| `generate`                                                                        | Partial     | Synchronous generate only                                                                                                                                                                                                               |
| `verifyImages`                                                                    | Partial     | Signature checks against the context's `signedImages` list                                                                                                                                                                              |
| Autogen for controller pod templates                                              | Partial     | Deployment/StatefulSet/DaemonSet/ReplicaSet/Job/CronJob templates are evaluated as Pods and marked `viaTemplate`                                                                                                                        |
| `validate.foreach`                                                                | Unsupported | Returns `error` instead of approximating per-item validation.                                                                                                                                                                           |
| Rule `preconditions`, `celPreconditions`, `context`                               | Unsupported | Returns `error` for a resource that could match the rule; applies to validate, mutate, generate, and verifyImages.                                                                                                                      |

## CEL policies (`policies.kyverno.io/v1` ValidatingPolicy etc.)

| Behavior                                        | Status    | Notes                    |
| ----------------------------------------------- | --------- | ------------------------ |
| `matchConstraints` resource/namespace selectors | Supported |                          |
| `validationActions` Deny / Audit / Warn         | Supported |                          |
| `variables` + `expression` evaluation           | Partial   | Same CEL subset as above |

## Kubernetes native ValidatingAdmissionPolicy

`ValidatingAdmissionPolicy` is recognized but is not simulated for resources within its match constraints. Validation actions belong to the [ValidatingAdmissionPolicyBinding](https://kubernetes.io/docs/reference/kubernetes-api/admissionregistration/validating-admission-policy-binding-v1/), not the policy. Native binding evaluation is not implemented, so pasting a policy with or without a binding must not imply `Deny`, `Audit` or `Warn` ([#56](https://github.com/newnol/policy-builder/issues/56)).

## Known divergences from upstream

- Autogen rules are not rewritten; controller templates are evaluated directly and flagged in the UI.
- Background scanning and PolicyReport generation are out of scope: Audit is reported as a simulated outcome only.
- `mutate` `patchesJson6902` and `foreach` are listed as Unsupported rather than approximated.

An applicable unsupported rule reports “not simulated” (status `error`) and marks the run incomplete. A resource is not shown as a clean pass when any of its rules could not be evaluated.
