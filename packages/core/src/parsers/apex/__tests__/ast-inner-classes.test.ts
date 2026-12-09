import { afterEach, describe, expect, it } from "vitest";
import { makeTestCtx } from "../../__tests__/_harness.js";
import { ApexClassParser } from "../class.js";

/** AST mode qualifies inner-class methods like the regex path does. */
describe("AST parser mode: inner classes", () => {
  const prev = process.env.SFGRAPH_APEX_PARSER;
  afterEach(() => {
    if (prev === undefined) Reflect.deleteProperty(process.env, "SFGRAPH_APEX_PARSER");
    else process.env.SFGRAPH_APEX_PARSER = prev;
  });

  it("inner method edges start from an existing, qualified node; same names stay distinct", async () => {
    process.env.SFGRAPH_APEX_PARSER = "ast";
    const r = (await new ApexClassParser().parse(
      {
        className: "Outer",
        body: `public class Outer {
          public class A { public void go() { Helper.run(1); } }
          public class B { public void go() { Other.run(1, 2); } }
          public void top() { Helper.run(1); }
        }`,
      },
      makeTestCtx(),
    )) as unknown as {
      nodes: Array<{ label: string; qualifiedName: string }>;
      edges: Array<{ relType: string; srcQualifiedName: string; dstQualifiedName: string }>;
    };
    const methods = new Set(
      r.nodes.filter((n) => n.label === "ApexMethod").map((n) => String(n.qualifiedName)),
    );
    expect(methods.has("ApexMethod:Outer.A.go(0)")).toBe(true);
    expect(methods.has("ApexMethod:Outer.B.go(0)")).toBe(true);
    const calls = r.edges.filter((e) => e.relType === "CALLS");
    for (const e of calls) expect(methods.has(String(e.srcQualifiedName))).toBe(true);
    const bySrc = (s: string) =>
      calls.filter((e) => e.srcQualifiedName === s).map((e) => String(e.dstQualifiedName));
    expect(bySrc("ApexMethod:Outer.A.go(0)")).toContain("ApexMethod:Helper.run(1)");
    expect(bySrc("ApexMethod:Outer.B.go(0)")).toContain("ApexMethod:Other.run(2)");
    expect(bySrc("ApexMethod:Outer.top(0)")).toContain("ApexMethod:Helper.run(1)");
    expect(calls.some((e) => e.srcQualifiedName === "ApexMethod:Outer.go(0)")).toBe(false);
  });

  for (const mode of ["ast", "both"]) {
    it(`resolves a sibling inner parent to the qualified inner class (${mode})`, async () => {
      process.env.SFGRAPH_APEX_PARSER = mode;
      const r = (await new ApexClassParser().parse(
        {
          className: "Outer",
          body: "public class Outer { public virtual class Base {} public class Child extends Base {} }",
        },
        makeTestCtx(),
      )) as unknown as {
        edges: Array<{ relType: string; srcQualifiedName: string; dstQualifiedName: string }>;
      };
      const ext = r.edges
        .filter((e) => e.relType === "EXTENDS" && e.srcQualifiedName === "ApexClass:Outer.Child")
        .map((e) => e.dstQualifiedName);
      // The regex pass emits the same edge too; the store merges duplicates. Never the global Base.
      expect([...new Set(ext)]).toEqual(["ApexClass:Outer.Base"]);
    });
  }
});
