---
"@ryanstark24/sfgraph-core": minor
"@ryanstark24/sfgraph-mcp-server": minor
---

Apex dispatch, overrides and inner classes (Telltale 2.0 I-5: SG-4, SG-5, SG-7, SG-15).

- New post-merge pass `apex-dispatch-resolver` (`disableDispatchResolve` turns it off): `OVERRIDES` edges subclass method to base or interface method; inherited calls (`new Sub().run()` where `run` lives on the base) resolve to the base method; a call through an interface, abstract or virtual method also gets a `CALLS` edge to every concrete override of a descendant, flagged `inferred: true` with `dispatch`, `viaCall` (at most 100 per call; `fanOutCapped` when cut). Interface and `abstract` method declarations are now `ApexMethod` nodes (`abstract: true`).
- Inner classes are their own `ApexClass:Outer.Inner` nodes (`innerClass: true`) with their own `EXTENDS` / `IMPLEMENTS`, and their methods are `ApexMethod:Outer.Inner.name(n)`. Re-ingest to pick this up; the opt-in AST parser mode is unchanged.
- `analyze_field` returns `readers_total` and `writers_total` (distinct sources, uncut) and `readers_truncated` / `writers_truncated` beside the capped lists, and a structured `caveats` entry that OmniScript, Integration Procedure and FlexCard reads and writes are not counted.
