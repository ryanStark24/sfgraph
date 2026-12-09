import { asOrgId } from "@ryanstark24/sfgraph-shared";
import type { OrgId } from "@ryanstark24/sfgraph-shared";
import type { EdgeFact, NodeFact } from "../../domain/index.js";
import { REL_TYPES } from "../../domain/index.js";
import type { GraphStore } from "../../storage/interfaces.js";
import { makeEdge } from "../common.js";
import type { ParseContext } from "../contract.js";
import { pruneStaleResolverEdges } from "../resolver-prune.js";

/**
 * Post-merge resolution of Apex inheritance and dispatch (SG-4). The parsers
 * emit `CALLS` to the receiver's declared type (`IRunnable.run`, `this.beforeInsert()`
 * inside a base class, `new Sub().run()` where `run` is inherited) and
 * `EXTENDS` / `IMPLEMENTS` edges; nothing joins them, so "who calls this
 * override" found nobody. From those edges and the `ApexMethod` nodes, matched
 * by method name and arity, then by parameter types when both declarations carry
 * them (`paramSignatures`: `Base.run(String)` and `Child.run(Id)` are different
 * overloads and are not linked). A side with no recorded parameter types falls
 * back to name + arity and the edge is flagged `signatureUnverified: true`:
 *
 *  1. `OVERRIDES` subclass method -> the nearest base-class / interface method it
 *     overrides (`matchedBy: "name-arity"`, `overrideKeyword` says whether the
 *     source carried `override`).
 *  2. Inherited calls: a `CALLS` edge to `Sub.m(n)` where `Sub` declares no `m(n)`
 *     but an ancestor does gets a second edge to the ancestor's method
 *     (`dispatch: "inherited"`). Apex resolves this statically, so it is not flagged
 *     `inferred`.
 *  3. Virtual / interface / abstract dispatch: a `CALLS` edge to `T.m(n)` also
 *     gets an edge to every concrete `m(n)` declared by a descendant of `T`
 *     (`inferred: true`, `dispatch: "interface" | "abstract" | "virtual"`,
 *     `viaCall: <the original dst>`): the runtime type may be any of them, the
 *     source does not say which. A `super.m()` call, a static or private target and
 *     an abstract / interface declaration are never fanned out to. At most
 *     `MAX_FANOUT` descendants per call; a call that hit the cap is flagged
 *     `fanOutCapped` on its inferred edges.
 *
 * Output edges carry `resolvedBy: "apex-dispatch-resolver"`, so each run
 * re-derives them from the whole graph and prunes what it no longer derives.
 * An edge key some other producer already emitted is left to it.
 */
export const APEX_DISPATCH_RESOLVER = "apex-dispatch-resolver";
export const MAX_FANOUT = 100;

export interface ApexDispatchResult {
  overridesEmitted: number;
  inheritedCalls: number;
  inferredCalls: number;
  fanOutCapped: number;
  pruned: number;
}

const METHOD_QN = /^(?:ApexMethod|TestMethod):(.+)\.([A-Za-z_]\w*)\((\d+)\)$/;
const lc = (s: string) => s.toLowerCase();
const nameOf = (qn: string) => qn.slice(qn.indexOf(":") + 1);
const isStatic = (n: NodeFact | undefined) =>
  Array.isArray(n?.attributes.modifiers) &&
  (n?.attributes.modifiers as unknown[]).some((m) => lc(String(m)) === "static");
const isPrivate = (n: NodeFact | undefined) =>
  Array.isArray(n?.attributes.modifiers) &&
  (n?.attributes.modifiers as unknown[]).some((m) => lc(String(m)) === "private");
const keyOf = (rel: string, src: string, dst: string) => lc(`${rel}|${src}|${dst}`);

