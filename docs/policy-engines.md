# Adding policy engines

Policy Builder has two browser-local adapters: the Kyverno workspace engine and a dedicated Kubernetes Pod Security Admission (PSA) adapter for namespace labels.

## Try Kubernetes PSA in the workspace

In a separate workspace, replace the Policy input with:

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: demo
  labels:
    pod-security.kubernetes.io/enforce: baseline
    pod-security.kubernetes.io/enforce-version: v1.30
```

Replace the Resources input with this Pod and clear Context, then run the same workspace evaluation:

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: demo
  namespace: demo
spec:
  hostPID: true
  containers:
    - name: web
      image: nginx:1.27
```

The trace reports **blocked**. Change `hostPID` to `false` for a passing control. To see Audit without blocking, change both `enforce` labels to `audit` / `audit-version`. This is a native Namespace-label admission check, not a Kyverno policy; it does not require a Kyverno installation.

- Exact core/v1 Namespace names apply to core/v1 Pod CREATE fixtures. The adapter assumes privileged cluster defaults and no cluster exemptions. Warn inherits Enforce level/version when unset as in upstream; denied requests retain Audit findings but emit no warning.
- Pin each active mode to `v1.30`. Unpinned/newer profiles, missing Namespace input, and unsupported shared PSS fields such as user namespace relaxation report Unknown. Context documents, duplicate object identities, workload templates and ephemeral-container subresource requests are rejected explicitly. This is not Kubernetes API schema validation or a cluster compliance guarantee.
- Do not mix a PSA Namespace label document with Kyverno policy documents in the same policy input. The registry routes mixed input to PSA and returns an explicit input error; it does not silently evaluate one engine and discard the other.
- See Kubernetes PSA [v0.30.0 host-namespace fixtures](https://github.com/kubernetes/pod-security-admission/blob/v0.30.0/test/fixtures_hostNamespaces.go), [policy controls](https://github.com/kubernetes/pod-security-admission/tree/v0.30.0/policy), and [admission response precedence](https://github.com/kubernetes/pod-security-admission/blob/v0.30.0/admission/admission.go#L424-L485). `src/test/kubernetes-psa-adapter.test.ts` adapts the host-network/PID/IPC cases and tests local mode handling. An upstream parity expansion should compare the same PodSpecs, effective label versions and admission response against a disposable Kubernetes **v1.30** apiserver; browser tests alone do not establish live admission parity.

## Engine adapter contract

`src/lib/engines/` defines the seam between the UI and a policy technology:

- `types.ts` — `EngineAdapter`: `{ id, label, supports(policyYaml), evaluate(input) }`. Adapters are pure and local: they never touch the network, and unsupported input must come back as `error` rule results or run warnings, never a silent pass.
- `kyverno.ts` — the first adapter, wrapping `src/lib/kyverno/engine.ts` (`runEngine`).
- `kubernetes-psa.ts` — native namespace-label PSA adapter reusing the browser PSS control evaluator.
- `index.ts` — the registry (`ENGINES`), `selectEngine()` (first adapter that claims the policy YAML, Kyverno as fallback) and `evaluateWithEngine()`, which the studio calls instead of the engine directly.

## Adding a second engine

1. Implement `EngineAdapter` in `src/lib/engines/<name>.ts` with its own fixtures (positive, negative, malformed, unsupported).
2. Register it in `ENGINES` ahead of the fallback if it should claim its documents first.
3. Keep its logic out of React and the cluster map; translate all user-facing messages to Vietnamese and English.
4. Cross-check behavior against the upstream implementation with versioned fixtures (see [supported behavior](supported-behavior.md)); list divergences in the docs.

## Current structure

- `src/lib/kyverno/engine.ts`: parsing, evaluation, and scoring.
- `src/lib/kyverno/pattern.ts` and `cel.ts`: Kyverno-specific matching and CEL.
- `src/lib/kyverno/types.ts`: current evaluation and resource types.
- `src/lib/kyverno/samples.ts`: example inputs.
- `src/components/studio/`: editing and simulation interface.
- `src/components/scene/ClusterMap.tsx`: SVG visualization of results.
- `src/test/kyverno-engine.test.ts`: evaluation tests.

The YAML text is the source of truth. The simulator runs locally in the application and must distinguish unsupported or unknown behavior from a passing result. A simulation is not proof of actual admission-controller behavior.

## Suggested contribution process

1. Open an issue describing the policy technology, supported versions and scope. Identify which behavior will not be simulated.
2. Propose common input and result contracts, with adapter-specific logic in a separate module. Do not assume Kyverno rule types or results fit every engine.
3. Add versioned sample policies, resources and context as needed, along with positive, negative, malformed and unsupported cases. Where possible, compare behavior with the upstream policy engine using reproducible fixtures.
4. Integrate engine selection and translate UI messages into Vietnamese and English. Keep evaluation separate from React and map rendering.
5. Document limitations and add tests before opening the pull request. Coordinate architectural changes in the issue before creating a broad plugin system.

Treat samples and evaluation input as untrusted. Do not execute arbitrary policy code in the browser, send input to third parties, or introduce remote execution without an explicit design and security review.
