import { describe, expect, it } from "vitest";
import { readSelection } from "../lib/import-selection";
const file = (name: string, body: string) => ({ name, webkitRelativePath: "dir/" + name, text: async () => body }) as File;
describe("local review staging", () => {
  it("preserves input order, path, content, and classification", async () => {
    const input = [file("b.yml","kind: Policy"),file("a.yaml","kind: Pod"),file("bad.yaml","[")];
    const { contents, items } = await readSelection(input);
    expect(contents).toEqual(input.map((f,i)=>[f.webkitRelativePath,["kind: Policy","kind: Pod","["][i]]));
    expect(items.map(x=>x.role)).toEqual(["policy","resources","resources"]);
    expect(items[2]?.error).toBeTruthy();
  });
  it("rejects the whole selection on a failed read, not a partial review", async () => {
    await expect(readSelection([file("ok.yml","kind: Pod"),{...file("bad.yml",""),text:async()=>{throw Error("read");}} as File])).rejects.toThrow("read");
  });
});

it("rejects malformed worker results and terminates an unresponsive worker", async () => {
  const { vi } = await import("vitest");
  vi.useFakeTimers();
  class FakeWorker {
    static readonly instances: FakeWorker[] = [];
    constructor(){ FakeWorker.instances.push(this); }
    onmessage?: (event:{data:unknown}) => void;
    postMessage(){}
    terminate=vi.fn();
  }
  vi.stubGlobal("Worker",FakeWorker);
  try {
    const files = Array.from({length:8},(_,i)=>file(i+".yml","kind: Pod"));
    const failed = expect(readSelection(files)).rejects.toThrow();
    FakeWorker.instances.at(-1)!.onmessage?.({data:{contents:[],items:[{}]}});
    await failed;
    expect(FakeWorker.instances.at(-1)!.terminate).toHaveBeenCalledTimes(1);
    const expired = expect(readSelection(files)).rejects.toThrow();
    await vi.runAllTimersAsync();
    await expired;
    expect(FakeWorker.instances.at(-1)!.terminate).toHaveBeenCalledTimes(1);
  } finally { vi.unstubAllGlobals(); vi.useRealTimers(); }
});

it("cancels even an unresolved local file read", async () => {
  const controller = new AbortController();
  const stuck = { ...file("stuck.yml",""), text: () => new Promise<string>(() => {}) } as File;
  const result = readSelection([stuck], controller.signal);
  controller.abort();
  await expect(result).rejects.toMatchObject({name:"AbortError"});
});
