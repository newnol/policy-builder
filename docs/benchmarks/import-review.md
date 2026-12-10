# Folder import benchmark

This is a responsiveness check, not a throughput or device-wide performance guarantee. All manifests are synthetic, contain no secrets, and were not deployed. Two stages were measured separately: **select folder → review** (#78) and **confirm Add & run → evaluation** (#73).

## Reproduce

1. Generate equivalent synthetic inputs as described below. The sizes in the results table are the original measured fixtures, not a requirement for every reproduction.
2. Build the baseline and candidate with the same dependencies (`bun install --frozen-lockfile && bun run build`). Serve each build's `dist/client` over localhost. For initial review the baseline is `9f41057`, and the measured candidate is the pre-merge #78 worker tree `881e0dc1161ead016186a4a9e92369f763f61a53`. The final #78 alias was smoke-tested separately.
3. In a fresh Chrome profile at 390 × 844 CSS pixels, DPR 1, mobile/touch emulation, load a fresh page for each trial and select the folder without clicking Add & run. The original harness used CDP `DOM.setFileInputFiles`, polled for `[data-testid=import-review]` with a 50 ms retry, and verified the row count. Wall time was measured from attaching the folder until detecting review; collect main-document `PerformanceObserver` entries of type `longtask` in that window.
4. For the separate confirmation check, use a fresh reviewed selection. Send a real touch release over **Add & run** via CDP, then send Tab 25 ms later; measure `performance.now() - event.timeStamp` at the document keydown listener and count main-thread long tasks from the click through application. Wait until results show the expected workload counts. Do not interpret these Tab results as time spent in folder review.

### Synthetic input recipe

For each folder, put 12 matching ClusterPolicies in separate YAML files. Use one required-label pattern per policy for Pods in `demo-*` namespaces; vary the required label, using Audit for some rules and Enforce for others. Put eight namespace manifests (`demo-0` through `demo-7`) into one multi-document YAML file. Use 40 more files for the 53-file folder and 80 for the 93-file folder. Each file holds four workload documents separated by `---`, with a 3:2 Pod to Deployment mix, unique names and round-robin namespaces. Set resource requests/limits, a container port, readiness probe and several metadata labels; omit a required label from some workloads. For the Add & run sample, select every row and replace untouched defaults. Keep both builds' test folders identical. This recipe recreates the measured shape and approximate sizes (111 and 217 kB), not the exact YAML bytes or result scores.

## Measured results

Headless Chrome for Testing 159.0.8154.59 on shared Linux cloud compute (AMD EPYC 9V74 host class), localhost builds, no configured CPU throttling, external egress blocked for the paired runs. Three trials per size and build; numbers are illustrative, and host contention was not controlled.

| Synthetic folder | Workload + namespace docs; policy files | Review wall time, median (baseline → worker) | Review trials with at least one ≥50 ms task | Add & run Tab delay, median (separate #73 comparison) |
| --- | --- | ---: | ---: | ---: |
| 53 YAML files, 111,046 bytes | 160 + 8; 12 | 127 → 203 ms | 2/3 → 0/3 | 90 → 12 ms |
| 93 YAML files, 216,742 bytes | 320 + 8; 12 | 226 → 412 ms | 3/3 → 1/3 | 121 → 12 ms |

The initial review worker cut stalls in this sample, **but the review took longer to appear**. Do not treat these timings as universal or assume all stalls disappear: one 93-file candidate trial still had a 100 ms main-thread task. In the separate #73 Add & run test, both baseline groups had long tasks in 3/3 trials; both worker groups had 0/3. On the final live #78 build (`1410d6a`), a separate 390 × 844 smoke test saw all 53 review rows after 324 ms and an unchanged 50/100 score without clicking Save.

## Correctness and safeguards

- The latest eligible selection owns the pending review. Cancel or a failed read leaves the draft and last simulation result untouched; no evaluation starts until explicitly requested. Unit tests cover late and stalled reads, malformed worker replies and focus. Keyboard Cancel was also tested on the mobile Results pane.
- YAML review uses bounded read batches and a 30-second read timeout. The existing **1,000,000 combined input-character limit applies at evaluation**, not folder review; it is not a review byte cap or a worker memory quota. File data and review rows still use browser memory.
- The worker runs in the tab; selected YAML is not uploaded. The live synthetic smoke saw only 11 same-origin HTTP GETs without request bodies, including the worker JavaScript.
