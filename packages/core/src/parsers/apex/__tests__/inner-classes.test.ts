import { describe, expect, it } from "vitest";
import { makeTestCtx } from "../../__tests__/_harness.js";
import { ApexClassParser } from "../class.js";

/** SG-5: inner-class methods are qnamed under the inner class. */
async function parse(className: string, body: string) {
  const r = await new ApexClassParser().parse({ className, body }, makeTestCtx());
  return r as unknown as {
    nodes: Array<{ label: string; qualifiedName: string; attributes: Record<string, unknown> }>;
    edges: Array<{ relType: string; srcQualifiedName: string; dstQualifiedName: string }>;
  };
}
const names = (r: Awaited<ReturnType<typeof parse>>, label: string) =>
  r.nodes
    .filter((n) => n.label === label)
    .map((n) => String(n.qualifiedName))
    .sort();

describe("inner class qualification", () => {
  it("two inner classes of one outer with the same method name are distinct nodes", async () => {
    const r = await parse(
      "Outer",
      `public class Outer {
        public class A { public Integer total() { return 1; } }
        public class B { public Integer total() { return 2; } }
        public Integer sum() { return new A().total() + new B().total(); }
      }`,
    );
    expect(names(r, "ApexMethod")).toEqual([
      "ApexMethod:Outer.A.total(0)",
      "ApexMethod:Outer.B.total(0)",
      "ApexMethod:Outer.sum(0)",
    ]);
    expect(names(r, "ApexClass")).toEqual([
      "ApexClass:Outer",
      "ApexClass:Outer.A",
      "ApexClass:Outer.B",
    ]);
    const out = r.edges
      .filter((e) => e.relType === "CALLS" && e.srcQualifiedName === "ApexMethod:Outer.sum(0)")
      .map((e) => String(e.dstQualifiedName))
      .sort();
    expect(out).toEqual(["ApexMethod:Outer.A.total(0)", "ApexMethod:Outer.B.total(0)"]);
  });

  it("qualifies nested inner classes and resolves bare calls to the nearest declaring type", async () => {
    const r = await parse(
      "Outer",
      `public class Outer {
        public void helper() {}
        public class Mid {
          public void helper() {}
          public class Deep {
            public void go() { helper(); }
          }
          public void run() { helper(); new Deep().go(); }
        }
        public void top() { helper(); }
      }`,
    );
    const calls = (src: string) =>
      r.edges
        .filter((e) => e.relType === "CALLS" && e.srcQualifiedName === src)
        .map((e) => String(e.dstQualifiedName))
        .sort();
    expect(names(r, "ApexMethod")).toContain("ApexMethod:Outer.Mid.Deep.go(0)");
    // Deep declares no helper: the nearest enclosing type that does is Mid.
    expect(calls("ApexMethod:Outer.Mid.Deep.go(0)")).toEqual(["ApexMethod:Outer.Mid.helper(0)"]);
    expect(calls("ApexMethod:Outer.Mid.run(0)")).toEqual([
      "ApexMethod:Outer.Mid.Deep.go(0)",
      "ApexMethod:Outer.Mid.helper(0)",
    ]);
    expect(calls("ApexMethod:Outer.top(0)")).toEqual(["ApexMethod:Outer.helper(0)"]);
  });

  it("emits hierarchy edges for an inner class, qualifying a sibling inner type", async () => {
    const r = await parse(
      "Outer",
      `public class Outer {
        public interface Shape { Integer area(); }
        public virtual class Base {}
        public class Square extends Base implements Shape, Comparable {
          public Integer area() { return 4; }
        }
      }`,
    );
    const rel = (t: string) =>
      r.edges
        .filter((e) => e.relType === t && e.srcQualifiedName === "ApexClass:Outer.Square")
        .map((e) => String(e.dstQualifiedName))
        .sort();
    expect(rel("EXTENDS")).toEqual(["ApexClass:Outer.Base"]);
    expect(rel("IMPLEMENTS")).toEqual(["ApexInterface:Comparable", "ApexInterface:Outer.Shape"]);
    expect(names(r, "ApexInterface")).toEqual(["ApexInterface:Outer.Shape"]);
  });

  it("a class with no inner types is unchanged", async () => {
    const r = await parse(
      "Plain",
      "public class Plain { public void a() { b(); } public void b() {} }",
    );
    expect(names(r, "ApexMethod")).toEqual(["ApexMethod:Plain.a(0)", "ApexMethod:Plain.b(0)"]);
    expect(names(r, "ApexClass")).toEqual(["ApexClass:Plain"]);
  });
});

describe("abstract and interface declarations", () => {
  it("emits a node for a bodiless interface or abstract method and nothing for a call", async () => {
    const r = await parse(
      "Base",
      `public abstract class Base {
        public abstract String format(Integer n);
        public String go() { return format(1); }
        public String other() { System.debug('x'); return ''; }
      }`,
    );
    const abs = r.nodes.find((n) => n.qualifiedName === "ApexMethod:Base.format(1)");
    expect(abs?.attributes.abstract).toBe(true);
    expect(names(r, "ApexMethod")).toEqual([
      "ApexMethod:Base.format(1)",
      "ApexMethod:Base.go(0)",
      "ApexMethod:Base.other(0)",
    ]);
    const i = await parse("Svc", "public interface Svc { void run(); Integer count(String s); }");
    expect(names(i, "ApexMethod")).toEqual(["ApexMethod:Svc.count(1)", "ApexMethod:Svc.run(0)"]);
  });
});

describe("inner classes across files", () => {
  const callsFrom = (r: Awaited<ReturnType<typeof parse>>, src: string) =>
    r.edges
      .filter((e) => e.relType === "CALLS" && e.srcQualifiedName === src)
      .map((e) => String(e.dstQualifiedName))
      .sort();

  it("a caller in another file reaches Outer.Inner.m via new and via a typed receiver", async () => {
    const owner = await parse(
      "OrderService",
      "public class OrderService { public class Line { public Integer total() { return 1; } } }",
    );
    expect(names(owner, "ApexMethod")).toContain("ApexMethod:OrderService.Line.total(0)");
    const caller = await parse(
      "Checkout",
      `public class Checkout {
        public Integer viaNew() { return new OrderService.Line().total(); }
        public Integer viaVar(OrderService.Line l) { return l.total(); }
      }`,
    );
    expect(callsFrom(caller, "ApexMethod:Checkout.viaNew(0)")).toEqual([
      "ApexMethod:OrderService.Line.total(0)",
    ]);
    expect(callsFrom(caller, "ApexMethod:Checkout.viaVar(1)")).toEqual([
      "ApexMethod:OrderService.Line.total(0)",
    ]);
  });

  it("does not link a same-named inner of another outer, or a platform namespace type", async () => {
    const caller = await parse(
      "Checkout",
      `public class Checkout {
        public Integer a(Other.Line l) { return l.total(); }
        public void b(Schema.DescribeSObjectResult d) { d.getName(); }
      }`,
    );
    expect(callsFrom(caller, "ApexMethod:Checkout.a(1)")).toEqual([
      "ApexMethod:Other.Line.total(0)",
    ]);
    expect(callsFrom(caller, "ApexMethod:Checkout.a(1)")).not.toContain(
      "ApexMethod:OrderService.Line.total(0)",
    );
    expect(callsFrom(caller, "ApexMethod:Checkout.b(1)")).toEqual([]);
  });
});
