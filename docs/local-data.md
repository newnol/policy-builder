# Local data and privacy

Policy Builder is a static single-page app. It does not connect to a cluster, does not have a backend of its own, and does not send your data anywhere.

## What happens to your input

- **Everything runs in your browser.** The policy, resources and context you paste are parsed and evaluated locally by the in-app engine. No YAML is transmitted to any server.
- **Drafts live in memory only.** Unsaved and saved drafts are kept in the tab's memory and are lost when you close or reload the tab. The app currently uses no `localStorage`, `sessionStorage`, `IndexedDB` or cookies; browser persistence would be an explicit opt-in if ever added.
- **The URL carries only UI state.** The address bar contains at most `?lang=` (for example `?lang=en`). No YAML, resource names or results are ever put in the URL.
- **Downloads are user-triggered.** Exported workspace files (`.json`) are created by your browser only when you click the save/export action.
- **Error reporting contains no workspace data.** If an unexpected error occurs, the app logs the error message and stack locally (and to the hosting platform's server log in production). The captured payload is the error itself, not the YAML or results you were editing.

## Hosting and logs

The production site is served as static files (see [deployment](deployment.md)). The hosting platform's standard access logs may record the page URL, timestamp, IP and user agent of each request, as with any website. Those logs never contain your YAML because the app never sends it.

## Secrets

If you paste a Kubernetes `Secret`, its metadata (name, namespace, keys) can be used for matching, but its `data`/`stringData` values are never displayed in result previews, the cluster map, or exported simulation output. Keep real secret values out of pasted manifests anyway: the draft exists in browser memory and in your clipboard while you work.

## Clearing your workspace

Closing or reloading the tab discards its in-memory workspace. If you have edits that were not applied with **Save & run**, the browser may show its own generic leave warning. Browsers can skip the warning, especially on mobile. **Save & run** only updates the simulation; to keep your workspace across sessions, download it with **Workspace → Save workspace (.json)**. There is no server-side copy to delete because nothing is ever uploaded.
