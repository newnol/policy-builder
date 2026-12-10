# Studio appearance

Open **Appearance** (the palette icon on small screens). **System** uses Slate
in light mode and Midnight in dark mode, and changes when the OS does. Pick
a named theme to override it. The choice stays in this browser; it is not
part of a policy, workspace export or simulation.

| Preset | Use it for | Visual reference |
| --- | --- | --- |
| Slate Light | Daylight; slightly stronger syntax on the familiar light surfaces | Original Studio palette |
| Midnight Blue | Reading long policies on a navy surface; turquoise names, violet calls and orange conditions | [Tokyo Night](https://marketplace.visualstudio.com/items?itemName=enkia.tokyo-night) |
| Graphite Dark | Neutral charcoal without a blue cast; lime strings and warm yellow operators | [One Dark Pro](https://marketplace.visualstudio.com/items?itemName=zhuangtongfa.Material-theme) |
| GitHub Dark | Near-black neutral panels with vivid code: cyan variables, green functions, pink operators and yellow strings | [GitHub Dark Default](https://marketplace.visualstudio.com/items?itemName=GitHub.github-vscode-theme) + [Dracula syntax](https://draculatheme.com/spec) |
| Custom | Same GitHub Dark surfaces, with your own seven code and accent colors | Appearance → Customize colors… |
| High Contrast Dark | Near-black surfaces, clear borders, bright syntax and strong focus indicators | [GitHub Theme, including Dark High Contrast](https://marketplace.visualstudio.com/items?itemName=GitHub.github-vscode-theme) |

These are Studio-specific adaptations, not bundled VS Code extensions. No
remote theme download is needed. Keys, variables, calls, literals, strings
and operators use shared ink tokens. Syntax colors describe the code, not
the result of evaluating a policy. Results keep their own colors and labels
across themes: for example, Audit is amber and Deny is red.

**Customize colors…** shows a live YAML/CEL example. Apply saves the colors on this browser;
Cancel leaves the current theme and draft alone. Reset colors restores the GitHub Dark
defaults in the preview; Apply commits the reset. A color must reach 4.5:1 against the
lightest selectable code background. Policy-status colors and workspace data never change.

## Implementation

`src/styles.css` pairs the light and dark values of each semantic token with
CSS `light-dark()`. The selected root `color-scheme` drives those pairs; the
dark palettes provide independent surface, text and syntax anchors.
Use `--code-selection` for selected text and `--code-surface` for the editable
source. New UI surfaces should reuse the existing semantic tokens so that
portaled menus, the map, the Library and native controls switch together.
