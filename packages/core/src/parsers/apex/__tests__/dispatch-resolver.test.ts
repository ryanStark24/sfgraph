import { asOrgId, asQualifiedName, asSha256 } from "@ryanstark24/sfgraph-shared";
import { describe, expect, it } from "vitest";
import { REL_TYPES } from "../../../domain/index.js";
import { SqliteGraphStore } from "../../../storage/sqlite/graph-store.js";
import { makeTestCtx } from "../../__tests__/_harness.js";
import { MAX_FANOUT, resolveApexDispatch } from "../dispatch-resolver.js";

const orgId = asOrgId("org_test");
async function seed() {
  const store = new SqliteGraphStore({ dbPath: ":memory:" });
  await store.init();
  store.upsertOrg({
    id: orgId,
    alias: "test",
    instanceUrl: "https://example.test",
    apiVersion: "59.0",
    createdAt: Date.now(),
  });
  return store;
}
const ts = Date.now();
const node = (qn: string, label: string, attributes: Record<string, unknown> = {}) => ({
  orgId,
  qualifiedName: asQualifiedName(qn),
  label,
  attributes,
  sourceHash: asSha256(qn),
  firstSeenAt: ts,
  lastSeenAt: ts,
  lastModifiedAt: ts,
});
const edge = (rel: string, src: string, dst: string, attributes: Record<string, unknown> = {}) => ({
  orgId,
  srcQualifiedName: asQualifiedName(src),
  dstQualifiedName: asQualifiedName(dst),
  relType: rel as never,
  attributes,
  firstSeenAt: ts,
  lastSeenAt: ts,
});
const m = (cls: string, name: string, mods: string[] = ["public"], extra = {}) =>
  node(`ApexMethod:${cls}.${name}(0)`, "ApexMethod", { modifiers: mods, ...extra });
const out = (store: SqliteGraphStore, rel: string, src: string) =>
  store.listEdgesFrom(orgId, asQualifiedName(src), rel as never);

describe("resolveApexDispatch", () => {
  it("fans out through an interface chain and into a grandchild, skipping static and abstract", async () => {
    const store = await seed();
    store.mergeNodes([
      node("ApexInterface:I", "ApexInterface"),
      node("ApexClass:Base", "ApexClass"),
      node("ApexClass:Mid", "ApexClass"),
      node("ApexClass:Leaf", "ApexClass"),
      node("ApexClass:Other", "ApexClass"),
      m("I", "go", ["public"], { abstract: true }),
      m("Mid", "go", ["abstract"], { abstract: true }),
      m("Leaf", "go"),
      m("Other", "go"),
      m("Caller", "run"),
    ]);
    store.mergeEdges([
      edge(REL_TYPES.IMPLEMENTS, "ApexClass:Base", "ApexInterface:I"),
      edge(REL_TYPES.EXTENDS, "ApexClass:Mid", "ApexClass:Base"),
      edge(REL_TYPES.EXTENDS, "ApexClass:Leaf", "ApexClass:Mid"),
      edge(REL_TYPES.CALLS, "ApexMethod:Caller.run(0)", "ApexMethod:I.go(0)"),
    ]);
    const r = resolveApexDispatch(store, orgId, makeTestCtx());
    expect(r.inferredCalls).toBe(1);
    const calls = out(store, "CALLS", "ApexMethod:Caller.run(0)");
    const inferred = calls.filter((e) => e.attributes.inferred === true);
    expect(inferred.map((e) => String(e.dstQualifiedName))).toEqual(["ApexMethod:Leaf.go(0)"]);
    expect(inferred[0]?.attributes.dispatch).toBe("interface");
    // Other implements nothing: untouched.
    expect(calls.map((e) => String(e.dstQualifiedName))).not.toContain("ApexMethod:Other.go(0)");
  });

  it("does not fan a super call or a static or private target out", async () => {
    const store = await seed();
    store.mergeNodes([
      node("ApexClass:Base", "ApexClass"),
      node("ApexClass:Sub", "ApexClass"),
      m("Base", "go"),
      m("Base", "util", ["public", "static"]),
      m("Base", "hidden", ["private"]),
      m("Sub", "go"),
      m("Sub", "util", ["public", "static"]),
      m("Sub", "hidden", ["private"]),
      m("Caller", "run"),
    ]);
    store.mergeEdges([
      edge(REL_TYPES.EXTENDS, "ApexClass:Sub", "ApexClass:Base"),
      edge(REL_TYPES.CALLS, "ApexMethod:Caller.run(0)", "ApexMethod:Base.go(0)", {
        callResolution: "super",
      }),
      edge(REL_TYPES.CALLS, "ApexMethod:Caller.run(0)", "ApexMethod:Base.util(0)"),
      edge(REL_TYPES.CALLS, "ApexMethod:Caller.run(0)", "ApexMethod:Base.hidden(0)"),
    ]);
    const r = resolveApexDispatch(store, orgId, makeTestCtx());
    expect(r.inferredCalls).toBe(0);
    // OVERRIDES still links the instance method pair, never the static or private one.
    expect(out(store, "OVERRIDES", "ApexMethod:Sub.go(0)")).toHaveLength(1);
    expect(out(store, "OVERRIDES", "ApexMethod:Sub.util(0)")).toHaveLength(0);
    expect(out(store, "OVERRIDES", "ApexMethod:Sub.hidden(0)")).toHaveLength(0);
  });

  it("caps the fan-out and flags the capped edges", async () => {
    const store = await seed();
    const nodes = [node("ApexInterface:I", "ApexInterface"), m("Caller", "run")];
    const edges = [edge(REL_TYPES.CALLS, "ApexMethod:Caller.run(0)", "ApexMethod:I.go(0)")];
    for (let i = 0; i < MAX_FANOUT + 5; i++) {
      nodes.push(node(`ApexClass:Impl${i}`, "ApexClass"), m(`Impl${i}`, "go"));
      edges.push(edge(REL_TYPES.IMPLEMENTS, `ApexClass:Impl${i}`, "ApexInterface:I"));
    }
    store.mergeNodes(nodes);
    store.mergeEdges(edges);
    const r = resolveApexDispatch(store, orgId, makeTestCtx());
    expect(r.inferredCalls).toBe(MAX_FANOUT);
    expect(r.fanOutCapped).toBe(1);
    const inferred = out(store, "CALLS", "ApexMethod:Caller.run(0)").filter(
      (e) => e.attributes.inferred,
    );
    expect(inferred.every((e) => e.attributes.fanOutCapped === true)).toBe(true);
  });

  it("is idempotent and prunes edges the graph no longer derives", async () => {
    const store = await seed();
    store.mergeNodes([
      node("ApexInterface:I", "ApexInterface"),
      node("ApexClass:A", "ApexClass"),
      m("A", "go"),
      m("Caller", "run"),
    ]);
    store.mergeEdges([
      edge(REL_TYPES.IMPLEMENTS, "ApexClass:A", "ApexInterface:I"),
      edge(REL_TYPES.CALLS, "ApexMethod:Caller.run(0)", "ApexMethod:I.go(0)"),
    ]);
    resolveApexDispatch(store, orgId, makeTestCtx());
    const second = resolveApexDispatch(store, orgId, makeTestCtx());
    expect(second.pruned).toBe(0);
    expect(
      out(store, "CALLS", "ApexMethod:Caller.run(0)").filter((e) => e.attributes.inferred),
    ).toHaveLength(1);
    // The implementer goes away: the inferred edge goes with it.
    store.deleteEdge(
      orgId,
      asQualifiedName("ApexClass:A"),
      asQualifiedName("ApexInterface:I"),
      REL_TYPES.IMPLEMENTS,
    );
    const third = resolveApexDispatch(store, orgId, makeTestCtx());
    expect(third.pruned).toBeGreaterThan(0);
    expect(
      out(store, "CALLS", "ApexMethod:Caller.run(0)").filter((e) => e.attributes.inferred),
    ).toHaveLength(0);
  });

  it("survives a hierarchy cycle", async () => {
    const store = await seed();
    store.mergeNodes([
      node("ApexClass:A", "ApexClass"),
      node("ApexClass:B", "ApexClass"),
      m("A", "go"),
      m("B", "go"),
    ]);
    store.mergeEdges([
      edge(REL_TYPES.EXTENDS, "ApexClass:A", "ApexClass:B"),
      edge(REL_TYPES.EXTENDS, "ApexClass:B", "ApexClass:A"),
    ]);
    expect(() => resolveApexDispatch(store, orgId, makeTestCtx())).not.toThrow();
  });
});

