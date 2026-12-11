import { describe, expect, it } from "vitest";
import { celEval } from "../lib/kyverno/cel";

describe("offline Kyverno CEL helpers", () => {
  it.each([
    'quantity("1") == quantity("1000m")',
    'quantity("1Gi") == quantity("1024Mi")',
    'quantity("1Gi") != quantity("1023Mi") && !(quantity("1Gi") != quantity("1024Mi"))',
    'quantity("0") == quantity("0m") && quantity("-500m").asApproximateFloat() == -0.5',
    'quantity("1Gi").asApproximateFloat() > 0 && quantity("0").asApproximateFloat() == 0.0',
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
    'url("ssh://git@EXAMPLE.invalid:0022/a%2fb/../f oo").getEscapedPath() == "/a/b/../f%20oo"',
    'url("ssh://git@EXAMPLE.invalid:0022/a%2fb").getEscapedPath() == "/a%2fb"',
    'url("ssh://git@EXAMPLE.invalid:0022/a").getHostname() == "EXAMPLE.invalid" && url("ssh://git@EXAMPLE.invalid:0022/a").getPort() == "0022"',
    'url("HTTPS://example.invalid").getScheme() == "https"',
    'regex.extract("app-12", "app-[0-9]+").orValue("") == "app-12"',
    '!regex.extract("app-12", "dog").hasValue()',
    '!regex.extract("app-12\\n", "app-[0-9]+$").hasValue()',
    'cidr("10.0.1.17/24").containsIP(ip("10.0.1.1"))',
    'cidr("10.0.0.0/8").containsCIDR("10.0.1.0/24") && !cidr("10.0.0.0/8").containsCIDR("11.0.1.0/24")',
    'cidr("10.0.1.17/24").masked().ip().family() == 4 && cidr("::/128").prefixLength() == 128',
    'ip("127.0.0.1").isLoopback() && ip("::").isUnspecified() && !isIP("127.0.0.01")',
    '!isIP("::ffff:192.0.2.1") && !isIP("fe80::1%eth0")',
    'cidr("2001:db8::/32").containsIP("2001:db8:abcd::1") && !cidr("2001:db8::/32").containsIP("2001:db9::1")',
    'image("nginx").registry() == "index.docker.io" && image("nginx").tag() == "latest"',
    'image("docker.io/nginx").repository() == "library/nginx"',
    'image("localhost:5000/test:v2").registry() == "localhost:5000" && image("localhost:5000/test:v2").tag() == "v2"',
  ])("evaluates %s", (expr) => {
    expect(celEval(expr, {}, true)).toBe(true);
  });

  it("compares runtime Quantity values through dynamic variables without changing primitive equality", () => {
    const normalized = celEval('quantity("1Gi")', {}, true);
    expect(celEval('variables.memory == quantity("1024Mi") && 1 == 1 && "a" != "b"', {
      variables: { memory: normalized },
    }, true)).toBe(true);
  });

  it.each([
    'quantity("bad")',
    'quantity("1") == 1',
    'quantity("1") == "1"',
    'quantity("1e999999")',
    'quantity("0.5").asInteger()',
    'image("bad image")',
    'image("repo@sha256:a")',
    'sets.contains([[1]], [[1]])',
    'regex.extract("app-12", "(app-)+")',
    'regex.extract("app-12", "[a-z]+[0-9]+")',
    'isIP("2001:db8::192.0.2.1")',
    'http.get("https://example.invalid")',
  ])("does not silently simulate unsupported %s", (expr) => {
    expect(() => celEval(expr, {}, true)).toThrow();
  });

  it("does not leak the Kyverno image function into Kubernetes native CEL", () => {
    expect(() => celEval('image("nginx")', {})).toThrow();
  });
});
