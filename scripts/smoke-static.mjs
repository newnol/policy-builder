import { spawn } from "node:child_process";
import assert from "node:assert/strict";

// Exercise the built site, not the development server. The caller serves dist/client.
const origin = "http://127.0.0.1:4173";
const startPage = `${origin}/?lang=en`;
const devtools = "127.0.0.1:9223";
// The GitHub Ubuntu runner installs Google Chrome at this absolute path.
const chrome = spawn(
  process.env.CHROME_PATH || "/usr/bin/google-chrome",
  ["--headless", "--window-size=1440,950", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=9223", "--user-data-dir=/tmp/policy-builder-chrome", startPage],
  { env: { ...process.env, PATH: "/usr/bin:/bin" }, stdio: ["ignore", "ignore", "pipe"] },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const systemCode = (code) => typeof code === "string" && /^[A-Z][A-Z0-9_]{0,31}$/.test(code) ? code : "unknown";
let launchError;
let launchStderr = "";
chrome.on("error", (error) => { launchError = systemCode(error.code); });
chrome.stderr?.setEncoding("utf8").on("data", (chunk) => {
  launchStderr = (launchStderr + chunk).slice(-4096);
});

function launchProcessState() {
  if (launchError) return `process error ${launchError}`;
  if (chrome.exitCode !== null) return `exit code ${chrome.exitCode}`;
  if (chrome.signalCode !== null) return `signal ${chrome.signalCode}`;
  return "process had not exited";
}

function startupDetails(lastProbe) {
  // Never emit the stderr itself: Chrome may include local paths, URLs or other environment details.
  const signatures = [
    [/DevTools listening on ws:/i, "DevTools reported a listening socket"],
    [/cannot start http server for devtools|bind\(\) failed|address already in use/i, "listen/bind error"],
    [/error while loading shared libraries/i, "missing shared library"],
    [/profile.*in use|failed to create.*singleton/i, "profile lock"],
    [/sandbox.*(?:not supported|failed)|no usable sandbox/i, "sandbox error"],
  ].filter(([pattern]) => pattern.test(launchStderr)).map(([, label]) => label);
  let chromeState = "no stderr";
  if (signatures.length > 0) chromeState = signatures.join(", ");
  else if (launchStderr) chromeState = "stderr present; no recognized startup signature";
  return `${launchProcessState()}; ${lastProbe}; ${chromeState}`;
}

try {
  let page;
  let lastProbe = "DevTools not queried";
  for (let i = 0; i < 60; i++) {
    if (launchError || chrome.exitCode !== null || chrome.signalCode !== null) break;
    try {
      const response = await fetch(`http://${devtools}/json`);
      if (!response.ok) {
        lastProbe = `DevTools HTTP ${response.status}`;
      } else {
        const targets = await response.json();
        lastProbe = Array.isArray(targets)
          ? `DevTools reachable; expected inspectable app page not found among ${targets.length} target(s)`
          : "DevTools response was not a target list";
        if (Array.isArray(targets)) {
          page = targets.find((target) => target?.type === "page" && target.url === startPage &&
            typeof target.webSocketDebuggerUrl === "string" &&
            target.webSocketDebuggerUrl.startsWith(`ws://${devtools}/devtools/page/`));
          if (page) break;
        }
      }
    } catch (error) {
      lastProbe = error instanceof SyntaxError ? "DevTools response was not JSON"
        : `DevTools request failed (${systemCode(error?.cause?.code ?? error?.code)})`;
    }
    await sleep(250);
  }
  assert.ok(page, `Chromium startup failed: ${startupDetails(lastProbe)}`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve, { once: true }); ws.addEventListener("error", reject, { once: true }); });
  let id = 0;
  const pending = new Map();
  const external = [];
  const requests = [];
  const MARKER = "smoke-exfil-marker-3f9a1c";
  let expectBeforeUnload = false;
  let beforeUnloadCount = 0;
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.method === "Network.requestWillBeSent") {
      const url = message.params.request.url;
      if (!/^https?:/.test(url)) return;
      requests.push({ url, postData: message.params.request.postData ?? "" });
      if (!url.startsWith(`${origin}/`)) external.push(url);
    }
    if (message.method === "Page.javascriptDialogOpening" && message.params.type === "beforeunload") {
      beforeUnloadCount += 1;
      void call("Page.handleJavaScriptDialog", { accept: expectBeforeUnload });
    }
    if (!message.id) return;
    const task = pending.get(message.id); pending.delete(message.id);
    if (message.error) task.reject(new Error(message.error.message)); else task.resolve(message.result);
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => { const next = ++id; pending.set(next, { resolve, reject }); ws.send(JSON.stringify({ id: next, method, params })); });
  const evaluate = async (expression) => {
    const result = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  const reloadAndWait = async () => {
    await evaluate("window.__smokePreReload = true");
    await call("Page.reload", { ignoreCache: true });
    let reloaded = false;
    for (let i = 0; i < 60; i++) {
      try {
        reloaded = await evaluate('!window.__smokePreReload && !!document.querySelector("[data-testid=score-value]") && !!document.querySelector(".cm-content") && !!document.querySelector("main")');
      } catch { /* reloading */ }
      if (reloaded) break;
      await sleep(500);
    }
    assert.ok(reloaded, "Simulator and editor did not render after reload");
  };
  await call("Runtime.enable");
  await call("Network.enable");
  await call("Page.enable");
  await call("Page.reload", { ignoreCache: true });
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try { ready = await evaluate('!!document.querySelector("[data-testid=score-value]") && !!document.querySelector(".cm-content")'); } catch { /* reload has not completed */ }
    if (ready) break;
    await sleep(500);
  }
  assert.ok(ready, "Simulator and editor did not render");
  // A default editor extension can mask the theme background even when the themed ink updates.
  const editorSurface = () => evaluate(`getComputedStyle(document.querySelector(".cm-editor")).backgroundColor`);
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  const originalEditorSurface = await editorSurface();
  await evaluate(`localStorage.setItem("policy-builder.appearance", "midnight")`);
  await reloadAndWait();
  assert.equal(await evaluate(`document.documentElement.dataset.theme`), "midnight", "Saved theme did not restore on reload");
  assert.notEqual(await editorSurface(), originalEditorSurface, "Dark theme changed the ink but left the editor light");
  assert.ok(await evaluate(`(() => {
    const editor = document.querySelector(".cm-editor");
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--code-surface)";
    editor.append(probe);
    const expected = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return getComputedStyle(editor).backgroundColor === expected;
  })()`), "Editor did not use the dark code surface token");
  // The default policy wraps two CEL expressions in YAML quotes. Assert the
  // color of the visible text node, not its outer mark (YAML could mask it).
  await evaluate(`(() => {
    const scroller = document.querySelector(".cm-scroller");
    scroller.scrollTop = scroller.scrollHeight;
  })()`);
  await sleep(200);
  assert.ok(await evaluate(`(() => {
    const lines = [...document.querySelectorAll(".cm-line")];
    const variable = lines.find((line) => line.textContent.includes("expression:") && line.textContent.includes("object.spec.containers"));
    const validation = lines.find((line) => line.textContent.includes("expression:") && line.textContent.includes("variables.allContainers"));
    const message = lines.find((line) => line.textContent.includes("Only capabilities from the PSS safe set"));
    const probe = document.createElement("span");
    document.body.append(probe);
    function inkMatches(line, name) {
      const token = line?.querySelector(".cm-cel-" + name);
      const leaf = token && document.createTreeWalker(token, NodeFilter.SHOW_TEXT).nextNode();
      probe.style.color = "var(--syntax-" + name + ")";
      return !!leaf && getComputedStyle(leaf.parentElement).color === getComputedStyle(probe).color;
    }
    const ok = [variable, validation].every((line) => ["variable", "call", "operator"].every((kind) => inkMatches(line, kind)))
      && inkMatches(validation, "string") && !!message && !message.querySelector('[class*="cm-cel-"]');
    probe.remove();
    return ok;
  })()`), "Quoted CEL was painted as one YAML string or plain message text was retokenized");
  await evaluate(`document.querySelector(".cm-scroller").scrollTop = 0`);
  await evaluate(`localStorage.removeItem("policy-builder.appearance")`);
  await reloadAndWait();
  assert.equal(await editorSurface(), originalEditorSurface, "System theme did not restore the original editor surface");
  let fitted = false;
  for (let i = 0; i < 20; i++) {
    fitted = await evaluate('!!document.querySelector("[data-map-fitted]")');
    if (fitted) break;
    await sleep(250);
  }
  assert.ok(fitted, "Initial cluster map did not auto-fit to overview");
  assert.ok(await evaluate(`!!document.querySelector('[aria-label="Search resources"]')`), "English view did not render");
  assert.ok(await evaluate(`document.querySelector('#studio-editor').getClientRects().length > 0 && document.querySelector('#studio-results').getClientRects().length > 0`), "Desktop should retain two visible panes");
  await evaluate('document.querySelector(".cm-content").focus()');
  await call("Input.insertText", { text: `# ${MARKER}\n# static-smoke-test\n` });
  await sleep(200);
  assert.ok(await evaluate('document.querySelector(".cm-content").innerText.includes("static-smoke-test")'), "Editor did not accept input");
  await evaluate('document.querySelector("[aria-label=\\"Collapse editor\\"]").click()');
  assert.ok(await evaluate('!!document.querySelector("[aria-label=\\"Open editor\\"]")'), "Editor did not collapse");
  await evaluate('document.querySelector("[aria-label=\\"Open editor\\"]").click()');
  assert.ok(await evaluate('document.querySelector(".cm-content").innerText.includes("static-smoke-test")'), "Draft was lost when editor reopened");
  // Run the simulation with the marker in the draft, then exercise the cluster map.
  await evaluate(`Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Save & run').click()`);
  await sleep(500);
  assert.ok(await evaluate(`document.querySelector('[data-testid="save-state"]').textContent.trim() === 'Applied'`), "Save & run did not apply the draft");
  assert.ok(await evaluate('!!document.querySelector("[data-testid=score-value]")'), "Simulation did not render after Save & run");
  // Clicking a map tile must open its details table without moving the view.
  const viewBefore = await evaluate(`document.querySelector('[data-map-fitted] svg').getAttribute('viewBox')`);
  await evaluate(`document.querySelector('[data-id]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  await sleep(300);
  assert.ok(await evaluate(`!!document.querySelector('[data-map-fitted] [role=dialog]')`), "Clicking a map tile did not open its details");
  assert.equal(await evaluate(`document.querySelector('[data-map-fitted] svg').getAttribute('viewBox')`), viewBefore, "Clicking a map tile moved the view");
  await evaluate(`document.querySelector('[data-map-fitted] [role=dialog] button').click()`);
  await sleep(200);
  // Search and filters must update both the list and the visible match count.
  await evaluate(`(() => { const input = document.querySelector('[aria-label="Search resources"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; setter.call(input, "net-debug"); input.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await sleep(300);
  assert.ok(await evaluate(`document.querySelector('[data-testid="resource-list"]').innerText.includes("net-debug")`), "Search did not find the matching resource");
  assert.ok(!(await evaluate(`document.querySelector('[data-testid="resource-list"]').innerText.includes("legacy-agent")`)), "Search did not filter other resources");
  await evaluate(`document.querySelector('[data-testid="resource-list"] button').click()`);
  await sleep(300);
  assert.ok(await evaluate(`Array.from(document.querySelectorAll('button')).some((b) => b.getAttribute('aria-pressed') === 'true' && b.textContent.trim() === 'Resources')`), "Selecting resource did not open Resources tab");
  assert.ok(await evaluate(`document.querySelector('.cm-content').innerText.includes('net-debug')`), "Selected resource was not available in the editor");
  await evaluate(`Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Clear').click()`);
  await sleep(300);
  assert.ok(await evaluate(`document.querySelector('[data-testid="resource-list"]').innerText.includes("legacy-agent")`), "Clear did not restore resources");
  assert.ok(await evaluate(`document.querySelector('#studio-map-filters').hidden`), "Advanced map filters should start collapsed");
  await evaluate(`document.querySelector('[aria-controls="studio-map-filters"]').click()`);
  assert.ok(await evaluate(`!document.querySelector('#studio-map-filters').hidden`), "Advanced map filters did not open");
  await evaluate(`(() => { const select = document.querySelector('[aria-label="Filter outcome"]'); select.value = 'flagged'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(300);
  assert.ok(await evaluate(`document.querySelector('[data-testid="resource-list"]').innerText.includes('net-debug')`), "Flagged filter lost a blocked resource");
  assert.ok(!(await evaluate(`document.querySelector('[data-testid="resource-list"]').innerText.includes('legacy-agent') === false`)), "Flagged filter did not include the second blocked resource");
  await evaluate(`Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Tiếng Việt').click()`);
  await sleep(300);
  assert.ok(await evaluate(`!!document.querySelector('[aria-label="Tìm tài nguyên"]')`), "Language switch did not update search label");
  await evaluate(`Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'English').click()`);
  await sleep(300);
  // Invalid YAML must surface an actionable error with a line, not a silent pass.
  await evaluate('document.querySelector(".cm-content").focus()');
  await call("Input.insertText", { text: "\nkind: [" });
  await sleep(200);
  await evaluate(`Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Save & run').click()`);
  await sleep(500);
  assert.ok(await evaluate(`!!document.querySelector('[role=alert]')`), "Invalid YAML did not show an error alert");
  assert.ok(await evaluate(`document.querySelector('[role=alert]').innerText.includes('line')`), "Error alert did not identify a line");
  // A real click gives the page sticky activation so Chrome can warn.
  const draftPoint = await evaluate(`(() => {
    const bounds = document.querySelector(".cm-content").getBoundingClientRect();
    return { x: bounds.left + 8, y: bounds.top + 8 };
  })()`);
  await call("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...draftPoint });
  await call("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...draftPoint });
  expectBeforeUnload = true;
  await reloadAndWait();
  expectBeforeUnload = false;
  assert.equal(beforeUnloadCount, 1, "Reload with an unapplied draft must trigger the browser leave warning");
  // Empty result state must be explicit.
  await evaluate(`(() => { const input = document.querySelector('[aria-label="Search resources"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; setter.call(input, "zzz-no-match"); input.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await sleep(300);
  assert.ok(await evaluate(`document.body.innerText.includes('No resources match')`), "Empty filter state was not shown");
  await evaluate(`(() => { const input = document.querySelector('[aria-label="Search resources"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; setter.call(input, ""); input.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  // List rows must be keyboard-operable buttons.
  assert.ok(await evaluate(`document.querySelectorAll('[data-testid="resource-list"] button').length > 0`), "Resource rows are not keyboard-focusable buttons");
  // Narrow viewport: layout must stack and stay usable.
  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await reloadAndWait();
  assert.equal(beforeUnloadCount, 1, "Unchanged workspace must not prompt");
  assert.ok(await evaluate(`getComputedStyle(document.querySelector('main')).gridTemplateColumns.split(' ').filter(Boolean).length === 1`), "Layout did not stack to one column on a narrow viewport");
  const activeView = (view) =>
    evaluate(`document.querySelector('[aria-controls="studio-${view}"]').getAttribute('aria-pressed') === 'true'`);
  const tapView = async (view) => {
    const point = await evaluate(`(() => {
      const box = document.querySelector('[aria-controls="studio-${view}"]').getBoundingClientRect();
      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
    })()`);
    await call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(200);
  };
  assert.ok(await activeView("editor"), "Mobile first-run should open the labelled sample editor");
  assert.ok(await evaluate(`document.body.innerText.includes("Sample workspace.")`), "Starting YAML was not identified as the built-in sample");
  await tapView("results");
  assert.ok(await activeView("results"), "Tap did not open sample results on mobile");
  assert.ok(await evaluate(`document.querySelector('[data-testid="score"]').getBoundingClientRect().top < 260`), "Results were buried below the mobile editor");
  assert.ok(await evaluate(`document.querySelector('[aria-label="Search resources"]').getClientRects().length > 0`), "Search was not usable on a narrow viewport");
  await tapView("editor");
  await evaluate('document.querySelector(".cm-content").focus()');
  await call("Input.insertText", { text: `# ${MARKER} mobile draft
` });
  await tapView("results");
  assert.ok(await evaluate(`document.querySelector('[data-testid="stale-note"]').getClientRects().length > 0`), "Mobile results failed to tell the user that their unsaved draft was not applied");
  await tapView("editor");
  assert.ok(await evaluate(`document.querySelector('.cm-content').innerText.includes('mobile draft')`), "Changing the mobile view lost the unsaved YAML");
  await evaluate('document.querySelector(".cm-content").focus()');
  await call("Input.dispatchKeyEvent", { type: "keyDown", key: "s", code: "KeyS", windowsVirtualKeyCode: 83, modifiers: 2 });
  await call("Input.dispatchKeyEvent", { type: "keyUp", key: "s", code: "KeyS", windowsVirtualKeyCode: 83, modifiers: 2 });
  assert.ok(await activeView("editor"), "Keyboard Save should not move the editor view");
  assert.ok(await evaluate(`document.activeElement?.classList.contains('cm-content') && document.querySelector('[data-testid="save-state"]').textContent.trim() === 'Applied'`), "Keyboard Save did not keep editor focus and apply the draft");
  // Check template staging and applying from the real route with keyboard
  // input. At 390 px, the menu and reminder must fit the viewport.
  const priorRows = await evaluate(`document.querySelector('[data-testid="resource-list"]').innerText`);
  const key = async (name, code) => {
    await call("Input.dispatchKeyEvent", { type: "keyDown", key: name, code: name, windowsVirtualKeyCode: code });
    await call("Input.dispatchKeyEvent", { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: code });
    // Radix focuses the next menu item asynchronously.
    await sleep(80);
  };
  await evaluate(`document.querySelector('[data-testid="examples-menu"]').focus()`);
  await key("ArrowDown", 40);
  await sleep(250);
  const menuBounds = await evaluate(`(() => {
    const menu = document.querySelector('[role=menu]');
    const box = menu?.getBoundingClientRect();
    return box && [box.left, box.right, window.innerWidth];
  })()`);
  assert.ok(menuBounds && menuBounds[0] >= 0 && menuBounds[1] <= menuBounds[2], "Template menu escaped the narrow viewport");
  await key("Home", 36);
  const menuItemCount = await evaluate(`document.querySelectorAll('[role=menu] [role=menuitem]').length`);
  const focusedItem = () => evaluate(`document.activeElement?.getAttribute('data-testid')`);
  for (let step = 0; step < menuItemCount && await focusedItem() !== "pack-pss-baseline"; step++) {
    await key("ArrowDown", 40);
  }
  assert.equal(await focusedItem(), "pack-pss-baseline", "Keyboard could not reach the Baseline pack");
  await key("Enter", 13);
  await sleep(250);
  assert.ok(await evaluate(`document.querySelector('[data-testid="template-notice"]').innerText.includes("Added 13 files to drafts")`), "Keyboard did not stage the Baseline pack");
  assert.ok(await evaluate(`!!document.querySelector('[data-testid="stale-note"]')`), "Pack insert did not mark the earlier result stale");
  assert.equal(await evaluate(`document.querySelector('[data-testid="resource-list"]').innerText`), priorRows, "Pack insert silently ran a new evaluation");
  assert.ok(await evaluate(`document.documentElement.scrollWidth <= window.innerWidth`), "Draft feedback caused horizontal overflow");
  await evaluate(`Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Save & run').click()`);
  assert.ok(await activeView("results"), "Mobile Save & run did not open the results view");
  assert.ok(await evaluate(`document.activeElement?.getAttribute('aria-controls') === 'studio-results'`), "Mobile Save & run left focus inside the hidden editor");
  assert.ok(await evaluate(`document.querySelector('[data-testid="resource-list"]').innerText.includes("disallow-host-probes-violating")`), "Save & run did not evaluate the pack demo");
  assert.ok(await evaluate(`Array.from(document.querySelectorAll('[role="status"]')).some((el) => el.textContent.includes('Results updated.'))`), "Explicit Save & run did not announce the result");
  assert.ok(await evaluate(`!document.querySelector('[data-testid="stale-note"]')`), "Explicit save did not clear stale status");
  await call("Emulation.clearDeviceMetricsOverride");
  await sleep(500);
  assert.deepEqual(external, [], `Unexpected external requests: ${external.join(", ")}`);
  const leaks = requests.filter((r) => r.url.includes(MARKER) || r.postData.includes(MARKER));
  assert.deepEqual(leaks, [], `Workspace marker was transmitted in requests: ${leaks.map((r) => r.url).join(", ")}`);
  console.log("Static app rendered, accepted YAML input, ran the simulation, preserved the draft, reported invalid YAML with a line, showed empty and narrow-viewport states, and no request to any origin carried workspace data during this smoke test.");
  ws.close();
} finally {
  if (chrome.pid !== undefined && chrome.exitCode === null && chrome.signalCode === null) chrome.kill("SIGTERM");
}
