import { expect, it } from "vitest";
import { runEngine } from "@/lib/kyverno/engine";
import policy from "./fixtures/resource-lists/check-linkerd-authorizationpolicy.yaml?raw";
import requireServer from "./fixtures/resource-lists/require-linkerd-server.yaml?raw";

const apiVersion = "policy.linkerd.io/v1beta1";
const namespace = "demo";
const resources = JSON.stringify({
  apiVersion: "policy.linkerd.io/v1alpha1", kind: "AuthorizationPolicy",
  metadata: { name: "allow-app", namespace },
  spec: { targetRef: { group: "policy.linkerd.io", kind: "Server", name: "app" } },
});
const server = { apiVersion, kind: "Server", metadata: { name: "app", namespace } };
const servers = { apiVersion, resource: "servers", namespace, complete: true, items: [server] };
const emptyRoutes = { apiVersion, resource: "httproutes", namespace, complete: true, items: [] };
const emptyServers = { ...servers, items: [] };
const run = (resourceLists: object[], manifest = policy, workload = resources) => {
  const result = runEngine({policy: manifest, resources: workload, context: JSON.stringify({resourceLists})});
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.evaluation.resources[0]!.results[0]!;
};

it("checks the pinned Linkerd AuthorizationPolicy against same-namespace Server or HTTPRoute names", () => {
  expect(run([servers, emptyRoutes]).status).toBe("pass");
  expect(run([emptyServers, {...emptyRoutes, items: [{...server, kind: "HTTPRoute"}]}]).status).toBe("pass");
  expect(run([emptyServers, emptyRoutes]).status).toBe("fail");
  expect(run([{...servers, items: [{...server, metadata:{...server.metadata,name:"other"}}]}, emptyRoutes]).status).toBe("fail");
});

it.each([
  [],
  [emptyRoutes],
  [{ ...servers, complete: false }, emptyRoutes],
  [servers, servers, emptyRoutes],
  [{...servers, items:[server,server]}, emptyRoutes],
  [{...servers, items:[{...server,metadata:{...server.metadata,namespace:"elsewhere"}}]}, emptyRoutes],
  [{...servers, items:[{...server,kind:"Secret"}]}, emptyRoutes],
  [{...servers, items:[{...server,apiVersion:"policy.linkerd.io/v1alpha1"}]}, emptyRoutes],
  [{...servers, continue:"more"}, emptyRoutes],
].map(rows => [rows]))("does not substitute [] for incomplete or ambiguous snapshots (%j)", (rows) => {
  expect(run(rows).status).toBe("error");
});

it("does not support cross-namespace, all-namespace, other GVR or selector overloads", () => {
  for (const edited of [
    policy.replaceAll("object.metadata.namespace).?items", "'elsewhere').?items"),
    policy.replaceAll("object.metadata.namespace).?items", "'').?items"),
    policy.replaceAll("'servers'", "'secrets'"),
    policy.replaceAll("object.metadata.namespace).?items", "object.metadata.namespace, {}).?items"),
  ]) expect(run([servers, emptyRoutes], edited).status).toBe("error");
});

it("does not infer lists from an existing workload or a missing snapshot", () => {
  expect(run([],policy,`${resources}\n---\n${JSON.stringify(server)}`).status).toBe("error");
});

it("rejects oversized resource snapshots rather than truncating the list", () => {
  const items = Array.from({length: 257}, (_, i) => ({...server, metadata:{namespace,name:`server-${i}`}}));
  expect(run([{...servers,items}, emptyRoutes]).status).toBe("error");
});

const labels = { app: "oracle", tier: "api" };
const service = (selector: object) => JSON.stringify({
  apiVersion: "v1", kind: "Service", metadata: { name: "demo", namespace },
  spec: { selector, ports: [{ port: 80 }] },
});
const deployment = (hasPorts: boolean) => JSON.stringify({
  apiVersion: "apps/v1", kind: "Deployment", metadata: { name: "demo", namespace },
  spec: { selector: { matchLabels: labels }, template: {
    metadata: { labels }, spec: { containers: [{ name: "app", image: "nginx:1.27",
      ...(hasPorts ? { ports: [{ containerPort: 80 }] } : {}) }] },
  } },
});
const matchingServer = {
  ...servers, items: [{...server, spec: { podSelector: { matchLabels: { app: "oracle" } } } }],
};

it("checks the exact pinned Linkerd Server selector against Service and Deployment labels", () => {
  expect(run([matchingServer], requireServer, service(labels)).status).toBe("pass");
  expect(run([matchingServer], requireServer, deployment(true)).status).toBe("pass");
  expect(run([matchingServer], requireServer, service({app: "other"})).status).toBe("fail");
  expect(run([emptyServers], requireServer, deployment(true)).status).toBe("fail");
  expect(run([emptyServers], requireServer, service(labels)).status).toBe("fail");
});

it("does not need the Server list for a Deployment with no ports, but marks missing required evidence", () => {
  expect(run([], requireServer, deployment(false)).status).toBe("pass");
  expect(run([], requireServer, deployment(true)).status).toBe("error");
  expect(run([{...matchingServer,complete:false}], requireServer, service(labels)).status).toBe("error");
});

it("does not apply Kyverno Server requirements to unrelated Pods", () => {
  const r = runEngine({
    policy: requireServer,
    resources: JSON.stringify({apiVersion:"v1",kind:"Pod",metadata:{name:"app",namespace},spec:{containers:[{name:"app",image:"nginx"}]}}),
    context: "",
  });
  if (!r.ok) throw new Error(JSON.stringify(r));
  expect(r.evaluation.resources[0]?.outcome).toBe("unmatched");
});
