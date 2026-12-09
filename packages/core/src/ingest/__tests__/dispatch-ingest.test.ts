import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConsoleLogger } from "@ryanstark24/sfgraph-shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FilesystemMetadataSource } from "../../extractors/filesystem/index.js";
import { SqliteGraphStore } from "../../storage/sqlite/graph-store.js";
import { liveIngest } from "../live-ingest.js";
import { offlineResolvedOrg } from "../offline-org.js";

/**
 * I-5 (SG-4, SG-5, SG-7 upstream half): dispatch, overrides and inner classes
 * end to end over fixtures/dispatch-project (a copy of the Telltale dispatch golden
 * sources). Expectations are written from reading the Apex there, not from output.
 */
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/dispatch-project");

let store: SqliteGraphStore;
let orgId: ReturnType<typeof offlineResolvedOrg>["orgId"];

type E = { src: string; dst: string; rel: string; a: Record<string, unknown> };
const edges = (rel: string, src?: string): E[] =>
  store
    .listEdgesByDstLike(orgId, "%", rel as never)
    .map((e) => ({
      src: String(e.srcQualifiedName),
      dst: String(e.dstQualifiedName),
      rel: e.relType,
      a: (e.attributes ?? {}) as Record<string, unknown>,
    }))
    .filter((e) => !src || e.src === src);
const calls = (src: string) => edges("CALLS", src);
const has = (rel: string, src: string, dst: string) => edges(rel, src).find((e) => e.dst === dst);
const node = (qn: string) => store.getNode(orgId, qn as never);

beforeAll(async () => {
  store = new SqliteGraphStore({ dbPath: ":memory:" });
  await store.init();
  const resolved = offlineResolvedOrg(root, "dispatch");
  orgId = resolved.orgId;
  await liveIngest({
    alias: "dispatch",
    graphStore: store,
    mode: "auto",
    preResolved: resolved,
    metadataSource: await FilesystemMetadataSource.fromProjectRoot(root),
    logger: new ConsoleLogger("error"),
    skipSnapshot: true,
  });
});
afterAll(() => store.close?.());

describe("SG-5 inner classes", () => {
  it("emits Outer.Inner as its own node and qualifies its methods", () => {
    expect(node("ApexClass:OrderService.Line")?.attributes.innerClass).toBe(true);
    expect(node("ApexClass:ShipmentPlanner.Line")).not.toBeNull();
    expect(node("ApexMethod:OrderService.Line.total(0)")).not.toBeNull();
    expect(node("ApexMethod:ShipmentPlanner.Line.total(0)")).not.toBeNull();
    // The outer class does not own the inner method.
    expect(node("ApexMethod:OrderService.total(0)")).toBeNull();
    expect(
      has(
        "CONTAINS_METHOD",
        "ApexClass:OrderService.Line",
        "ApexMethod:OrderService.Line.total(0)",
      ),
    ).toBeTruthy();
  });

  it("each caller reaches only its own inner class", () => {
    expect(calls("ApexMethod:OrderService.sum(0)").map((e) => e.dst)).toEqual([
      "ApexMethod:OrderService.Line.total(0)",
    ]);
    expect(calls("ApexMethod:ShipmentPlanner.plan(0)").map((e) => e.dst)).toEqual([
      "ApexMethod:ShipmentPlanner.Line.total(0)",
    ]);
  });
});

describe("SG-4 overrides and dispatch", () => {
  it("emits OVERRIDES from a subclass method to the base method", () => {
    const o = has(
      "OVERRIDES",
      "ApexMethod:AccountTriggerHandler.beforeInsert(0)",
      "ApexMethod:TriggerHandler.beforeInsert(0)",
    );
    expect(o?.a.overrideKeyword).toBe(true);
    expect(
      has("OVERRIDES", "ApexMethod:CsvExporter.format(0)", "ApexMethod:BaseExporter.format(0)"),
    ).toBeTruthy();
    // An interface method is overridden too.
    expect(
      has("OVERRIDES", "ApexMethod:NightlyJob.run(0)", "ApexMethod:IRunnable.run(0)"),
    ).toBeTruthy();
  });

  it("fans this.beforeInsert() out to the override, flagged inferred", () => {
    const direct = has(
      "CALLS",
      "ApexMethod:TriggerHandler.run(0)",
      "ApexMethod:TriggerHandler.beforeInsert(0)",
    );
    expect(direct?.a.inferred).toBeUndefined();
    const fan = has(
      "CALLS",
      "ApexMethod:TriggerHandler.run(0)",
      "ApexMethod:AccountTriggerHandler.beforeInsert(0)",
    );
    expect(fan?.a.inferred).toBe(true);
    expect(fan?.a.dispatch).toBe("virtual");
    expect(fan?.a.viaCall).toBe("ApexMethod:TriggerHandler.beforeInsert(0)");
  });

  it("resolves an inherited call to the base method, so the trigger reaches the override", () => {
    const inh = has("CALLS", "ApexTrigger:AccountTrigger", "ApexMethod:TriggerHandler.run(0)");
    expect(inh?.a.dispatch).toBe("inherited");
    expect(inh?.a.inferred).toBeUndefined();
  });

  it("fans an interface call out to every implementer", () => {
    const src = "ApexMethod:JobRunner.runAll(1)";
    expect(has("CALLS", src, "ApexMethod:IRunnable.run(0)")?.a.inferred).toBeUndefined();
    for (const impl of ["NightlyJob", "ReportJob"]) {
      const e = has("CALLS", src, `ApexMethod:${impl}.run(0)`);
      expect(e?.a.inferred).toBe(true);
      expect(e?.a.dispatch).toBe("interface");
    }
  });

  it("fans an abstract call out to the concrete subclass", () => {
    const e = has("CALLS", "ApexMethod:BaseExporter.export(0)", "ApexMethod:CsvExporter.format(0)");
    expect(e?.a.inferred).toBe(true);
    expect(e?.a.dispatch).toBe("abstract");
    expect(node("ApexMethod:BaseExporter.format(0)")?.attributes.abstract).toBe(true);
  });

  it("finds the callers of the override, directly and through the base", () => {
    const callers = (dst: string) =>
      edges("CALLS")
        .filter((e) => e.dst === dst)
        .map((e) => e.src);
    expect(callers("ApexMethod:AccountTriggerHandler.beforeInsert(0)")).toEqual([
      "ApexMethod:TriggerHandler.run(0)",
    ]);
    expect(callers("ApexMethod:TriggerHandler.run(0)")).toContain("ApexTrigger:AccountTrigger");
  });

  it("never fans out to a method of an unrelated class", () => {
    const targets = calls("ApexMethod:JobRunner.runAll(1)").map((e) => e.dst);
    expect(targets.sort()).toEqual([
      "ApexMethod:IRunnable.run(0)",
      "ApexMethod:NightlyJob.run(0)",
      "ApexMethod:ReportJob.run(0)",
    ]);
  });
});
