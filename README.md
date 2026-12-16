<p align="center">
  <img src="public/logo.png" alt="Policy Builder" width="320">
</p>

# Policy Builder

A browser-local workspace for **visual testing and verification of Kyverno policies**. Load a policy and representative Kubernetes manifests, run a simulation, then trace each affected resource to the rule that explains its result. No cluster connection, kubeconfig, or AI authoring service is required.

## How to read a result

- **Browser simulation** predicts behavior for the supplied inputs; it is not a live admission decision.
- **Reference evidence** comes from checked-in synthetic fixtures run with pinned Kyverno versions. CLI results and actual API-server admission or background results are recorded separately.
- **Not simulated** means the browser cannot evaluate that behavior reliably. It is not a pass.

See [supported behavior](docs/supported-behavior.md) and [Kyverno parity and evidence](docs/kyverno-parity.md) for the exact coverage and limitations.

## Run locally

Install Node.js 22 and Bun 1.3.5, then:

```sh
git clone https://github.com/newnol/policy-builder.git
cd policy-builder
bun install --frozen-lockfile
bun run dev
```

Use `bun run lint`, `bun run test`, and `bun run build` to validate changes. See [contributing](CONTRIBUTING.md) for the pull request workflow. Everything you paste stays in your browser — see [local data & privacy](docs/local-data.md).

## Roadmap

See the [product roadmap](docs/roadmap.md). Current priorities are a seamless test-and-inspect flow and closer agreement with Kyverno on versioned, reproducible cases. AI authoring and autocomplete are out of scope.

## Deployment

The production site is a static SPA. Policy evaluation runs in the browser without an application API or cluster connection. See [deployment](docs/deployment.md) for Vercel and other static hosts.

## License

[MIT](LICENSE).

The offline policy packs include Apache-2.0 YAML and adapted example resources from [The Kyverno Authors' policy library](https://github.com/kyverno/policies/tree/39ad3cebdfcd9da4cd8129f36ae9b0f4016d5d27). See the [license](public/licenses/kyverno-policies-Apache-2.0.txt) and [tested pack coverage and limitations](docs/supported-behavior.md#pinned-offline-template-packs).