export function resolveApexDispatch(
  store: GraphStore,
  orgIdIn: OrgId | string,
  ctx: ParseContext,
): ApexDispatchResult {
  const orgId = typeof orgIdIn === "string" ? asOrgId(orgIdIn) : orgIdIn;
  const result: ApexDispatchResult = {
    overridesEmitted: 0,
    inheritedCalls: 0,
    inferredCalls: 0,
    fanOutCapped: 0,
    pruned: 0,
  };

  // ---- hierarchy: class name (lower, qualified for inner types) -> parents / children
  const parents = new Map<string, Set<string>>();
  const children = new Map<string, Set<string>>();
  const display = new Map<string, string>();
  const interfaces = new Set<string>();
  for (const rel of [REL_TYPES.EXTENDS, REL_TYPES.IMPLEMENTS]) {
    for (const prefix of ["ApexClass:%", "ApexInterface:%"]) {
      for (const e of store.listEdgesByDstLike(orgId, prefix, rel)) {
        const src = String(e.srcQualifiedName);
        if (!/^Apex(?:Class|Interface):/.test(src)) continue;
        const child = lc(nameOf(src));
        const parent = lc(nameOf(String(e.dstQualifiedName)));
        if (child === parent) continue;
        display.set(child, nameOf(src));
        display.set(parent, nameOf(String(e.dstQualifiedName)));
        if (src.startsWith("ApexInterface:")) interfaces.add(child);
        if (String(e.dstQualifiedName).startsWith("ApexInterface:")) interfaces.add(parent);
        const p = parents.get(child) ?? new Set<string>();
        parents.set(child, p.add(parent));
        const c = children.get(parent) ?? new Set<string>();
        children.set(parent, c.add(child));
      }
    }
  }

  // ---- methods: class (lower) -> "name|arity" (lower) -> node
  const methods = new Map<string, Map<string, NodeFact>>();
  const methodsList: Array<{ cls: string; key: string; node: NodeFact }> = [];
  for (const label of ["ApexMethod", "TestMethod"]) {
    for (const n of store.listNodesByLabel(orgId, label)) {
      const m = METHOD_QN.exec(String(n.qualifiedName));
      if (!m) continue;
      const cls = lc(m[1] ?? "");
      const key = `${lc(m[2] ?? "")}|${m[3]}`;
      const byKey = methods.get(cls) ?? new Map<string, NodeFact>();
      methods.set(cls, byKey);
      byKey.set(key, n);
      methodsList.push({ cls, key, node: n });
    }
  }

  /** Breadth-first closure over `edges`, nearest first; `stop` ends a branch (not included in expansion). */
  const closure = (
    start: string,
    edges: Map<string, Set<string>>,
    stop?: (c: string) => boolean,
  ): string[] => {
    const out: string[] = [];
    const seen = new Set<string>([start]);
    const queue = [start];
    while (queue.length > 0) {
      const cur = queue.shift() as string;
      for (const next of edges.get(cur) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        out.push(next);
        if (!stop?.(next)) queue.push(next);
      }
    }
    return out;
  };
  /** Declared parameter signatures of a method node (undefined when the node does not say). */
  const sigsOf = (n: NodeFact | undefined): Set<string> | undefined => {
    const a = n?.attributes.paramSignatures;
    return Array.isArray(a) && a.length > 0 ? new Set(a.map(String)) : undefined;
  };
  /** "no" = both sides state their parameter types and share none; "unknown" = a side is silent. */
  const sigMatch = (a: NodeFact | undefined, b: NodeFact | undefined): "yes" | "no" | "unknown" => {
    const sa = sigsOf(a);
    const sb = sigsOf(b);
    if (!sa || !sb) return "unknown";
    for (const x of sa) if (sb.has(x)) return "yes";
    return "no";
  };
  const definer = (cls: string, key: string) => {
    const hit = methods.get(cls)?.get(key);
    return hit && !isStatic(hit) && !isPrivate(hit) ? hit : undefined;
  };
  /** Nearest ancestors of `cls` that declare `key` (a branch ends at its first definer). */
  const nearestDefiners = (cls: string, key: string, like?: NodeFact): NodeFact[] => {
    const out: NodeFact[] = [];
    // With `like`, a same-name same-arity method whose parameter types differ is a different
    // overload: it neither counts nor ends the branch.
    const takes = (c: string) => {
      const hit = methods.get(c)?.get(key);
      return hit !== undefined && (!like || sigMatch(like, hit) !== "no");
    };
    for (const a of closure(cls, parents, takes)) {
      const hit = definer(a, key);
      if (hit && methods.get(a)?.has(key) && takes(a)) out.push(hit);
    }
    return out;
  };

  const previous: EdgeFact[] = [
    ...store.listEdgesByDstLike(orgId, "ApexMethod:%", REL_TYPES.CALLS),
    ...store.listEdgesByDstLike(orgId, "ApexMethod:%", REL_TYPES.OVERRIDES),
  ];
  const foreign = new Set<string>();
  for (const e of previous) {
    if ((e.attributes as Record<string, unknown>)?.resolvedBy === APEX_DISPATCH_RESOLVER) continue;
    foreign.add(keyOf(e.relType, String(e.srcQualifiedName), String(e.dstQualifiedName)));
  }

  const out: EdgeFact[] = [];
  const emitted = new Set<string>();
  const add = (
    rel: EdgeFact["relType"],
    src: string,
    dst: string,
    attrs: Record<string, unknown>,
    from?: EdgeFact,
  ): boolean => {
    const k = keyOf(rel, src, dst);
    if (foreign.has(k) || emitted.has(k) || lc(src) === lc(dst)) return false;
    emitted.add(k);
    const e = makeEdge(ctx, src, rel, dst, { ...attrs, resolvedBy: APEX_DISPATCH_RESOLVER });
    out.push(from ? { ...e, orgId: from.orgId, firstSeenAt: from.firstSeenAt } : { ...e, orgId });
    return true;
  };

  // 1. OVERRIDES
  const hasHierarchy = parents.size > 0;
  if (hasHierarchy) {
    for (const { cls, key, node } of methodsList) {
      if (!parents.has(cls) || isStatic(node) || isPrivate(node)) continue;
      for (const base of nearestDefiners(cls, key, node)) {
        const mods = Array.isArray(node.attributes.modifiers)
          ? (node.attributes.modifiers as unknown[]).map((m) => lc(String(m)))
          : [];
        if (
          add(REL_TYPES.OVERRIDES, String(node.qualifiedName), String(base.qualifiedName), {
            matchedBy: "name-arity",
            overrideKeyword: mods.includes("override"),
            ...(sigMatch(node, base) === "unknown" ? { signatureUnverified: true } : {}),
          })
        )
          result.overridesEmitted += 1;
      }
    }
  }

  // 2 + 3. Inherited calls and fan-out
  if (hasHierarchy) {
    for (const e of previous) {
      const a = (e.attributes ?? {}) as Record<string, unknown>;
      if (e.relType !== REL_TYPES.CALLS || a.resolvedBy === APEX_DISPATCH_RESOLVER) continue;
      const m = METHOD_QN.exec(String(e.dstQualifiedName));
      if (!m) continue;
      const cls = lc(m[1] ?? "");
      const key = `${lc(m[2] ?? "")}|${m[3]}`;
      const src = String(e.srcQualifiedName);
      const own = methods.get(cls)?.get(key);

      if (!own) {
        const [inherited] = nearestDefiners(cls, key);
        if (
          inherited &&
          add(
            REL_TYPES.CALLS,
            src,
            String(inherited.qualifiedName),
            { dispatch: "inherited", viaCall: String(e.dstQualifiedName), arity: Number(m[3]) },
            e,
          )
        )
          result.inheritedCalls += 1;
      }
      if (a.callResolution === "super") continue;
      if (isStatic(own) || isPrivate(own)) continue;

      const base = own ?? nearestDefiners(cls, key)[0];
      const dispatch = interfaces.has(cls)
        ? "interface"
        : base?.attributes.abstract === true
          ? "abstract"
          : "virtual";
      const descendants = closure(cls, children);
      let n = 0;
      let capped = false;
      for (const d of descendants) {
        const target = definer(d, key);
        if (!target || !methods.get(d)?.has(key) || target.attributes.abstract === true) continue;
        if (interfaces.has(d)) continue;
        const sm = sigMatch(base, target);
        if (sm === "no") continue;
        if (n >= MAX_FANOUT) {
          capped = true;
          break;
        }
        n += 1;
        if (
          add(
            REL_TYPES.CALLS,
            src,
            String(target.qualifiedName),
            {
              inferred: true,
              dispatch,
              viaCall: String(e.dstQualifiedName),
              arity: Number(m[3]),
              ...(sm === "unknown" ? { signatureUnverified: true } : {}),
              ...(display.has(cls) ? { receiverType: display.get(cls) } : {}),
            },
            e,
          )
        )
          result.inferredCalls += 1;
      }
      if (capped) {
        result.fanOutCapped += 1;
        for (const o of out)
          if (
            String(o.srcQualifiedName) === src &&
            (o.attributes as Record<string, unknown>).viaCall === String(e.dstQualifiedName)
          )
            (o.attributes as Record<string, unknown>).fanOutCapped = true;
      }
    }
  }

  result.pruned = pruneStaleResolverEdges(store, orgId, APEX_DISPATCH_RESOLVER, previous, out);
  if (out.length > 0) store.mergeEdges(out);
  return result;
}
