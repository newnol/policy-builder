# Supported policy behavior

The browser simulator implements a subset of Kyverno admission semantics. The fixtures in `src/test/fixtures/kyverno-matrix.ts` encode the browser simulator’s expected outcomes and run in CI via `src/test/support-matrix.test.ts`. These tests check local behavior, not full upstream parity. The static app always evaluates locally, without a cluster or the Kyverno CLI. See [Kyverno CLI comparison](kyverno-parity.md) for version-pinned comparisons, observed limits, and the separate live admission matrix.

## Kyverno v1 (`kyverno.io/v1` ClusterPolicy/Policy)

| Behavior                                                                          | Status      | Notes                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validate` with `pattern` / `anyPattern`                                          | Supported   | Classic validation reports Not simulated for global anchors outside the verified single scalar selector in one `spec.containers` entry, nested-array patterns, ranges and ordered comparisons with unsupported operands (such as duration or unimplemented quantity syntax)                                                                                                                                                                                       |
| `validate.deny.conditions`                                                        | Partial     | Literal comparisons in `any` / `all` groups (both must hold when combined) and legacy lists (all must hold). A match uses the rule’s Enforce / Audit / Warn action. See limits below.                                                       |
| `validate.message` variables                                                      | Partial     | Scalars from the static context are substituted. Unresolved message-only placeholders stay literal and do not decide the verdict.                                                                                                           |
| `validate` with CEL `expression`                                                  | Partial     | Common CEL operators; complex expressions may be unsupported                                                                                                                                                                                |
| `validationFailureAction` Enforce / Audit / Warn                                  | Supported   | Enforce rejects, Audit reports, Warn warns                                                                                                                                                                                                  |
| `validate.failureActionOverrides`, legacy `spec.validationFailureActionOverrides` | Unsupported | Matching validation rules (and image checks governed by legacy overrides) report unknown without assuming the default action.                                                                                                               |
| `spec.applyRules: One`                                                            | Unsupported | The simulator does not guess which rule would run first.                                                                                                                                                                                    |
| `match` / `exclude` with `subjects`, `roles`, or `clusterRoles`                   | Unsupported | Reports unknown when the scope depends on the caller. Resource filters that settle the scope on their own still apply.                                                                                                                      |
| `mutate` with `patchStrategicMerge`                                               | Supported   | Runs before validate, matching admission order                                                                                                                                                                                              |
| `mutate` with `patchesJson6902`, `foreach`, `targets`                             | Unsupported | Rule result is `error`; resource shows "not evaluated", never a silent pass                                                                                                                                                                 |
| `generate`                                                                        | Partial     | Target identity only. Supports request object name and request namespace substitutions in target name/namespace; other substitutions report “not simulated”. |
| `verifyImages`                                                                    | Partial     | Fixture assumptions from context `signedImages`; no registry or signature verification. Mixed failure actions are not simulated.                                                                                                                                                                                  |
| `validate.podSecurity`                                                            | Partial     | Baseline and Restricted; omitted version or `latest` refers to the checks bundled with [Kyverno v1.13.4](https://github.com/kyverno/kyverno/blob/v1.13.4/go.mod), not the current Kubernetes release. See [PSS scope](#pod-security-scope). |
| Autogen for controller pod templates                                              | Partial     | Deployment/StatefulSet/DaemonSet/ReplicaSet/Job/CronJob templates are evaluated as Pods and marked `viaTemplate`                                                                                                                            |
| `validate.foreach`                                                                | Unsupported | Returns `error` instead of approximating per-item validation.                                                                                                                                                                               |
| Rule `preconditions`, `context`, and `{{ … }}` substitution                       | Partial     | See the static context subset below. `celPreconditions` still returns unknown.                                                                                                                                                              |

### Static context subset (classic rules)

- Match/exclude are checked first. A false precondition skips the rule (not pass); missing data or an unsupported operator yields **unknown**, never a guessed pass. The any/all and legacy lists use the same literal condition evaluator as deny.
- Whole-field references in validate patterns and strategic merge patches retain their JSON type. Embedded references accept scalars only. A dotted JMESPath path, quoted JSON field name, or numeric index is supported (including whitespace around path delimiters), e.g. `{{ request.object.spec.containers[0].name }}`. Functions, projections, nested or escaped substitution and dynamic keys are not simulated. This deliberately small parser adds **no browser dependency** and does not execute policy code.
- Request fields: `request.object`, `request.name`, `request.namespace`, and `request.operation` (CREATE). For an explicit **synthetic caller**, supply a context document such as `request: {userInfo: {username: "system:serviceaccount:shop:builder"}}`. `serviceAccountName` and `serviceAccountNamespace` are derived from this caller, not the Pod's service account. An explicitly supplied non-service-account username yields empty strings; an unavailable caller is not guessed. Unknown callers, old objects, and `element` outside a foreach iteration are unavailable. Foreach itself is still unsupported.
- Inline `variable` entries resolve in order; `value` can be a literal or template, and `jmesPath` selects from that value or from the current context. Templates in `variable.jmesPath` must resolve to a supported static path; `@` is supported only with an explicit inline `value`. A missing property can use `default`; an unsupported expression cannot. A ConfigMap reference requires an explicit name/namespace and a unique, matching core/v1 ConfigMap document in resources or context (no API lookup). API calls, registry lookups and Secret payload substitution remain unavailable.
- Simulator fixtures: `src/test/static-context-55.test.ts`. The stored admission and CLI-fixture namespaces are distinct from the Pod service account. A Kyverno v1.19.1 resource-file fixture with user info confirmed dynamic JMESPath, caller fields, a validation message and a strategic label patch; the broader static subset is not a claim of full CLI parity. [Kyverno variables](https://kyverno.io/docs/policy-types/cluster-policy/variables/) · [Context sources](https://kyverno.io/docs/policy-types/cluster-policy/external-data-sources/)

## CEL policies (`policies.kyverno.io/v1` ValidatingPolicy etc.)

| Behavior                                        | Status    | Notes                    |
| ----------------------------------------------- | --------- | ------------------------ |
| `matchConstraints` resource/namespace selectors | Supported |                          |
| `validationActions` Deny / Audit / Warn         | Supported |                          |
| `variables` + `expression` evaluation           | Partial   | Same CEL subset as above |

## Offline UPDATE for Kyverno CEL validating policies

Without an `admission` document, the workspace models CREATE as before. To model a root UPDATE, put exactly one after manifest in **Resources** and put one document like the following in **Context**:

```yaml
admission:
  operation: UPDATE
  oldObject:
    apiVersion: v1
    kind: Pod
    metadata: { name: example, namespace: demo }
    spec:
      containers:
        - { name: app, image: example.invalid/app:1 }
