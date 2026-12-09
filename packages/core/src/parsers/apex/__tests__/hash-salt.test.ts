import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { makeTestCtx } from "../../__tests__/_harness.js";
import { ApexClassParser } from "../class.js";

const raw = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * Audit fix round 1 (I-2): node merge keeps stored attributes while
 * `sourceHash` is unchanged, so Apex node hashes must not be content-only, or
 * a re-ingest after the header/arity fixes would keep pre-fix attributes.
 */
describe("Apex node hash salt", () => {
  it("salts the class node hash (a pre-salt hash no longer matches)", async () => {
    const body = "public class Foo { public void bar(Integer a) { } }";
    const r = await new ApexClassParser().parse({ className: "Foo", body }, makeTestCtx());
    const cls = r.nodes.find((n) => n.label === "ApexClass");
    expect(cls).toBeDefined();
    expect(String(cls?.sourceHash)).not.toBe(raw(body));
  });
  it("changes a shared overload node's hash and paramSignatures when a sibling overload is removed", async () => {
    const parse = async (body: string) => {
      const r = await new ApexClassParser().parse({ className: "Foo", body }, makeTestCtx());
      return r.nodes.find((n) => n.qualifiedName === "ApexMethod:Foo.run(1)");
    };
    const both = await parse(
      "public class Foo { public void run(String a) { } public void run(Id a) { } }",
    );
    const one = await parse("public class Foo { public void run(String a) { } }");
    expect(both?.attributes.paramSignatures).toHaveLength(2);
    expect(one?.attributes.paramSignatures).toHaveLength(1);
    expect(one?.sourceHash).not.toBe(both?.sourceHash);
  });
  it("merges same-arity overloads whose names differ only by case", async () => {
    const r = await new ApexClassParser().parse(
      {
        className: "Foo",
        body: "public class Foo { public void run(String a) { } public void RUN(Id a) { } }",
      },
      makeTestCtx(),
    );
    const n = r.nodes.filter((x) => x.label === "ApexMethod");
    expect(n.length).toBeGreaterThan(0);
    for (const m of n) expect(m.attributes.paramSignatures).toHaveLength(2);
  });
  it("hashes aggregate signatures of bodiless same-arity overloads", async () => {
    const parse = async (body: string) => {
      const r = await new ApexClassParser().parse({ className: "IFoo", body }, makeTestCtx());
      return r.nodes.find((n) => n.qualifiedName === "ApexMethod:IFoo.run(1)");
    };
    const both = await parse("public interface IFoo { void run(String a); void run(Id a); }");
    const one = await parse("public interface IFoo { void run(String a); }");
    expect(both?.attributes.paramSignatures).toHaveLength(2);
    expect(one?.attributes.paramSignatures).toHaveLength(1);
    expect(one?.sourceHash).not.toBe(both?.sourceHash);
  });
});