describe("resolveApexDispatch parameter types", () => {
  const mk = (cls: string, sigs?: string[]) =>
    node(`ApexMethod:${cls}.run(1)`, "ApexMethod", {
      modifiers: ["public"],
      ...(sigs ? { paramSignatures: sigs } : {}),
    });
  async function run(base?: string[], child?: string[]) {
    const store = await seed();
    store.mergeNodes([
      node("ApexClass:Base", "ApexClass"),
      node("ApexClass:Child", "ApexClass"),
      mk("Base", base),
      mk("Child", child),
      node("ApexMethod:Caller.go(0)", "ApexMethod"),
    ]);
    store.mergeEdges([
      edge(REL_TYPES.EXTENDS, "ApexClass:Child", "ApexClass:Base"),
      edge(REL_TYPES.CALLS, "ApexMethod:Caller.go(0)", "ApexMethod:Base.run(1)"),
    ]);
    resolveApexDispatch(store, orgId, makeTestCtx());
    return {
      over: out(store, "OVERRIDES", "ApexMethod:Child.run(1)"),
      calls: out(store, "CALLS", "ApexMethod:Caller.go(0)").filter((e) => e.attributes.inferred),
    };
  }

  it("does not link same-arity overloads with different parameter types", async () => {
    const r = await run(["string"], ["id"]);
    expect(r.over).toHaveLength(0);
    expect(r.calls).toHaveLength(0);
  });

  it("links same parameter types", async () => {
    const r = await run(["list<string>"], ["list<string>"]);
    expect(r.over).toHaveLength(1);
    expect(r.over[0]?.attributes.signatureUnverified).toBeUndefined();
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]?.attributes.signatureUnverified).toBeUndefined();
  });

  it("falls back to name+arity and flags the edge when a side has no types", async () => {
    const r = await run(undefined, ["id"]);
    expect(r.over[0]?.attributes.signatureUnverified).toBe(true);
    expect(r.calls[0]?.attributes.signatureUnverified).toBe(true);
  });
});