```

The before and after objects must identify the same resource. If both include a UID, it must also match; a changed resourceVersion is allowed. If the scope of a custom resource is unknown, include its served CRD in **Context**. CEL sees the after manifest as `object`, the before manifest as `oldObject`, and `request.operation` as `UPDATE`. Missing or ambiguous inputs produce an input error instead of falling back to CREATE. This is a pure browser evaluation; it does not run API validation, defaulting, conversion, other admission controllers, or any live lookups. Classic Kyverno, native ValidatingAdmissionPolicy, and PSA are not evaluated as if they supported this UPDATE mode. See the [Argo CD example](examples/argo-project-update/README.md).

## Kubernetes native ValidatingAdmissionPolicy

A native v1 policy is **inactive without a binding** in the pasted inputs. Put bindings in the policy or context buffer. For a simulated root CREATE, a resource must satisfy both the policy’s `matchConstraints` and the binding’s optional `matchResources`. Each binding supplies its own actions, never the VAP itself. If a binding omits `paramRef` while the policy declares `paramKind`, CEL receives `params: null`. For multiple actions there is one result row per action; a failed Deny blocks. A binding that does not select the resource contributes no rows. A definitively false CEL match condition skips the policy even when another match condition has an evaluation error. If no condition is false, an evaluation error remains “not simulated”; the simulator does not model the API server’s failurePolicy decision.

A named or label-selected `paramRef` resolves against the resources and context **by the policy's exact parameter GVK**; namespaced params are looked up in the binding’s explicit parameter namespace or, if omitted, the request namespace. Each selected object is exposed to CEL as `params`. Missing, ambiguous, or unresolved parameters are **not simulated**, not a pass or an inferred denial, even for `parameterNotFoundAction: Allow`. Supply the CRD when a custom parameter's scope cannot be established. In native CEL, only direct access to `request.operation`, `request.name`, `request.namespace`, `request.dryRun`, and `request.kind` is modeled for this simulated CREATE. Other request fields, indexed request access, Secret parameters, authorization/identity lookups, cross-version conversion and missing namespace-label data are not simulated. This is not a full Kubernetes API validator. [Kubernetes binding semantics](https://kubernetes.io/docs/reference/access-authn-authz/validating-admission-policy/)

## Kyverno v2 PolicyException

A `kyverno.io/v2` exception in policy or context can exempt a matching resource from a **named classic rule**. Match the ClusterPolicy by name, or a namespaced Policy by `namespace/name`. Use the original rule name for Pods and its generated name for an autogen controller. The exception’s namespace identifies the exception; its resource filters choose the targets. For this offline simulation the supplied exception is assumed enabled and in an authorized exception namespace; **this does not establish live cluster configuration**.

The simulator checks `match` and optional `exclude` before applying an exception. The matching rule row shows the exception by namespace/name; an excepted rule is **skipped, not passed**, and does not mutate or generate anything. Caller-dependent filters, conditions, and unsupported exception fields return “not simulated” instead of granting an exemption. This legacy binding is separate from CEL PolicyException. [Kyverno legacy exception semantics](https://release-1-19-0.kyverno.io/docs/guides/exceptions/)

### Literal deny conditions

Supported operators: `Equals`, `NotEquals`, `AnyIn`, `AllIn`, `AnyNotIn`, `AllNotIn`, legacy `In` / `NotIn`, and the four inclusive/exclusive numeric and duration comparisons. Use native YAML arrays for membership. For a list of keys, legacy `In` requires every key in the value list; `NotIn` requires at least one missing key.

The simulator compares literal scalars and common quantities (e.g. `128Mi`) and durations (e.g. `1h30m`). Templates in operands, wildcards, range or JSON-encoded sets, empty condition groups, and unsupported operand types/units or precision give **not simulated**, including in a group with another known result. See [Kyverno condition operators](https://kyverno.io/docs/policy-types/cluster-policy/preconditions/#operators). This is a browser subset, not full upstream validation.

## Repeated input identities

Inputs with the same kind, namespace and name are separate examples, never merged into one result. Each gets a numbered row and keeps its own verdict on the map and in the resource list. They are not evidence that both objects coexist in one cluster. A result points to its exact saved YAML row; if that source file was edited, save and run again before jumping to the row.

If multiple supplied core/v1 Namespace manifests share a name, each distinct label snapshot remains a candidate for a workload in that namespace. A supported namespace selector keeps its result if all snapshots match or all reject it; differing results are **not simulated** rather than using whatever was pasted last. This applies to classic match/exclude, native VAP and binding selectors, Kyverno CEL policy selectors, and classic PolicyExceptions. Without a saved Namespace only the built-in namespace name label is known. Arbitrary CEL using `namespaceObject` is not evaluated across conflicting label snapshots. A literal `false` CEL match condition can still keep such a resource out of scope without evaluating the ambiguous context.

## Secret mutation previews

Engine mutation results omit top-level Secret `data` and `stringData` from before/after YAML. A changed payload is shown only as its field name, without keys or values. The simulated object still includes its payload for subsequent rules. This is preview redaction, not workspace sanitization: editor input and exported workspaces preserve source YAML, and policy messages or other fields can contain sensitive text.

## Known divergences from upstream

- Autogen rules are not rewritten; eligible controller templates are evaluated directly and flagged in the UI. Classic policy-wide eligibility and explicit supported controller lists are checked before using a Pod template.
- Background scanning and PolicyReport generation are out of scope: Audit is reported as a simulated outcome only.
- `mutate` `patchesJson6902` and `foreach` are listed as Unsupported rather than approximated.

An applicable unsupported rule reports “not simulated” (status `error`) and marks the run incomplete. A resource is not shown as a clean pass when any of its rules could not be evaluated. Explicit scalar or array values in the policy input (including non-object entries inside a Kubernetes List) are skipped with a warning and mark overall coverage incomplete; valid policy results stay intact. Empty YAML separators and comment-only documents do not count.

### Pod security scope

For matched core/v1 Pods and supported controller templates, the simulator checks host namespaces, HostProcess, privileged containers, capabilities, hostPath, host ports, AppArmor (including beta annotations), SELinux, proc mount, seccomp and sysctls. Restricted also checks volume types, privilege escalation, effective non-root requirements, non-zero user IDs when set, dropped capabilities and required seccomp. On Windows the three Linux-only Restricted requirements (privilege escalation, capabilities and seccomp) do not apply; Baseline checks still run. This is a manifest check, not API schema validation or proof of node enforcement.

Only unversioned/`latest` uses the [pinned PSA fork](https://github.com/kyverno/pod-security-admission/tree/7fb54a8d376d/policy); explicit versions, unknown OSes and user-namespace relaxation report unknown. In particular this pin does not allow the newer SELinux `container_engine_t` type. Exclusions are checked against the [v1.13.4 control names, fields and image scope](https://github.com/kyverno/kyverno/blob/v1.13.4/pkg/pss/utils/mapping.go). A pod-level exemption does not grant the same permission to a container. An image exemption applies only to the matching containers. If `restrictedField` is supplied, provide `values` as well; one allowed capability does not exempt a list containing another disallowed capability.

**Limits:** patterns support literals or one `*`. Other wildcard forms, annotation-specific field exemptions, value filters on required/valueless or repeated ambiguous indexed violations, unscoped pod exemptions for Restricted seccomp/non-root are not simulated. Supported control families and positive, negative and unknown cases are exercised in `src/test/pod-security.test.ts`. This is not full Kyverno CLI parity.

### Pinned offline template packs

The Policy templates → Policy packs menu adds local files and examples, without fetching manifests or contacting a cluster. Baseline contains 12 policies; Restricted reuses those 12 and adds 7; Best Practices contains 15. Seven additional Preview packs cover Ingress, RBAC, Reliability, Secrets and service accounts, Argo CD, Flux, and Linkerd. They are curated previews, not comprehensive. Existing edits, disabled files and colliding paths are preserved. Packs and individual templates are always added as drafts. Use **Save & run** to update the simulation, or **Undo add** to remove untouched files from the latest template insertion.

Policies are vendored from [kyverno/policies at 39ad3ce](https://github.com/kyverno/policies/tree/39ad3cebdfcd9da4cd8129f36ae9b0f4016d5d27), licensed under [Apache-2.0](../public/licenses/kyverno-policies-Apache-2.0.txt). Each YAML header links to its exact upstream file. The original packs use adapted upstream fixtures and the preview packs use synthetic examples. They are examples for the simulator, not deployment instructions. The upstream policies declare a minimum Kyverno version (generally 1.19.1); the historical v1.13.x CLI reference does **not** establish equivalence for these newer policies.

**What has been checked:** one compliant and one violating CREATE fixture for each of the 44 unique policies, compared with the pinned upstream expectations. With empty workspace exception data, 42 violating fixtures report an Audit finding, Require Probes is blocked, and the Secret token type violation remains Not simulated. Of the 44 compliant fixtures, 43 pass and the modern CronJob is out of scope for the deprecated-API control. A pass on one input does not imply full policy support or cluster compliance.

**CEL PolicyException:** supply it in workspace policy or context YAML. For Kyverno `ValidatingPolicy` and `NamespacedValidatingPolicy`, the simulator matches `policyRefs` by kind and name and evaluates exception `matchConditions` against the simulated request. No matching exception means empty `exceptions.allowedValues` and `exceptions.allowedImages`. Matches add `spec.allowedValues` and `spec.images`; a match with neither value list populated skips the policy (or reports pass when explicitly configured). Unsupported fields (including expiry and evaluation mode), ambiguous context and unsupported matching expressions are not treated as a grant. The workspace does not establish whether the live cluster has enabled or authorized these exceptions.

The pack fixtures above use ordinary CREATE. The separate [Argo CD UPDATE walkthrough](examples/argo-project-update/README.md) shows the explicit single-resource UPDATE model. Subresources (including ephemeral-container updates), real request identity, live lookups and live exception admission behavior are not covered. Deployment controls, policy-level exception data and non-CREATE behavior need separate upstream validation. The [pack matrix](../src/test/fixtures/pack-matrix.ts) records the expected outcomes without rewriting the upstream YAML.

### Pinned Require Labels demo evaluator

The separate `runPinnedRequireLabelsDemo` evaluator reads only the bundled
`require-labels` policy, six derived Pods, and one exact matching exception from
[kyverno/policies at 39ad3ce](https://github.com/kyverno/policies/tree/39ad3cebdfcd9da4cd8129f36ae9b0f4016d5d27/best-practices-vpol/require-labels),
under the [Apache-2.0 license](../public/licenses/kyverno-policies-Apache-2.0.txt).
The six Pods are a hardened derivative: their names, namespaces, labels and
expected outcomes are unchanged, while CPU, memory and ephemeral storage are
bounded and service-account token automount is disabled. The pinned CEL policy,
exception and upstream test expectations are unchanged. The demo does not accept
workspace YAML or exception values. It changes no saved
objects and is not a new mode of the workspace simulator.

With exception data not supplied, the four missing/empty-label cases remain
Unknown. With an explicitly empty example set all four are audited. With the
pinned exception only `test/exception-labels` changes from an Audit finding to
Pass; the label is still absent. These are simulated rule outcomes, not
admission decisions or a claim about cluster configuration. The fixed fixture
results were verified with the official offline Kyverno CLI v1.19.1 for both
the untouched upstream fixtures and the hardened demo inputs.
The isolated example still does not load workspace exceptions.

Open **Examples → Compare sample exceptions: require-labels**, then choose
**Run demo comparison** to see how the three bundled scenarios differ for the
target Pod and a second Pod with the same missing label. The comparison runs in
the browser and neither loads nor changes workspace YAML, normal **Save & run**
results, or workspace exports. An Audit finding does not block a Pod.

For classic validation, [Kyverno v1.19.1 evaluates only the first scalar or map pattern entry](https://github.com/kyverno/kyverno/blob/v1.19.1/pkg/engine/validate/validate.go#L192-L209) against each resource entry; later pattern entries are ignored. A non-empty scalar/map pattern accepts an empty resource array; an empty pattern array fails. To negate a string use `!value`; classic Kyverno v1.19.1 reads `!=value` as negation of the literal `=value`, not as inequality against `value`.

### Simulator admission fidelity

Classic kind filters check explicit API groups and versions; subresource-only filters do not match the simulated root CREATE. A Pod mutation auto-generated for a controller is marked **Not simulated**, rather than silently skipping its potential changes.

Kyverno CEL uses only explicit `context.request.userInfo` for caller identity and an unambiguous Namespace manifest for `namespaceObject` on namespaced resources. Referencing unavailable data is **Not simulated**. The built-in namespace-name label inferred for matching selectors is not a synthetic Namespace object.

Classic `verifyImages` with cryptographic, digest, or image exclusion configuration is **Not simulated** for potentially matching images. A legacy fixture containing only image references and an action can illustrate `signedImages` assumptions; it does not verify signatures, digests, or attestations.

For Kyverno CEL policies, offline helper support includes quantity parsing/comparison and integer arithmetic, registry/repository/tag for ordinary tag-based image references, and the scalar-list `sets.contains`, `sets.equivalent` and `sets.intersects` helpers. It also supports common `isURL`/`url` parsing and scheme/hostname/port/escaped-path accessors without network I/O. It also supports bounded scalar ASCII `regex.extract` matches and common IPv4/IPv6 and CIDR parsing, family, masked prefix/length and containment. Digest references, non-scalar set comparisons, uncommon URL forms, richer regex patterns and IP/CIDR methods, and live helpers such as `http.*` and `resource.*` are not simulated. This is a bounded Kyverno 1.20.0 subset, not a Kubernetes CEL API replacement.

### Offline resource list context (Linkerd only)

For cluster-scoped Kyverno `ValidatingPolicy`, the three-argument CEL helper
`resource.List(apiVersion, resource, namespace)` can read an explicit local snapshot
of `policy.linkerd.io/v1beta1` `servers` or `httproutes` in the namespace of
the object being evaluated. Supply each queried list separately in the Context input:

```yaml
resourceLists:
  - apiVersion: policy.linkerd.io/v1beta1
    resource: servers
    namespace: demo
    complete: true
    items: [] # Explicitly empty, not missing
```

Each supplied item must have the requested version, kind and exact namespace and a
unique name. Missing, ambiguous, incomplete, oversized, or unsupported lists are
**Not simulated** when their values are needed. Normal CEL short-circuiting can make
an unused list unnecessary. Ordinary workload YAML is never used as a list.
No Kubernetes API, credentials, URLs, cross-namespace / all-namespace lists, selector
overload, or Secret resources are supported. Results are relative to the supplied
snapshot, not a live-cluster or admission proof; use synthetic or sanitized inputs.

The pinned Linkerd `require-linkerd-server` policy also runs with a complete same-namespace Server snapshot. It checks the upstream policy as written: Service selectors and Deployment Pod-template labels are compared to each Server's `podSelector.matchLabels`. A Deployment without declared ports does not need to read the snapshot. This tests policy logic only; it does not establish what a live Linkerd controller selects or enforces.
