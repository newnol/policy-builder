import { createRoot } from "react-dom/client";
import ClusterMap from "../../../src/components/scene/ClusterMap";
import type { ResourceResult } from "../../../src/lib/kyverno/types";
const n = Number(new URLSearchParams(location.search).get("n") ?? 100);
const testLinks = new URLSearchParams(location.search).has("links");
const outcomes = {blocked:"Blocked", passed:"Passed", unknown:"Unknown", audited:"Audited", warned:"Warned", unmatched:"Unmatched"};
const rows: ResourceResult[] = Array.from({length:n}, (_, i) => {
  const outcome = i === n - 1 ? "blocked" : "passed";
  return { id:"Pod/sample/"+i, kind:"Pod", name:"sample-"+i, namespace:"ns-"+(i%10), outcome, knownOutcome:outcome, unevaluated:0, mutated:false, generated:[], results:testLinks ? [{policy:"require-team", rule:"check-label", type:"validate", action:"Enforce", status: outcome === "blocked" ? "fail" : "pass", message:{en:"Check label",vi:"Kiểm tra nhãn"}, changes:[]}] : [], images:[], viaTemplate:false, nodeMissing:false };
});
const start = performance.now();
const root = createRoot(document.querySelector("#root")!);
root.render(<ClusterMap resources={rows} selectedId={rows[n-1]!.id} revision={1} onSelect={()=>{}} groupBy="namespace" focusRequest={0} fitRequest={0} onGroupSelect={name=>{document.body.dataset.opened=name}} labels={{outcome:outcomes, clusterScoped:"Cluster"}} lang="en" policy={testLinks ? "require-team" : null}/>);
function inspect() {
  if (!document.querySelector("[data-map-fitted]")) return requestAnimationFrame(inspect);
  requestAnimationFrame(()=> {
    const svg=document.querySelector("svg[viewBox]")!;
    const keyTarget=svg.querySelector<SVGElement>('[role="button"][tabindex="0"]')!;
    keyTarget.focus();
    keyTarget.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
    document.querySelector("#result")!.textContent=JSON.stringify({n,elapsedMs:Math.round(performance.now()-start), nodes:svg.querySelectorAll("*").length, tiles:svg.querySelectorAll("[data-id]").length, selected:!!svg.querySelector('[aria-pressed="true"]'), group:document.body.dataset.opened || null, reduced:matchMedia("(prefers-reduced-motion: reduce)").matches, sweep:svg.querySelector("rect[visibility]")?.getAttribute("visibility")});
  });
}
inspect();
