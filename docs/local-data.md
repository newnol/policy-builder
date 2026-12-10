# Local data and privacy

Policy Builder is a static single-page app. It does not connect to a cluster, does not have a backend of its own, and does not send your data anywhere.

## What happens to your input

- **Everything runs in your browser.** The policy, resources and context you paste are parsed and evaluated locally by the in-app engine. No YAML is transmitted to any server.
- **Workspace recovery is off by default.** Unless you turn it on, YAML lives in tab memory. Appearance preferences can live in localStorage independently of your workspace.
- **The URL carries only UI state.** The address bar contains at most `?lang=` (for example `?lang=en`). No YAML, resource names or results are ever put in the URL.
- **Downloads are user-triggered.** Exported workspace files (`.json`) are created by your browser only when you click the save/export action.
- **Error reporting contains no workspace data.** If an unexpected error occurs, the app logs the error message and stack locally (and to the hosting platform's server log in production). The captured payload is the error itself, not the YAML or results you were editing.

## Hosting and logs

The production site is served as static files (see [deployment](deployment.md)). The hosting platform's standard access logs may record the page URL, timestamp, IP and user agent of each request, as with any website. Those logs never contain your YAML because the app never sends it.

## Secrets

If you paste a Kubernetes `Secret`, its metadata (name, namespace, keys) can be used for matching, but its `data`/`stringData` values are never displayed in result previews, the cluster map, or exported simulation output. Keep real secret values out of pasted manifests anyway: the draft exists in browser memory and may be in your clipboard. Opt-in recovery stores original YAML (including Secret values), not a redacted preview. The same is true of workspace JSON exports.

## Recovering after reload

1. Open **Workspace → Browser recovery → Enable local recovery**. Use only on a browser profile you trust: this stores the original files unencrypted by the app. No YAML is uploaded.
2. Wait for **Draft saved in this browser** before reloading. The previous completed snapshot is retained if a write fails. Recent edits during the short saving interval can still be lost.
3. After reload click **Restore draft**. Draft files and the last applied files are recorded separately: only the last applied inputs are re-evaluated. The current file, tab and disabled-policy filters are restored. A second tab cannot silently overwrite a newer revision.
4. **Turn off and delete copy** deletes the local recovery slot, not the open editor or exported files. It affects all tabs of this site in the same profile.

This is a single origin-local IndexedDB checkpoint, not a backup or full revision history. Private mode, browser eviction, storage restrictions, quota failures, or clearing site data may remove or block it. Each file list supports up to 1,024 files and the combined draft + applied text budget is four million characters. Keep an independent copy with **Workspace → Save workspace (.json)**. The existing native leave warning is unchanged; browsers may skip it on mobile.

SQLite WASM can persist data in a worker using [an OPFS VFS](https://sqlite.org/wasm/doc/tip/persistence.md). One atomic checkpoint needs no SQL querying or database engine download. IndexedDB gives the browser a native transaction for revision checking and writing together; its storage is subject to [browser quota and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria).
