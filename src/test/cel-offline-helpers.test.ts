import { describe, expect, it } from "vitest";
import { celEval } from "../lib/kyverno/cel";

describe("offline Kyverno CEL helpers", () => {
  it.each([
    'quantity("500m").isLessThan(quantity("1"))',
    'quantity("150Mi").isGreaterThan(quantity("100Mi"))',
    'quantity("1e3").compareTo(quantity("1k")) == 0',
    'quantity("0.0000000001").compareTo(quantity("1n")) == 0',
    'quantity("-0.0000000001").compareTo(quantity("-1n")) == 0',
    'quantity("50k").sub(20000).add(quantity("20k")).asInteger() == 50000',
    '!quantity("0.5").isInteger()',
    '!isQuantity("not a quantity")',
    'sets.contains([1, 2], [2]) && !sets.contains([1, 2], [3])',
    'sets.equivalent([1, 2], [2, 1, 1]) && !sets.intersects(["a"], ["b"])',
    'isURL("/relative") && !isURL("git@example.invalid:repository")',
    'isURL("https://example.invalid/a?x=%ZZ") && !isURL("https://example.invalid/a%ZZ")',
    'url("ssh://git@EXAMPLE.invalid:0022/a%2fb/../f oo").getEscapedPath() == "/a%2fb/../f%20oo"',
    'url("ssh://git@EXAMPLE.invalid:0022/a").getHostname() == "EXAMPLE.invalid" && url("ssh://git@EXAMPLE.invalid:0022/a").getPort() == "0022"',
    'url("HTTPS://example.invalid").getScheme() == "https"',
    'image("nginx").registry() == "index.docker.io" && image("nginx").tag() == "latest"',
    'image("docker.io/nginx").repository() == "library/nginx"',
    'image("localhost:5000/test:v2").registry() == "localhost:5000" && image("localhost:5000/test:v2").tag() == "v2"',
  ])("evaluates %s", (expr) => {
    expect(celEval(expr, {}, true)).toBe(true);
  });

  it.each([
    'quantity("bad")',
    'quantity("1e999999")',
    'quantity("0.5").asInteger()',
    'image("bad image")',
    'image("repo@sha256:a")',
    'sets.contains([[1]], [[1]])',
    'http.get("https://example.invalid")',
  ])("does not silently simulate unsupported %s", (expr) => {
    expect(() => celEval(expr, {}, true)).toThrow();
  });

  it("does not leak the Kyverno image function into Kubernetes native CEL", () => {
    expect(() => celEval('image("nginx")', {})).toThrow();
  });
});
