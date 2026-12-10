# Dense SVG selection smoke test

From the repo root with dependencies installed:

```sh
bunx vite build --config docs/benchmarks/map/vite.config.mjs
python3 -m http.server 8080 --directory .bench-dist
```

Open `http://localhost:8080/docs/benchmarks/map/index.html?n=500` in Chromium. Repeat with 100 and 1000. Turn on **Emulate CSS media feature prefers-reduced-motion: reduce** in DevTools' Rendering panel, then reload. Inspect JSON below the map: group activation via Enter, selected resource, SVG descendants, and sweep visibility. In aggregate mode, focus the selected workload, press Enter to open its evidence and Escape to return focus. This isolated component fixture uses ten namespaces, one selected flagged Pod, and precomputed results; it excludes YAML parsing, CSS/theme, lazy-loading, filtering UI and Studio list rendering. It is not an end-to-end speed benchmark.

Three reloads each, headless Chrome 159 (reduced motion), before at `9f41057` vs after:

| Pods | SVG descendants before → after | Visible selected workload before → after | Mount-to-fitted-frame median, ms before → after |
| ---: | --- | --- | --- |
| 100 | 449 → 449 | yes → yes | 79 → 61 |
| 500 | 66 → 72 | no → yes | 28 → 48 |
| 1000 | 66 → 72 | no → yes | 40 → 39 |

These single-machine timings are noisy; do not infer a speedup. The repeatable bound here is six extra SVG descendants for one selected flagged Pod, independent of the number of Pods in these ten namespaces. Namespace count itself is not bounded.

## Policy links

Open the same fixture with `?n=24&links=1` to supply an active policy with 24 workload results. The map should render no links until **Policy → matched resources** is activated. Tab to the toggle, press Space to show the overlay, then Enter to hide it. The overlay itself has no tab stops; read statuses on the tiles or open their evidence. These lines show simulator results for one policy, not network traffic, resource dependencies, or runtime behavior. Namespace header-only results and skipped-only results do not get lines.

Headless Chrome 159: SVG descendants were 193 on the selection patch, 193 with this toggle off, and 225 with it on (24 lines). The toggle was absent with 25, 201, 500 and 1,000 matched workload inputs. The fixture uses precomputed results and excludes production CSS; this is a bound and keyboard check, not a Studio rendering-speed claim.
