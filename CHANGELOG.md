# Changelog

## 1.10.0 — 2026-12-09

**Re-ingest once after upgrading**: inner classes get their own node names, so graphs built by 1.9.1 or earlier still hold the old ones.

### Added

- **Apex dispatch and overrides.** A new post-merge pass, `apex-dispatch-resolver`, does these things (`disableDispatchResolve` turns it off):
  - It adds `OVERRIDES` edges from a subclass method to the base or interface method it overrides.
  - It resolves inherited calls, so `new Sub().run()` where `run` lives on the base points at the base method.
  - A call through an interface, abstract or virtual method also gets a `CALLS` edge to every concrete override in a descendant. These edges are flagged `inferred: true` and carry `dispatch` and `viaCall`. There are at most 100 per call, and `fanOutCapped` marks a cut list.
  - Interface and `abstract` method declarations are now `ApexMethod` nodes (`abstract: true`).
  - Overloads of the same arity are told apart by parameter types (case-insensitive, `Id` and `String` differ), so `Base.run(String)` and `Child.run(Id)` are not linked. A method with no recorded types falls back to name and arity and its edge is flagged `signatureUnverified: true`.
- **Field totals.** `analyze_field` now returns `readers_total` and `writers_total` (distinct sources, uncut) and `readers_truncated` / `writers_truncated` beside the capped lists.

### Changed

- **Inner classes are their own nodes**, `ApexClass:Outer.Inner` (`innerClass: true`), each with its own `EXTENDS` and `IMPLEMENTS`. Their methods are `ApexMethod:Outer.Inner.name(n)`, so two inner classes with the same method name no longer share one node. The opt-in AST parser mode is unchanged.
- **OmniScript caveat covers reads too.** `analyze_field` has a structured `caveats` entry saying that OmniScript, Integration Procedure and FlexCard reads and writes are not counted. Before, the note only mentioned writes.

### Known limits

- The opt-in AST parser mode does not qualify inner classes.
- `Inner.staticM()` still resolves to an unqualified target.
- The `trace_*` tools don't treat inferred edges specially.

## 1.9.1 — 2026-11-27

**1.9.0 was never published.** Everything that was in 1.9.0 ships here, together with a fix for unbounded disk use, so 1.9.1 is the first release after 1.8.2. Upgrading from 1.8.2 you get all of it; the 1.9.0 upgrade notes (re-ingest once, custom setting rows no longer stored by default) apply to you.

### Fixed

- **Disk use no longer grows without bound.** A data dir reached 53 GB: 42 rebuild backups (~30 GB, an old org's 12 backups were never pruned because pruning only ran for the org being rebuilt), ~6 GB of auto pre-sync snapshots in one graph (only the manual `snapshot prune` ever removed them), and ~1 GB of free pages never given back.
  - Rebuild backups: the newest 1 per org is kept (`SFGRAPH_REBUILD_BACKUPS_KEPT`, was 2), pruned only after the rebuilt graph's sync completed, for every org's backups (an org whose ingest lock is held is skipped; files that are not rebuild backups are never touched). A failed rebuild and its retry can no longer delete the last good backup: the backup of a graph whose rebuild never finished is marked incomplete and never counts toward the ones kept.
  - Auto snapshots: after each sync the newest `SFGRAPH_SNAPSHOTS_KEPT` (5) per org stay and every older auto snapshot goes (optional age floor: `SFGRAPH_SNAPSHOT_RETAIN_DAYS`, default 0). Manual snapshots are never pruned. Deleting several snapshots now scans the version tables once instead of once per snapshot.
  - A sync prints `reclaimable <X> GB in <orgId>: run "sfgraph storage clean --vacuum"` when free pages exceed 256 MB.

### The 1.9.0 changes, shipped in 1.9.1

Four new static checks, added after a blind comparison with Salesforce Code Analyzer on a fixture of 15 planted defects, where sfgraph 1.8.2 caught one and Code Analyzer caught the four below. Nothing here was run against a real Salesforce org; the tests use synthetic fixtures. All output changes are additive: existing fields, risk kinds and their order are unchanged.

### Added

- **`sfgraph storage`**: a read-only size report (`--json`, `--detail`); `sfgraph storage clean` (backups, auto snapshots, `--vacuum`; a dry run unless `--apply`; exit 3 when something was skipped busy or in use); `sfgraph storage drop <org>` (one whole graph and its backups). See `docs/CLI.md`.
- **`governor.async-in-loop` (`governor_risk_check`, risk `async_in_loop`, severity high).** `System.enqueueJob`, `Database.executeBatch`, `EventBus.publish`, `Messaging.sendEmail` and calls to `@future` methods inside a `for`, `while` or `do` loop body of an Apex method or trigger.
- **`governor.flow-dml-in-loop` (`governor_risk_check`, risk `flow_dml_in_loop`).** A Record Create, Update or Delete element on a Flow Loop element's iteration path, reported against the Flow with the element name. Works on graphs ingested before 1.9.0, because it reads the stored Flow XML.
- **`security.soql-injection` (`security_audit`, `codeFindings`).** `Database.query`, `queryWithBinds`, `countQuery`, `getQueryLocator` and `Search.query` whose query string is built by concatenating a method parameter that was not escaped (`String.escapeSingleQuotes`) or bound.
- **`security.dom-injection` (`security_audit`, `codeFindings`).** Assignment to `innerHTML` or `outerHTML` and `insertAdjacentHTML(...)` in LWC and Aura component JavaScript. Severity high, or low when the value is a plain string literal.
- **`export_sarif` has rule entries for the four new rule ids.** `security_audit` gains optional `codeFindings`, `codeFindingsTotal` and `codeScan`, present only when the code scan found something or did not finish.

### Changed

- **Custom setting row values are no longer stored by default.** An ingest keeps each custom setting's name and its link to the object and does not read its rows. `sfgraph ingest --store-setting-rows` (or `SFGRAPH_STORE_SETTING_ROWS=1`) opts back in. The next ingest without the flag removes row values an earlier version stored (graph, search index, vectors, snapshot history in the same database), and the new `sfgraph purge-setting-rows` command does the same without an ingest. Backups and exported snapshots made earlier are separate copies and may still hold them. See `docs/PRIVACY.md`.
- **`trace_upstream`, `trace_downstream` and `point_in_time_diff` return names, not stored values, in their structured data.** Nodes and edges are listed by name, label and relationship or change kind. Trace lists stop at 300 entries, the same as the text, with the full totals alongside. The text output is unchanged.
- **Every tool's structured data is capped at 64,000 characters.** Past that, the fields that fit are kept and the rest are replaced by a note with the item count and `dataCut: true`.
- DOM injection: a `+` inside a string literal (`'<button>+</button>'`) no longer makes a literal-only value high, and a value continued on the next line (`el.innerHTML = ''\n + userInput;`) is read to the end of the statement instead of being cut at the line break.
- **Re-ingest once after upgrading.** The Apex, LWC and Aura parsers now record extra attributes, so their content hashes changed and the first ingest after upgrading re-parses every Apex class, trigger, LWC and Aura component. Existing graphs keep working but do not show the new security findings until then.
- `governor_risk_check` documents the two new risk kinds in its `order` text (after `dml_in_loop`, before `no_bulk`); the order of the older kinds is unchanged.

### Fixed (outside review, first reported against 1.9.0)

- **Removing stored custom setting row values now reaches the database file.** After a purge, sfgraph compacts the database (search index merge, WAL checkpoint, `VACUUM`) so old values no longer sit in free space; if that cannot run it says so (`purge-setting-rows` exits 1). A damaged stored value no longer stops the purge, an ingest whose purge fails skips its pre-sync snapshot, and a search vector that could not be deleted yet is remembered until it is. Backups, exported snapshots and the embedding cache are not rewritten; `PRIVACY.md` and `CLI.md` list them.
- **`explain_code` stays fast on very long whitespace lines.** The check that keeps stored text from posing as a report heading no longer slows down on lines of tens of thousands of spaces.
- **An alias is no longer resolved to another org while a graph file that may hold it is unreadable or being rebuilt.** The call now fails with a try-again message (an alias already bound keeps serving its own graph through a rebuild), and `ingest` refuses an alias that another org's graph already holds.
- **A default ingest no longer re-purges name-only custom settings.** The row purge treated a stored JSON null as "rows present", so every default ingest deleted the vectors of name-only settings and invalidated their hash; it now selects only settings with real stored rows or a pending-vector marker.
- **Parenthesized static values in DOM injection checks.** `el.innerHTML = ('<p>Hello</p>')` and the same inside `insertAdjacentHTML` are low, `el.innerHTML = ('')` is a clear, and `('a') + (userInput)` and `('<p>' + name + '</p>')` stay high.
- **`export_sarif` writes valid URI references.** A finding in a path with spaces, `#`, `%` or non-ASCII characters (`project with spaces/force-app/...`) is now written percent-encoded per path segment, and `lintErrors` flags any `artifactLocation.uri` that is not a valid URI reference. Before, the file failed the SARIF 2.1.0 `uri-reference` check while `lintErrors` was empty. Findings in the tool output (`file`) keep the plain path.
- **A safe edit to a method signature clears its injection finding.** The Apex method content hash covered only the body, so changing `run(String term)` to `run(Id term)` kept the stored `soqlInjection` attribute and `security_audit` still reported it. The hash now covers the name, return type, parameter types and names, modifiers, annotations, the raw and stripped body and the body's start line. A full ingest re-parses and updates every method once.
- **`@future` calls are matched by argument count.** `send(value, true)` is no longer reported as an async call when only `send(Id)` is `@future` and `send(Id, Boolean)` is a synchronous overload. If the arguments cannot be counted the call is still reported.
- **A straight-line sanitizer reassignment clears the finding.** When every assignment to a variable is a straight-line statement and the last one before the query is safe, the injection finding is dropped; a branch or loop keeps the conservative report.
- **A 2000-alias chain no longer overflows the stack.** The analysis finishes and the class is never dropped from the report.
- **`String.format` with typed or numeric arguments.** Integer, Long, Decimal, Double, Boolean, Id, Date, Datetime and Time arguments stay safe through `String.format`; a text argument still carries taint.
- **DOM injection across lines.** `el.innerHTML = ''` followed on the next line by `.concat(userInput)`, `?.concat(...)`, a ternary or a trailing `+` is read as one expression and reported; a clear followed by a new statement is still a clear, and a fixed-string chain is not promoted.
- **Test-class helpers are not reported as SOQL injection.** An instance (non-static) helper method inside an `@isTest` class that concatenated a String into `Database.query` was reported as a high finding by `security_audit` and `export_sarif`; methods of test classes are now skipped, as the static ones already were.
- **Project reads stay inside the project folder.** `sfgraph ingest --project` and the `wip_*` tools skip package directories and symlinks that resolve outside the project folder, and say which were skipped. Links that point inside the project keep working.
- **One alias, one graph.** When two graph files carry the same alias, tools refuse and name both files instead of answering from one. A running server also re-checks which org an alias names on every call, so an alias moved to another org answers for the org it names now.
- **Safer playbook steps.** The installed playbooks now ask the user before any `sf` command touches an org, name the org with `--target-org`, avoid production without explicit confirmation, and never suggest write or deploy commands without approval.
- **Stored names and saved notes are shown as text.** Snapshot names, step names and component names are kept on one line in tool reports, and an `explain_code` saved explanation is labelled as user-provided text.
- **Private file modes.** On macOS and Linux sfgraph creates its data folder owner-only (0700), and its graph, backup and org-list files owner-only (0600).
- **A same-named test class no longer hides a real class's SOQL injection findings.** A method counts as test code through its class only when that class is defined in the method's own file.

### Security

- **A project folder's git settings can no longer start a fetch or run a command.** When sfgraph reads git history in a project folder (the wip tools, `sfgraph ingest --project`), git is now told to use no network transport or lazy fetch and to refuse a bare repository tucked inside a folder, whatever the folder's own git config says.
- **Git signature checks no longer run programs a project names.** Reading git history in a project folder never verifies commit signatures, and the signature programs and a few other helper programs a repository can configure are switched off for those reads.

### Known limits

- Async in loop: a one-line `@future public static void` declaration is not recognised (an existing `isFuture` parsing limit), so calls to that method inside a loop are missed. Otherwise direct calls only. A loop that calls a helper which enqueues is not followed, an `@future` method called through an instance variable is not matched, and class-level initialisers are not scanned.
- SOQL injection: per method, straight-line code only (branches and loops keep the conservative behaviour); `String.valueOf(x)` and `+=` keep x's taint when x is text; an Integer, Long, Decimal, Double, Boolean, Id, Date, Datetime or Time x (and a `Map<K, Integer>` value) stays safe through `String.valueOf`, `+` and `String.format`. A tainted argument passed to any method call taints its result, and the 1.8 rule runs underneath as a safety net. Class fields, values returned by another method (when no argument is tainted) and for-each variables are not traced, so they are not reported (fewer false positives, less coverage).
- DOM injection: sinks named inside string literals are ignored (a simple lexer, regex literals with quotes are not understood); no data-flow check of whether the value is user-controlled. `aura:unescapedHtml`, `document.write`, `eval` and `lwc:dom="manual"` without an `innerHTML` assignment are not checked.
- Flow DML in loop: subflows and Apex actions inside a loop are not followed. The analysis is linear in elements and connectors (a 16,000-element loop body took about 14 s before, under a second now).
- On the one blind project the checks were built against they caught D02, D08, D13 and D15 as well as D04; that shows they work, not what they find on unseen code. No calibration against real org code.

## 1.8.2 — 2026-11-14

Fixes from an independent audit of 1.8.1. Nothing here was run against a real Salesforce org; the tests use mock responses, recorded transports and temporary stores.

### Fixed

- **The read-only guarantee is enforced on the real connection.** Live extraction now gets a small read-only object with only the calls sfgraph uses, and the real jsforce connection that sfgraph creates refuses every write request made through it (POST, PATCH, PUT, DELETE), apart from Metadata API read operations such as `listMetadata`, `readMetadata` and `describeMetadata`, and refuses the Tooling GET endpoints that run Apex however the path is written. Before, a bypass through the wrapper was possible. The README and `docs/PRIVACY.md` now describe what is enforced and what is not (the guard covers requests made through the connection's request path; jsforce's OAuth calls such as token refresh and logout/revoke, its streaming client and code that calls jsforce's internals directly are outside it, and sfgraph uses none of them). The guard checks the request method as a plain string and reads Metadata SOAP bodies as markup, so a method object or a write hidden in a comment or CDATA is refused. The OmniStudio API-usage guard, which never fired before, now works: at 90% or more of the API limit it skips the OmniStudio retrieve and says so.
- **Case-only name differences no longer produce a destructive manifest.** `cross_org_diff` and `deployment_manifest_gen` compare names without case, as the store does, so `BillingService` and `billingservice` with the same content are unchanged, and with different content are one change. A component is never listed in both the package and `destructiveChanges.xml`; if it would be, it is left out of the delete file and reported in `droppedFromDestructive`.
- **`security_audit` treats field names without case.** A grant to `account.secret__c` and a field `Account.Secret__c` are one entry and no false field-security gap. Object and field filters match in any case.
- **Auto sync gives an up-to-date graph.** After the first sync, `sfgraph ingest` in auto mode used to apply only deletions, so a changed Apex class kept its old body. Auto now falls back to a full refresh when source tracking reports added or modified members. Changes to metadata types sfgraph cannot map (for example Workflow) are reported by name and count, and the sync watermark is no longer moved past them silently.
- **Capped scans no longer say "no findings" when they did not look at everything.** `dead_code_audit`, `governor_risk_check` and `export_sarif` read every node (the 10,000 and 20,000 per-label limits are gone), apply your `pattern` and label filters before any limit, and report scanned and total counts. "No findings" is said only for a complete scan; otherwise the answer says how much was looked at.
- **`unbounded_query` and `no_bulk` governor checks work on normally parsed Apex.** `return [SELECT Id FROM Account];` is now flagged as unbounded. Live answers and cached answers share one detector.
- **Web explorer.** "Render entire org" includes every stored label (OmniScript, DataRaptor, IntegrationProcedure and others were left out), and the button now works: it had no click handler. It shows how many nodes are displayed out of how many exist and how many the node limit left out. Capped schema views no longer contain edges to nodes that are not in the response, and say how many neighbours were omitted. Search finds names past the first 25,000 and says when it stopped.
- **Web explorer, smaller fixes.** Edges to a node spelled with different case now show in `/api/full` and `/api/overview`. When the node limit cuts `/api/full`, each label gets a share (a small label such as OmniScript is no longer dropped by a large one), the response lists `omittedByLabel`, and the hint names the labels cut. `/api/neighborhood` reports `omittedNodes`. `security_audit` text says "full record access (All)" for All sharing rules instead of "edit access".

### Changed

- **Auto sync can now fall back to a full refresh.** A first sync is full; later syncs that find added or modified members run a full refresh in the same command (the result's `mode` is `full` and the warnings include `incremental:fellBackToFull`). Syncs with no changes, or only deletions, stay incremental. `--mode incremental` still applies deletions only, and now says so; filesystem `--delta` is unchanged.
- **Scans report scanned/total and incomplete.** Dead-code, governor and SARIF results carry `scanned`, `total` and `complete`. A scan that hits the safety limit (5,000,000 nodes per label) is marked incomplete.
- **Dead-code wording.** The tool now says "no captured incoming references" instead of "nothing uses", and says that callers outside the graph (integrations, the UI, schedules) are not captured. Known external entry points (`@RestResource`, `global`, `webservice`, `@InvocableMethod`, `@AuraEnabled`, Schedulable, Batchable and Queueable classes) are listed separately and never get more than low confidence. Age is a separate signal. The follow-up no longer says `trace_upstream` can confirm that nothing uses a piece of code.
- **Sharing rules are described as record sharing.** The SARIF rule `security.sharing-full-access` is renamed `security.sharing-edit-access` and is now level `note` (was `warning`); its text no longer calls sharing a CRUD/FLS bypass. The old rule id is not kept in SARIF output, so a suppression of the old id must be changed. `security_audit` now returns `sharingEditAccess` with Edit and All kept apart and the audience where the project stores one; `sharingFullAccess` stays as a deprecated alias with the same content.
- **`no_bulk` has a narrower definition.** It flags a trigger that reads `Trigger.new[0]` or `Trigger.old[0]` (or `.get(0)`) with no loop over the trigger collections and no other use of them. Any `WHERE` clause counts as bounded for `unbounded_query`; selectivity is not judged.
- **`/api/search` in the web explorer returns `{ hits, truncated }`** instead of a bare array, and `/api/full` returns `totalNodes`, `omittedNodes` and `excludedLabels`. A client outside this repository that reads the old shape needs a change.

### Known limits

- **Not yet fixed (backlog):** the web explorer still loads its graph libraries and fonts from `esm.sh` and Google, so it needs a network connection on first load and the "nothing leaves your machine" line does not cover those requests; `pnpm audit` still lists open dependency advisories, including Zod 3.25.76 (GHSA-mrhx-c7xc-m3w5, fixed only in Zod 4, which needs a code change in how tool schemas are generated); `sfgraph telemetry enable` does not yet record any runtime events; the postinstall native-module check can print a spurious "Cannot find module" under pnpm; some unused files remain; a few documents are out of date.
- Live sync: Salesforce changes sfgraph cannot map are reported but not fetched. A full refresh is the only way to pick them up.
- Search in the web explorer is a storage-side substring scan with the limit pushed down (`LIKE '%text%'` per label table), not an index; the audit measured 3 ms to 5 ms at 50,000 nodes and time grows with node count.
- Dead code: Apex triggers are not scored candidates; they are listed only when `label: ApexTrigger` is asked for, and then a trigger on a platform event (`__e`) is shown as an external entry point. Other labels still have no entry-point detection.
- Dead code: `webservice` methods are recognised only where the parser keeps method modifiers; Flow, LWC and other labels have no entry-point detection.
- Dead code: Change Data Capture and standard platform-event triggers are not yet recognised as entry points (only custom `__e` events).
- Governor checks: no calibration against real org code, and string-built dynamic SOQL is not examined.
- The first ingest after upgrading re-parses every member once, as after any release.

## 1.8.1 — 2026-11-13

### Added

- **Project folders: more of a checkout is indexed.** Project ingest now reads the everyday metadata folders that gave no nodes before (roles, groups, queues, reports, report types, dashboards, quick actions, static resources, email templates, flow definitions, translations, custom permissions, global and standard value sets, connected apps, applications, remote site settings, auth providers, topics for objects, settings and path assistants). Any other folder of `*.<type>-meta.xml` files becomes a member typed from its suffix, so a folder sfgraph has no rule for still shows up (in `coverage.unknownTypes` when nothing parses it) instead of vanishing. Sibling sub-roots next to `main/default` (for example `force-app/extras/default`) are searched, and leaf files that are symlinks to files are followed.
- **Loose fields and standard objects with only children.** A `*.field-meta.xml` placed directly in `objects/<Obj>/` (not in `fields/`) is indexed with its object edge. A standard object folder with no `.object-meta.xml` and no `fields/`, holding only record types and validation rules, now gives those nodes, and edits to them are noticed by delta ingest. Guest sharing rules (`sharingGuestRules`) are parsed like criteria-based rules.
- **`trace_upstream` shows status and trigger events.** Reached rows carry `status` for flows, `active` for workflow rules and approval processes, and `events` for Apex triggers, and the markdown line shows them (for example `· Draft`, `· inactive`, `· before insert, after update`). Two new optional filters: `active_only` drops Draft, Obsolete, invalid and inactive members, and `events` keeps only triggers that fire on the given events. Rows hidden by a filter also drop their edges from `data` and the diagram; members that store no status stay.
- **Workflow field updates are individual nodes with field lineage.** Each `fieldUpdates` entry becomes a `WorkflowFieldUpdate` node with a `WRITES_FIELD` edge to its target field, so `analyze_field` lists the exact update that writes a field. Workflow rules and field updates get `READS_FIELD` edges from their criteria and formulas, and a rule gets `WORKFLOW_TRIGGERS` to its field-update actions.
- **`SObject.put` through a helper is a write.** When a method passes a record and a literal field name to a helper in the same class that calls `record.put(fieldName, value)`, the calling method now gets a `WRITES_FIELD` edge to that field.

### Fixes

- **`freshness_report` uses the real change time, not ingest time.** Project ingest takes each member's last-changed time from its last git commit (read in one batched pass, not one process per file), or from the file modification time for files git has not committed or outside a git checkout. Org ingest uses Salesforce's `LastModifiedDate` where the source provides it. Folder members (objects with their fields, record types and rules, bundles, DataPacks) take the time of their newest file. Previously every member looked as new as the last ingest, so the hot/warm/cold buckets said little.
- **Old freshness stamps heal on re-ingest.** A graph built by an earlier version has ingest-time stamps; a normal re-ingest of unchanged files now replaces them with the source change time, without `--rebuild`.
- **A delta ingest with no changes still records the new commit.** Before, the stored source commit stayed at the old value when only unrelated files changed, so `staleness_check` and `resolve_frame` compared against an out-of-date revision. `staleness_check` now also shows the stored source revision (`data.sourceRevision`, and one line in the text), so you can see which commit the map was built from.
- **Shallow clones and git timeouts no longer give wrong change times.** In a shallow clone, a file whose last visible commit is the shallow boundary has an unknown real change time; it now gets no change time from git (instead of the boundary commit's time), so the ingest-time fallback applies and a time already stored is kept. The same holds for a file a timed-out or truncated `git log` never reached. Files git does not track still use their modification time.
- **A helper with two dynamic `put` calls.** `twoPuts(SObject r, String f1, String f2) { r.put(f1, a); r.put(f2, b); }` now gives a write edge for both literal field names at a call site, not only the first.
- **Upper-case metadata suffixes.** A file such as `roles/Sales_Lead.ROLE-meta.xml` is now typed `Role`, like `.role-meta.xml`, instead of the literal suffix `ROLE`.
- **A Visualforce page missing from a project graph.** Two causes are fixed: a page under a sibling sub-root was never searched, and a page file that is a symlink was dropped.

### Changes

- **Shorter tool descriptions.** The `trace_upstream` and `trace_downstream` tool descriptions were shortened; behaviour and parameters are unchanged.

### Upgrade notes

- The first ingest after upgrading re-parses every member once, as after any release, because the parser generation stamp includes the version.
- Existing maps' freshness heals on the next ingest of the project or org; no rebuild is needed.
- Known limitations:
  - If a file's content changes and is reverted before the next delta ingest, its node is unchanged, so the new change time is not applied until the next full ingest.
  - A tracked child file deleted locally without a commit leaves its folder (object, bundle, DataPack) at the old git time until the next commit or full rebuild.
  - If a Visualforce page is still missing after upgrading, the cause is not confirmed; a masked sample of the project tree is needed.
  - `SObject.put` helpers are followed in the same class only (not across classes, and one hop).
  - Standard (non-custom) fields in workflow formulas are not matched.
  - Shallow clones: files last changed before the shallow boundary keep their previous time (or the ingest time on a first ingest), because their real change time is unknown. Fetch more history (`git fetch --deepen` or `--unshallow`) for accurate freshness.
  - On a very large history, a `git log` that times out (60 seconds) or hits its output cap has the same effect for the files it did not reach.

## 1.8.0 — 2026-11-12

### Added

- **Coverage for Agentforce, Data Cloud, Revenue/Industries, FSC, big objects and custom CDC.** New YAML rules parse `GenAiFunction`, `GenAiPromptTemplate`, `Bot`, `BotVersion`, `ExpressionSetDefinition` (+ version), `DecisionMatrixDefinition`, `DataStreamDefinition`, `ObjectSourceTargetMap` and `MarketSegment`, and the `GenAiPlanner` rule now also matches `GenAiPlannerBundle` and `GenAiPlannerDefinition` (new rule key `aliases`; all three share one `GenAiPlanner:<name>` node). New edge kinds link planners, plugins, functions, prompt templates, bots, expression sets, data streams and mappings to the Apex classes, flows, objects and fields they use. A project checkout reads the matching sfdx folders, including the folder-per-member `bots`, `genAiFunctions` and `genAiPlannerBundles`. In the live-org object extractor, big objects (`__b`), Data Cloud objects (`__dlm`, `__dll`, `__cio`) and custom change events (`__ChangeEvent`) are described, and core Financial Services Cloud, Revenue Cloud and Insurance standard objects are kept even when `EntityDefinition` flags them false. Apex parsing recognises the Data Cloud / CDC suffixes and the `finserv`, `vlocity_hc`, `vlocity_fs` and `vlocity_ins_fsc` namespaces.
- **Generic reference scanner.** A metadata type with no parser or rule used to be a name-only node. It now keeps a bounded list of candidate references (Apex classes, flows, objects, fields) found in its body, and each candidate that matches a real node becomes a heuristic `GENERIC_REFERENCES_APEX`, `_FLOW`, `_OBJECT` or `_FIELD` edge. `cross_layer_flow_map` does not follow these edges. Every type `describeMetadata` returns now reaches the generic path; `SFGRAPH_GENERIC_WHITELIST_ONLY=1` restores the curated subset.
- **Object recovery.** SObjects that code, flows or metadata reference but an object gate dropped are described and added after the fan-out. On by default; `SFGRAPH_RECOVER_OBJECTS=0` turns it off and `SFGRAPH_RECOVER_OBJECTS_MAX` caps it (default 50). It never recovers History/Share/Feed-style companion tables or names in `SFGRAPH_SKIP_SOBJECT`, and costs nothing when no reference points at a missing object.
- **User rule files.** Put YAML rules in a directory and pass `--rules-dir` (or set `SFGRAPH_RULES_DIR`) to parse a new metadata type without a release. The files use the built-in rule schema, including `aliases`; a built-in parser wins on a type or alias clash unless the file sets `override: true`. A bad file is skipped with a warning. Format: [docs/RULES.md](docs/RULES.md).
- **Coverage report.** Each ingest stores per-type counts of opaque, name-only, heuristic-edge and rule-parsed members; `staleness_check` returns it as `data.coverage`, with a list of likely unknown types.
- **Object-gate summary line.** Each ingest logs (and adds to the ingest warnings) one line saying how many SObjects each gate excluded, so dropped objects are visible.

### Fixes

- **Deployment manifest names planners by the type they were retrieved as.** A planner that arrived as `GenAiPlannerBundle` now records that as its `metadataType`, so `package.xml` lists it under that name (plain `GenAiPlanner` members and nodes ingested before this release stay `GenAiPlanner`).

### Upgrade notes

- The first ingest after upgrading re-parses every member once, as after any release, because the parser generation stamp includes the version. Re-ingest to pick up the new types and the `metadataType` attribute on planners.
- Ingests of orgs with types that had no parser now store more nodes and edges (the generic path no longer filters types out). Set `SFGRAPH_GENERIC_WHITELIST_ONLY=1` to restore the old subset.
- Coverage of the new types is tested with synthetic payloads; it has not been verified against a live org.

## 1.7.0 — 2026-10-31

### Added

- **`resolve_frame` for evidence-led Salesforce debugging.** Give the MCP server a normal Salesforce stack frame such as `Class.OrderBillingService.sendInvoice: line 142` (or structured `kind`, `class_name`, `method`, `line`) and it returns one exact Apex method or trigger source excerpt, with the failing line marked, its graph qname, stored source range and source hash. It accepts a frame embedded in a longer exception message, handles inner classes and resolves overloads by the line range rather than guessing from the method name.
- **Deliberate failure states instead of a plausible wrong source.** Missing, stale/out-of-range and ambiguous frames return distinct machine-readable statuses and candidate provenance. Normal MCP freshness metadata still states when the graph was being synced, so callers can present evidence and freshness together.
- **Persistent SQLite frame index (schema v16).** The index is keyed by org, frame kind, class/trigger, method and source range. It is maintained when snippets are ingested and backfilled from existing Apex method and trigger snippets on upgrade, avoiding broad qname scans in the incident path.
- **Git-ref-gated project evidence (schema v17).** Project ingest records its checked-out branch and immutable commit. `resolve_frame` returns that provenance and accepts optional `git_ref`; a mismatch yields `git_ref_mismatch` rather than attributing one checkout's source to another revision.

### Upgrade notes

- Existing graphs migrate automatically on first open; a normal migration backup is created as for prior schema upgrades. No rebuild is required for snippets already present. Re-ingest a project checkout once to capture its Git provenance; live-org graphs intentionally have no Git ref.
- `resolve_frame` is intentionally in the full MCP profile, not the compact `SFGRAPH_TOOLS=core` profile, so it adds no static tool-schema mass to constrained agent sessions. Enable the full profile for debugging clients that use it.

## 1.6.2 — 2026-10-26

### Fixes

- **`explain_code` shows a method's own body.** An Apex method's stored source was the block after the first place its name appeared in the class, which can be a call site, a comment or part of another name. A Queueable's `execute(1)` came back as a 5-line block from elsewhere in the class (lines 365-369 of a ~400-line method). The snippet now comes from the method's declaration, matched by name and arity and not a call, which the Vlocity call extraction already used. `startLine`/`endLine` now give the lines of the body itself, so line N of `sourceText` is file line `startLine + N - 1`. No upgrade steps: the first ingest after upgrading re-parses every member, which rewrites the snippets.

## 1.6.1 — 2026-10-22

Ingest stabilization for large live orgs. No upgrade steps: the first ingest after upgrading re-parses every member once, as after any release, because the parser generation stamp includes the version.

### Fixes

- **`--mode incremental` on an org without source tracking now runs a full sync.** Incremental reads the Tooling `SourceMember` table, which exists only on scratch orgs and on Developer / Developer Pro sandboxes with tracking on. On any other org (Partial or Full Copy sandboxes, production) the ingest stopped with `sObject type 'SourceMember' is not supported` and loaded nothing, even though its own capability probe had reported `sourceTracking: false`. It now logs a warning, runs a full sync (the same choice `auto` makes), and records `mode:incremental-unavailable:no-source-tracking` in the result warnings.
- **An older sfgraph refuses a graph written by a newer one.** A build that meets a schema version higher than any it knows now stops with a clear "upgrade sfgraph" error. Before, it ran anyway and failed part-way, for example `snapshot failed: cannot modify _sfgraph_node_snapshots because it is a view` when sfgraph 1.4.0 (often a stale MCP client config or npx cache) opened a graph that 1.6.0 had migrated to schema v14. This protects future upgrades; releases before this one have no such check.
- **A missing vlocity object is reported as absent, not as a transient failure.** A SOQL error like `sObject type 'vlocity_cmt__QueryBuilder__c' is not supported` (a vlocity_cmt version without that DataPack object) carries no `INVALID_TYPE` code in its message, so it was classified `unknown`: listed under "Other", counted toward the transient-skip exit-code threshold and re-run by auto-retry. It is now `not_found`. (1.6.0 also skips such types up front through `describeGlobal`; 1.4.0 did not.)
- **Child types that only their container can read are no longer read on their own.** `AssignmentRule`, `AutoResponseRule`, `EscalationRule` and `WorkflowFlowAutomation` answered `UNKNOWN_EXCEPTION: unexpected metadata` for every member, and `ManagedTopic` refused its listing, so each landed in the "Unreadable" report (one large org: 463 `WorkflowFlowAutomation` members). Their containers (`AssignmentRules`, `AutoResponseRules`, `EscalationRules`, `ManagedTopics`, `Workflow`) already read them, and flows come from the Flow extractor, so the child is now skipped whenever its container is dispatched in the same run.
- **A partition of `EntityDefinition` a few rows short of `COUNT()` no longer discards the classification.** A large org came up 1 row short (`5884 of 5885 rows classified`) on every run, which reported an `object` skip and fell back to the static whitelist, dropping every namespaced custom object. Rows are now counted as returned (a repeated `QualifiedApiName` no longer looks like a gap), and a gap of up to 10 rows keeps the classification. A larger gap still falls back and reports.
- **An "insufficient access" error that names a user permission now gets that permission as its fix.** `Settings: EventLogObject` fails with `User does not have the User permission EventLogRead`; the summary told an admin to grant "Modify Metadata" and "View All Data" and blamed a system entity. It now names `EventLogRead` and notes the permission may need an add-on license, in which case the warning is expected.

## 1.6.0 — 2026-10-19

**Performance and stabilization.** This release makes ingest faster on large projects and orgs, fixes a wide set of audit and tool accuracy problems, and makes the MCP tool reports easier to read. Re-ingest with `sfgraph ingest --rebuild` after upgrading (see the upgrade notes below).

### Upgrade notes (readiness round: audit fixes + ingest fast path)

- **Node.js 22 or later is required.** Node 20 is end-of-life (April 2026), and `better-sqlite3` ships no prebuilt Windows binary for it, so installs on Windows + Node 20 fail. Every package's `engines` is now `>=22`, and CI tests Node 22 only.
- **Re-ingest with `sfgraph ingest --rebuild` after upgrading.**
  - Parser hash salts changed: Apex `apex-attrs:v2`, LWC `lwc-attrs:v3`, CustomObject `custom-object-attrs:v2`. Until both sides are re-ingested, `cross_org_diff`, `point_in_time_diff` and the wip-impact tools report every Apex/LWC/CustomObject node as changed when comparing a graph ingested before the upgrade with one ingested after.
  - A full `--project` ingest now removes nodes whose source file was deleted (ghost sweep). It refuses to sweep when the source yields no members, and it keeps the nodes of members that failed to read or parse.
- **Schema migration 11** runs on the first open of an existing graph. It takes a backup (`VACUUM INTO`) and backfills a new FTS rowid side table. Expect one slower first run.
- **Dead-code algorithm v5.** Cached dead-code scores from older versions are ignored and replaced on the next ingest. The semantics changed (see "Tool accuracy" below), and `export_sarif` consumers see the new semantics.
- **Apex and rules parser changes** (inline SOQL end, dynamic SOQL clause fields, relationship-path leaves, ApexPage/ApexComponent controllers, Process Builder objects) change graph output. Re-ingest with `--rebuild` to pick them up everywhere.
- **Schema migration 12** adds the per-org `embeddings_pending` flag.
- **Embedding cache.** The first ingest after upgrading computes every embedding: about 15 minutes on a corpus of roughly 22k members. Later rebuilds read the cache.
- **Schema migrations 13 and 14** run on the first open after upgrading, MCP opens included. One backup (`<db>.v<old>.<stamp>`) is taken per upgrade, and progress goes to stderr.
  - v13 records which process owns `sync_in_progress`. A killed ingest is then reported as not in progress, instead of staying stuck.
  - v14 converts existing snapshots to versioned storage, which takes a few seconds on large graphs. **It is one-way:** older sfgraph versions cannot create or delete snapshots on an upgraded DB. To go back, restore the backup.
  - The old full-copy snapshot tables are dropped, but the file does not shrink by itself. To reclaim the space, run `sqlite3 <orgId>.sqlite 'VACUUM;'` while no ingest or MCP server has the file open.
- **Aura bundles are now parsed** on `--project` ingests, so re-ingest to get them. Live-org ingests are unchanged.

### Ingest performance

- **Bulk load on rebuild.** When an org's graph is empty at the start of a full ingest, secondary indexes are dropped and rebuilt after loading. The ingest also uses relaxed pragmas, one transaction per 2,000 members and cached statements, and skips per-member delete and reconcile probes. If an ingest crashes inside this window, the next open recreates the missing indexes.
- **FTS updates delete by rowid** (side table) instead of scanning the FTS table. This removes an O(n²) cost.
- **Embeddings:** mean pooling is vectorised, batches are length-sorted, and inference runs in batches of 64. When a node is emitted more than once, the last emission wins, whether the emissions fall in one batch or across batches in flight.
- **Embeddings are off the graph-ready path.**
  - Inference runs in a worker thread. The ingest prints `graph ready in Ns` once merges, resolvers and the dead-code cache are done, then `embeddings done in Ns (cached H / computed C)`.
  - By default the CLI waits for embeddings. With `--no-wait-embeddings` it exits after graph ready, and the next ingest fills the pending vectors.
  - While vectors are pending, `find_similar` falls back to text search and says `vector index warming: N/M embedded; using text search`.
  - If embedding fails after graph ready, the CLI prints a warning and exits 0. The graph is complete; the vectors stay pending.
- **Persistent embedding cache.**
  - Location: `<dataDir>/embedding-cache/<modelId>@<model sha256 prefix>.sqlite`.
  - It is keyed by text hash and lives outside the graph DB, so `--rebuild` reuses vectors for unchanged texts.
  - Cached and computed vectors are identical.
  - It only grows; delete the directory to reclaim space.
- **Model input is capped at 256 tokens** (MiniLM's maximum), so long texts no longer inflate memory.
- **Parallel parse.** Members are parsed in a worker-thread pool, and writes stay on the main thread in input order, so the output is identical to a serial parse.
  - `SFGRAPH_PARSE_WORKERS` sets the pool size. The default is the available parallelism capped at 4, and `0` disables the pool.
  - Inputs under 500 members are parsed serially.
  - If a worker crashes or stalls, that member becomes a parse error (phase `worker`) and is retried on the next delta. After 3 crashes the pool falls back to the main thread.
- **Delta ingest.** `sfgraph ingest --project <p> --org <o> --delta` re-parses only added, changed and deleted members. It then re-runs the post-merge resolvers, scoped to the affected sources, and prints `delta: +A ~C -D (=U unchanged) in Ns`.
  - A graph built by an older sfgraph has no member hashes. In that case the delta prints a notice and runs a full rebuild.
  - The MCP `start_ingest_job` tool emits `--delta` for project sources.
  - A member whose parser throws keeps its content hash, so it is not re-parsed until the file changes.
  - On a large Vlocity repo (21.7k members): no-op 1.6 s, single file 5.9 s, 500 files 23.5 s, and typical commits p95 7.7 s against a 50–56 s full rebuild. The delta graph is identical to a full rebuild on 20/20 replayed commits.
- **Ingest lock.** `<dataDir>/<orgId>.ingest.lock` records the host, pid and process start time. A second ingest on the same org exits with `ingest already running for <org> (pid N since T); retry later`.
  - A lock is stale when its pid is dead or reused on the same host, and stale locks are removed.
  - A lock from another host is never removed automatically.
- **The formula relationship-hop resolver** now runs on full and delta ingests. It skips ambiguous relationship names.
- **Results on a large Vlocity repo** (21,763 members; graph output identical to the pre-change baseline):
  - Graph ready in 44 s (was about 31 min end to end).
  - A full rebuild with a warm cache, embeddings included, takes 57 s.
  - Peak RSS is about 1.95 GB with 4 parse workers (it was 3.0 GB before the memory fixes below).
- **Results on a large live Vlocity org** (60,376 members, warm embedding cache): graph ready in 429 s and 453 s end to end (was 3,488 s), with a peak RSS of 2.78 GiB (was 4.0 GB).
- **Embedding vectors are written in one transaction per batch**, with cached statements, instead of one commit and three fresh statement prepares per vector. Writing 5,000 vectors takes ~270 ms instead of ~900 ms. If a batch transaction fails, the batch is retried row by row.
- **Lower ingest memory.** The graph output is unchanged:
  - Each parse worker clears the Apex parser's ANTLR DFA cache every 50 parses. This was the largest saving, about 1 GB.
  - The index rebuild at the end of a bulk ingest sorts on disk (`temp_store=FILE`), then restores the previous setting.
  - The dangling-edge audit streams its edges instead of loading every one.
  - The SQLite page cache is capped at 64 MB and mmap at 64 MiB. MCP tool latency moved by at most +5.4%.
  - The 256 MB parse-worker heap cap now also holds when the process runs with `--max-old-space-size` (often set in `NODE_OPTIONS` for the `sf` CLI). That V8 flag is process-wide and used to override every worker's cap, so one huge member could grow a worker to gigabytes. The flag is cleared only while a capped worker starts, so the main heap and other workers keep it.

### Statement keywords no longer read as class names

- A DML line such as `Update qliList;` after an `if (...)` is no longer read as a reference to a class called `Update`. The Apex parser salt moved to v12, so the next ingest stores Apex classes and triggers again.

### Cross-org diff hint

- When `cross_org_diff` hides managed-package or standard items found in one org only, its note now says they count if the question is what exists in one org but not the other, and tells the caller to call again with `include_managed` or `include_standard`. The defaults are unchanged. In a dev check, an agent that had skipped the hidden items on a custom-objects question now lists all 27 expected ones.

### Answers state findings as fact

- The house-style guide the server sends to the model now says to state what the results show as fact, not to open with doubts or hedge every piece, and to say once, at the end, what was not checked. In a small dev check this lifted how often readers preferred the answers, with no change in accuracy or tokens; the gain was within the noise of that check.

### Pre-release review fixes

- **`deployment_manifest_gen` no longer deletes managed-package or standard components.** Items found in one org only were all written to `destructiveChanges.xml`, including a package's own components and standard objects and fields that the source org simply had not retrieved. Deploying that file could delete them from the target. The manifest now applies the same filter as `cross_org_diff`: such items are left out of both files, counted in `hidden`, and named in the report. Set `include_managed: true` or `include_standard: true` to include them. Items that exist in both orgs and differ are still listed.
- **A Profile or PermissionSet entry that grants nothing no longer counts as access.** Retrieved profiles list most fields, objects and classes with every flag false (`<readable>false</readable>`, `<enabled>false</enabled>`). Those entries were counted as grants, so `security_audit` reported "no FLS gaps" for fields nobody can read, and `analyze_field include_grants` and the traces listed denied profiles as "gives access". The flags were already stored on the edges; every consumer now honours them (`isEffectiveGrant`). No re-ingest is needed.
- **`dead_code_audit label: CustomField` finds unused fields again.** The object's own `DEFINES_FIELD` edge counted as a use, so every field looked used and the audit always reported none. An object's edges to its own fields, validation rules and record types are now structure, not usage. Scores for Apex, LWC, Flow and Visualforce are unchanged.
- **Faster edge deletes.** Removing a node's edges (`--detect-deletions`, and members dropped from a changed class) used `src = ? OR dst = ?`, which SQLite runs as a scan of the org's whole slice of every edge table. It now runs two indexed deletes. 300 deletes on a 120k-edge graph take 11 ms instead of 599 ms; the rows removed are the same.
- **`trace_upstream` / `trace_downstream` reject unknown `rel_types`.** A name that is not a relationship type (for example `CALLS_METHOD`, which some skills used) matched no edge, and the tool answered "nothing relies on X". It is now an input error that names the closest real types. Names match case-insensitively.
- **`security_audit` names who grants access to a field.** For a single-field audit the report now lists the profiles and permission sets that grant read or edit ("Granted by"), not just how many there are. The names were only in the structured data, which MCP clients do not show the model.
- **`explain_code` says which units have source.** Its "No snippet stored" message said only Apex methods have source; Apex triggers and Flows do too.
- **Skills match the tools again.** About a dozen skills named parameters, edge types, risk kinds or output fields that do not exist, or contradicted each other. Among them: `sf-governor-risk-fix` told the agent to drop three of the six risk kinds the tool reports and to scope a scan the tool cannot scope; `sf-cross-org-diff` used `orgA`/`orgB`; `sf-impact-from-diff` and `sf-cross-layer-trace` named `CALLS_METHOD`, `INVOKES_FLOW`, `UPDATES_FIELD` and `RENDERS_COMPONENT`; five skills told the agent to read structured data clients never show it; `sf-omnistudio-migration-audit` used labels the graph does not have. The router now covers "who calls X", "which tests cover X", SARIF export and `sf-graph-plus-source`, and every skill says what to do when the `core` tool profile leaves out `staleness_check`. A new test holds every skill's `tools_used`, `tool(param=…)` arguments and edge-type names to the tool registry and `REL_TYPES`.
- **The MCP server reports its real version.** `initialize` answered with `serverInfo.version: "0.0.0"`. It now sends the `@ryanstark24/sfgraph-server` package version.
- **Packaging.** Published tarballs no longer ship the compiled tests under `dist/**/__tests__` (about 400 files in core alone). `sfgraph-core` depends on the 1.6.0 models package (`workspace:*`, rewritten at publish) instead of `^1.1.0`. Every package now refuses `npm publish` (pnpm must rewrite `workspace:*`), and `pnpm preflight:publish` fails when the vendored embedding model is a Git LFS pointer or does not match `CHECKSUM.json`.

### Parser accuracy (pre-release)

These add edges the graph was missing, so impact, trace, field and dead-code answers cover more of an org. Existing graphs pick them up on the next ingest: the Apex, Aura and LWC salts moved and Flow has a new one, so `--delta` rebuilds instead of keeping old output.

- **Apex calls on objects are traced.** `svc.process()` on a typed variable, parameter or field, `new Service().run()`, same-class calls (`helper()`, `this.helper()`) and `super.method()` are now CALLS edges, in the format static calls use. A receiver whose type is unknown, a system type, a collection or another class's inner class emits nothing. (Before, only `ClassName.method()` was traced, so most real call traffic was missing.)
- **DML links to the object it changes.** `update accounts;`, `insert new Contact(...)`, `delete [SELECT … FROM Case]`, `Database.update(list)`, `upsert x Ext_Id__c` and `Trigger.new` now add an EXECUTES_DML edge to the object (`ops: [...]`), next to the existing `DML:<op>` edge. `delete [SELECT …]` used to emit no DML edge at all.
- **Apex names used as text.** `Label.X` / `System.Label.X` → REFERENCES_LABEL; `Type.forName('X')` → REFERENCES the class, so a class loaded only that way is no longer reported unused; `rec.get('F')` / `rec.put('F', v)` on an sObject-typed record → READS_FIELD / WRITES_FIELD; field tokens (`Account.Industry`, `Schema.SObjectType.Account.fields.Industry`) → REFERENCES the field.
- **SOQL `TYPEOF`** attributes each WHEN branch's fields to that branch's object and reads the polymorphic lookup (`Event.WhatId`). The bogus `Event.TYPEOF` field read is gone.
- **Platform events are traced end to end.** `EventBus.publish(...)`, Flow Create Records on an `__e` object, LWC `lightning/empApi` `subscribe('/event/X__e')`, Aura `<lightning:empApi>`, Apex triggers on `__e` objects and platform-event-triggered Flows now give PUBLISHES_EVENT / SUBSCRIBES_TO_EVENT. Every one of them points at `PlatformEvent:X__e`, so one event's publishers and subscribers meet on one node.
- **Lightning Message Service.** LWC `publish` / `subscribe` from `lightning/messageService` and Aura `<lightning:messageChannel>` link to `LightningMessageChannel:<name>`. Source-format projects now get message-channel nodes (`messageChannels/`), and the node name drops `__c` whether it came from a file or the org.
- **Flows.**
  - The bulk-update pattern (loop, set a field, add the record to a list, save the list) is now a WRITES_FIELD, not a read.
  - Related-record paths such as `{!$Record.Account.Region__c}` link to `Account.Region__c` and to the lookup field used to reach it (standard relationships and custom `__r` lookups; an unresolvable hop emits nothing).
  - `inputReference=$Record.Account` no longer reports a read of a field named `Account`; an update of a related record now shows the related fields it writes.
- **Visualforce.** `{!Account.Name}` on a `standardController` page, `$ObjectType.Account.fields.Name` and `$Label.X` now give field, object and label edges (input tags count as writes). `<c:MyComp>`, `<apex:include>`, `<apex:composition template>`, `$Page.X` and Apex `Page.X` now reference the component or page, so the dead-code audit no longer reports pages and components used only that way. Fields reached through a typed controller property (`{!acc.Industry}`) are not linked yet.
- **Aura server actions.** `component.get("c.method")` links the component to the controller's Apex method (the edge LWC `@salesforce/apex` imports get), so controller methods used only from Aura are no longer reported unused.
- **LWC fields named as text.** `'Account.Tier__c'` in `@wire` `fields` / `optionalFields`, `getFieldValue` / `getFieldDisplayValue`, and the fields `createRecord` / `updateRecord` save (as writes) are now linked, as are `lightning-record-form` field lists and the input / output fields inside record forms when the object is known statically.

### Ingest and query speed (pre-release)

Every change below leaves graph contents and tool output identical; equivalence tests compare each against the old path.

- **Normal syncs and `--delta` write about 2.5x faster.** Members are written in batches (up to 250, committed at least every 200 ms, write lock taken up front). A running MCP server or `sfgraph serve` now sees each member completely or not at all (before, it could see a member's nodes before its edges). A crash loses at most the open batch; `SFGRAPH_DISABLE_FASTPATH=1` turns batching off.
- Edge reconcile reads each member's existing edges once and updates unchanged edges per table (about 20% less time there).
- The dead-code pass after each ingest reads in batches: about 1.5x faster, so small `--delta` runs finish sooner.
- Ingests skip the Apex field-reference resolver when no node carries anything for it to resolve.
- `find_nodes` reads names only (about 4x faster on the test graph).
- Untyped edge lookups (`trace_upstream`, `trace_downstream` and other walks) run as one query over all edge tables instead of one per table: about 2x faster, same rows in the same order.

### Graph plus source skill (experimental)

- New skill `sf-graph-plus-source` (21 skills now): per-task recipes for using sfgraph results together with a few source reads. A small dev-only check showed no clear accuracy gain and more tokens, so treat it as experimental.

### Readable reports and tool fixes (cycle 3)

- **`export_sarif` now writes the SARIF file itself.** By default it writes `<data dir>/exports/<org>.sarif`, and it overwrites that file on each run. `out_path` picks another file inside the exports folder, and `SFGRAPH_EXPORTS_DIR` moves the folder. The report and the summary end with "saved to <file>". The SARIF `data.report` now carries the sfgraph package version as the tool version.
- **`export_sarif` text:** when `audits` is empty, the report says no checks were selected. The `includeTests` note only shows when the governor check ran, and the next-step line names only the tools whose checks ran (report text only; `data` is unchanged).
- **`SFGRAPH_TOOLS=core` serves a smaller tool list:** the 18 tools the benchmark covers. The ingest, snapshot, export and utility tools are left out. When a client calls a tool outside the list, the server names the setting. If the variable is unset, empty or unknown, the full list is served, and an unknown value prints one warning line.
- **`freshness_report` now scans Lightning web components (`LWC`)**, so `data.buckets` can hold LWC rows it did not hold before.
- **Diagrams are on by default.** `mermaid` now defaults to `true` on `trace_upstream`, `trace_downstream`, `explain_code`, `what_broke`, `wip_impact`, `analyze_field`, `impact_from_git_diff` and `cross_layer_flow_map`. Pass `mermaid: false` to leave the diagram out.
- **`cross_org_diff` matches `category` without regard to case** (`apexclass` finds `ApexClass`, and `All` means every category). When neither org has the category, the report says "Neither org has any <category>; check the name with find_nodes" instead of "No differences found". **`data` change:** in that case `data.unknownCategory` is `true`. Core's `diffOrgs` returns the matching labels as `resolvedCategory` and flags `unknownCategory`.
- **`point_in_time_diff` on a snapshot of another org** now says which org the snapshot was taken of, and compares nothing. Before, it reported the snapshot as "empty, taken before the first ingest", and every node as added. **`data` change:** this answer's `data` is `{ foreignSnapshots: [{ id, org }] }`.
- **Report text fixes** (`data` is unchanged):
  - A multi-line or `|`-holding query in the `governor_risk_check` evidence column stays in its table row.
  - Long or multi-line `find_similar` free text is shown as one line of at most 80 characters.
  - Merged piece lines with counts say "each". A number inside a name (`Handler2`) is not read as a count, so such lines no longer get a stray "each".
  - When the server shortens a long report, the "N more pieces" count includes every piece of a dropped merged line.
  - Diagram labels stay on one line, escape `#`, and are cut on whole characters.
  - `cross_org_diff` and `point_in_time_diff` diagram boxes get generated ids (`n0`, `n1`), so two names that differ only in non-ASCII letters no longer merge into one box.
- **`find_similar` (free text): a field that two or more of the top matches read or write is no longer listed last.** It is the data those matches share, so it is part of the same process. It is listed right after the later of those matches, and its line names them (`data.hits[].sharedBy`). Other fields, settings records and test code are still listed last.
- **Reports name a 4th caller or callee instead of writing "and 1 other"**, which took as much room as the name it hid. Five or more are still cut to 3 and "and N others". Every cut list now follows this rule, so no report says "and 1 more".
- **`find_similar` (free text) moves at most a quarter of `k` shared fields up** (at least 1), so fields shared by the top matches can no longer push code and automation matches out of the results. The other shared fields are listed last, as before.
- **`governor_risk_check` Technical details name at most 50 classes or triggers per list** (the test classes left out, and those past `limit`), then say how many more; on a large org these lists used to run to hundreds of names.
- **The presentation guide asks for only the pieces on the path in question, and for each piece's role once.** It no longer asks the reader to repeat the piece list, and it asks for every Salesforce or Vlocity term to be defined. The guide stays under 1,200 characters.
- **`find_similar`: the default `min_similarity` rises from 0.3 to 0.4.** On the benchmark's dev and dev2 cases, the weakest expected match scored just above 0.4 and every match between 0.3 and 0.4 was unrelated, so the new default hides that noise without losing an expected match. Pass `min_similarity: 0.3` to get the old results.
- **`cross_org_diff` hides managed-package and standard Salesforce items found in one org only**, and says how many (`data.hidden`). Set `include_managed: true` or `include_standard: true` to list them again. Items in both orgs with different source are always listed. When every difference is hidden, the report says so rather than "no differences".
- **`governor_risk_check` takes `min_severity`** (`high`, `medium` or `low`; default `medium`). Spots below it are left out and counted (`data.hiddenBelowSeverity`); `min_severity: "low"` lists the same spots as before. Technical details now always group the spots by class or trigger, with groups ordered by their highest-priority spot.
- **Apex: a top-level `enum` now gets its `modifiers`**, and the stub stored for Apex whose code the org does not show is marked `bodyUnavailable: true`. Before, a local enum looked like that stub and `cross_org_diff` hid it as a managed-package item. The Apex node hash salt moves to `apex-attrs:v6`, so the next ingest re-stores every Apex class node with the new attributes.
- **Apex: two more links to objects.** A dynamic query whose `FROM` is a variable, inside a block guarded by `if (v == 'Obj__c')` (or `v.equals('Obj__c')`), now reads its fields from that object. A describe of an object (`Schema.SObjectType.Obj__c…`, `Obj__c.SObjectType`) now gives a `REFERENCES` link to the object, marked `via: "describe"`. The Apex node hash salt moves to `apex-attrs:v8`, because such a query no longer counts in `dynamicSoqlFieldsSkipped`.
- **`cross_layer_flow_map`: a class reached through one method also lists the objects and fields its other methods read or write.** It still does not follow those methods' calls. This applies only when one of the class's methods is reached. It does not apply when only a constant or enum value of the class is read, or to the class of a method given as the entry. The list stops at 100 items, and the report says when it does.
- **`point_in_time_diff` remembers its last two diffs** (per org, snapshots and `limit`), so asking the same question again returns at once instead of re-reading the graph (about 1.7 s on a large org). The memory is dropped as soon as the graph file changes, so a new ingest or snapshot is never answered from old data. The first call is unchanged, and the output is identical.
- **Tool reports read more clearly** (report text only; `data` is unchanged):
  - The Picture draws one link per pair of boxes and names every kind of link between them ("tests, calls and refers to"), instead of one line per kind.
  - Apex `new Foo()` reads "creates a new" (and "created by"), not "is a record of".
  - Pieces of one kind that do the same thing share one line under What each piece does, which names every one of them.
  - A trace from a flow counts the links of the flow's versions as the flow's own, so a record-triggered flow is drawn linked to its object.
  - When the technical list counts Apex methods one by one while the In short counts their classes, the list says so and gives its own total (trace and `impact_from_git_diff`).
  - The `cross_layer_flow_map` path sentence counts standard fields apart.
  - `explain_code` on a trigger says when it runs ("It runs before `Case` records are created.").
  - `what_broke` counts changed records and records that rely on a change apart, and drops the empty "At risk" heading.
  - Plural product names keep their capital mid-sentence ("4 OmniScripts (guided screen flows)").
  - `governor_risk_check` lists its classes and triggers A to Z, in What each piece does and in Technical details (`limit` still keeps the highest-priority spots, and `data` keeps the documented order). It also names the test classes whose spots were left out, and, past `limit`, the classes and triggers none of whose spots are listed.
- **The presentation guide** (the server `instructions` and the `present_for_people` prompt) now also asks for counts that match the list, a mermaid diagram of at most 12 boxes, each piece's business purpose and what its code decides or writes (reading the code first when a result can show it), short forms such as SOQL spelled out, "steps away" rather than "hops", gaps stated in terms of the code rather than the steps taken, and no drafting notes.
- **`--rebuild` always keeps the newest backup that still holds snapshot history.** When copying the history into a rebuilt graph failed, the new backup had none; two such rebuilds in a row could delete the only backup that did. Other backups are still cut to the newest 2.
- **`--delta` rebuilds after a parser change even when sfgraph cannot read its own version.** Such a graph used to be stamped just "unknown", which hid parser changes, so unchanged files kept old parser output. That stamp now triggers one full rebuild, and the new stamp records the parser versions.
- **`find_similar` (free text) leaves out weak matches.** A field, object or settings record now needs a similarity of at least 0.45, and a match found by meaning only (not also by name) needs at least 0.85 of the closest match's score. Matches found by name are kept, and so is the closest match. The report says how many were left out (`data.cutByCutoff`), and `min_similarity: 0` keeps them all. A search from a piece (`qname`) is unchanged.
- **`find_similar` points out near-copies.** When two matches of the same kind have almost the same code (an estimated 80% or more of their 3-word runs in common), What each piece does lists the copy on its original's line ("1 near-copy (almost the same code): ..."), and the technical table marks it "near-copy of #N". Every match stays in `data.hits`; a copy gets `nearCopyOf`.
- **The `sf-graph-plus-source` skill adds a "complete the set, then verify each layer" checklist:** list each candidate with where it came from, confirm it layer by layer, compare your count with the count the tool states, and grep for names built in strings, which the graph can miss.
- **A query Apex builds at run time now links to the object it reads.** When a `Database.query` string names its object as plain text (`'SELECT Id FROM City_LOV__c'`), or the object is fixed by an `if (objectName == 'City_LOV__c')` check around it, the method now links to that object as a static `[SELECT ...]` does (`EXECUTES_SOQL`, marked `dynamic: true`). Traces from a lookup component now reach the objects it searches. A query whose object is only known at run time is still not guessed.
- **A custom field name passed as text now counts as a use of the field.** In a method such as `setFieldIfNull(acc, 'AMS_CSOA_Type__c', value)` or `rec.put('Tier__c', x)`, the text `'Tier__c'` now links to the field when exactly one record type the method declares (a parameter or variable such as `Account acc`) has that field. It shows in `analyze_field` as a read, marked `via: "field-name-literal"`. When none or more than one of those record types has the field, nothing is linked.
- **An LWC record form now links to the object it shows.** `<lightning-record-view-form object-api-name="Order">` (and the edit and plain record forms) now links the component to `CustomObject:Order`, so `trace_downstream` from the component lists the object. A name bound at run time (`{objectApiName}`) is not linked.
- **Image library security fix.** The embedding library's image dependency, `sharp`, is now held at 0.35.5 or later, which clears the three high advisories in `pnpm audit --prod` (libheif and librsvg). Embeddings are unchanged.
- **Apex code that only names a class or custom object as a type now links to it.** That covers variables, parameters, return types, loop variables, `Map<Id, Foo>`, casts and `instanceof`. Before, `explain_code` and impact checks missed classes that were never built with `new` or called. Child-record subqueries such as `(SELECT Status__c FROM Requests__r)` now link to the child object and its fields, found through the lookup field's relationship name. Re-ingest to pick this up; every Apex class is stored again once.

### Tool accuracy (readiness round)

These changes follow each tool's description and generic grammar rules (label, rel type, naming). They are not tuned to benchmark cases. The readiness report is `docs/superpowers/reports/2026-10-sfgraph-readiness-report.md`.

- **Component scoping for change tools.** `point_in_time_diff` and `what_broke` roll members up to their owning component (an ApexMethod to its ApexClass, a FlowVersion to its Flow). Record and config rows (custom metadata records, entity filters, picklists, manifests and similar) go into a separate `nonComponentChanges` bucket with its own heading, so they are never dropped silently. `what_broke` seeds dependents only from component changes, and reports untraced record/config seeds.
  - The split lives in one constant, `COMPONENT_LABELS`. **When a new metadata label gets a parser, add it there**; until then the label is treated as record/config.
- **`dead_code_audit` semantics.**
  - A reference from test code now counts as a reference.
  - Test classes with no inbound references are reported, flagged `isTest: true`.
  - Production components whose only references come from tests are listed separately as `referencedOnlyByTests`.
  - A custom metadata record naming an Apex class counts as a use.
- **`trace_downstream`, `cross_layer_flow_map`, `explain_code`.** Non-custom field rows carry `role: "standard-field"`. `ns.Type` targets with no node, where `ns` is a namespace learned from the graph, are reported as the pseudo kind `managed-package`.
- **`cross_layer_flow_map`** follows every cross-layer rel type. A reached method stays member-precise: it adds its owner class as a participant, but no longer expands the class's other methods.
- **`trace_upstream`** hops are member-precise by default. Callers of unrelated sibling methods are no longer counted.
- **`wip_impact`** uses component-level hops, as its description says ("every component that depends on a changed component"). It also seeds the dependents pass from removed components.
- **`impact_from_git_diff` / test-gap from git diff.** Seeds are member-level when the hunks identify the method. Every parsed type is mapped, renames are followed, and unmapped paths are listed. An ambiguous hunk, or an insertion at the end of a method, still seeds the whole class.
- **`governor_risk_check`** sorts by severity before applying its limit; it used to cut alphabetically. SOSL and dynamic SOQL inside loops are reported (dynamic queries on the regex parser path only).
- **`find_similar`** filters the keyword leg by label before its limit, so the filter no longer starves that leg. It collapses members to their component, never returns the focal's own component, and ranks test and record rows lower.
- **Test coverage** (`test_gap_intelligence_from_git_diff`, `wip_test_gap`) decides coverage and test-ness on the owning class, with one verdict per unit.
- **Apex parsing.**
  - Inline SOQL ends at its depth-0 bracket outside string literals, so bind expressions such as `:ids[0]` no longer cut a query short.
  - Dynamic SOQL WHERE / GROUP BY / ORDER BY fields are emitted when FROM is a literal. With a variable FROM they are counted as skipped. A variable FROM object is still not resolved.
  - A relationship as the last path segment reads its lookup field, or is skipped. A `<Seg>Id` relationship leaf resolves only to a lookup field.
  - Class-level SOQL and `Database.*` DML are parsed. `FeatureManagement` is a platform namespace.
- **Other parsers.**
  - ApexPage / ApexComponent controllers and extensions are read from filesystem input, quoted with single or double quotes.
  - Process Builder flows get their object from `processMetadataValues`.
  - `lightning-*` base tags are not `EMBEDS_LWC`.
  - Vlocity Set Values elements that name an Integration Procedure link to it.
- **MCP during a sync or rebuild.** A tool result now warns when a sync or rebuild of the org it read is running. It does not refuse, and direct handler calls get no warning.
- **Ingest robustness.**
  - A member whose content crashes parse workers repeatedly is quarantined, instead of being retried on every delta.
  - A delta on a graph whose member rows were written by a different sfgraph build now runs a full rebuild, with a message. Member hashes cover only file content, so after an upgrade a delta used to re-parse only the edited files and keep the old parsers' output for everything else. This matters because `start_ingest_job` defaults to `--delta`. The rows record the `sfgraph-core` version that wrote them plus a short hash of every parser hash salt (`core@1.6.0+<hash>`), so a parser change inside one version also triggers the rebuild. A graph stamped with the plain `core@1.6.0` rebuilds once.
  - That rebuild, and `ingest --rebuild`, keep the snapshot history: the snapshots are copied from the moved-away graph into the new one, so `point_in_time_diff` still sees them. Only the newest 2 rebuild backups of each org are kept in `<data dir>/backups/`; older ones are deleted.
  - `--only` and `--retry-skipped` are rejected with `--project`; a project ingest always reads the whole checkout.
  - A failed ingest setup closes the graph file it opened.
  - An aborted member stream is reported in the ingest result.
  - A resolver or dead-code failure during a delta is never recorded as a clean sync.
  - The DataRaptor relationship resolver never takes over an edge a parser owns.
- **Benchmark harness.** The layer-2 token cap now counts cache-creation and cache-read tokens (the old input+output figure is a separate column), so earlier layer-2 results are not directly comparable. Layer-2 agents are scoped to the corpus path.
  - The gate says PASS only when every required row is measured. A missing row makes it "incomplete". The holdout row is exempt on a dev round. When A1 answered but drew no diagram, that counts as a fail.
  - The quality aggregate reports judge coverage for each variant, category and pair, and lists pairs judged in one order only. When coverage is below 100%, the gate fails. A round judged before this change has no coverage data, so re-run `aggregate` on it before scoring.
  - The pairwise order now comes from the task and run alone, so a resume keeps the two orders opposite. The judging seed is kept in `quality/seed.json`.
  - Blinding drops narration about reading files the same way it drops narration about tools.
  - The jargon list catches single-word relationship constants such as CALLS, and no longer flags "edge case".
  - A resumed run re-runs answers that ended in an error or a timeout.
  - Run transcripts and MCP configs under `bench/results/` are ignored by git.

### Accuracy and safety fixes (audit)

- **`ingest --rebuild` on Windows while the graph is open** (by `sfgraph serve` or an MCP client) now fails with a clear message to stop those first, instead of a raw `EBUSY`/`EPERM`. Windows cannot rename or delete a file another process has open. Nothing is moved when it fails.
- **The vector store closes its database when the sqlite-vec extension fails to load**, instead of leaving the file open (and locked on Windows) behind the `E_VECTOR_EXTENSION` error.
- **Aura components** (filesystem and project ingests). `AuraComponent:<bundle>` nodes now have these edges:
  - `CONTROLLED_BY` to the Apex controller. A foreign namespace becomes `ApexClass:ns.Cls`.
  - `EMBEDS_AURA` and `EMBEDS_LWC` for `<c:name>`. These resolve against the bundles that exist; letter case is only the tiebreak.
  - `REFERENCES_LABEL` for `$Label.c.X`.

  Apex classes and LWCs used only from Aura are no longer reported as dead code. On a large Vlocity repo this adds 41 components and 58 edges. Not parsed yet: server actions (`c.method`), events, `extends`, and a regex literal right after `)` or `]` in controller JS.
- **Edge reconcile is case-insensitive.** A live edge is no longer deleted when only the case of its emitted target changes.
- **Snapshots are versioned (schema v14).** A snapshot stores only the rows that changed, so an unchanged graph adds none; this used to take 6-10 s and about 0.7 GB per snapshot. `point_in_time_diff` runs in SQL, where it used to take 22 s and 4.3 GB of RAM.
  - Diff output is ordered by key.
  - An unchanged node or edge keeps the `last_seen_at` of the snapshot that first recorded its current version.
  - A change to `last_seen_at` alone was never reported as a diff, so the diff sets are unchanged.
- **Long-lived readers see new data.** The label and edge-type caches reload when another connection commits, and read statements are cached; graph traversal used to prepare about 69 statements per BFS node.
- **MCP server during `ingest --rebuild`.** The server keeps answering from the previous complete graph and switches to the new file only once the rebuild completes. A failed rebuild is never adopted. A server *started* mid-rebuild still opens the partial file; that is a known limitation.
- **Locked database.** Opening a DB that needs a migration while an ingest holds the write lock now fails with a clear retry message, not a raw `database is locked`. `busy_timeout` is set on open.
- **A stale sync flag is ignored.** A killed ingest no longer leaves `sync_in_progress` set for readers, including the MCP analysis caches.
- **Ctrl-C with `SFGRAPH_DEBUG_INGEST=1`** now stops the ingest; the debug handler used to swallow the signal.

- **Dead code:**
  - `@isTest` classes are excluded.
  - A class referenced only by tests is reported with reason `referenced_only_by_tests`.
  - Method references keep their class alive.
  - `export_sarif` excludes tests by default (`includeTests`).
- **Org alias resolution** never shells out to the `sf` CLI by default. Opt in with `SFGRAPH_ALIAS_SF_FALLBACK=1`; the timeout is `SFGRAPH_ALIAS_RESOLVE_TIMEOUT_MS`. `list_orgs` reads the registry only.
- **Formula and relationship paths:**
  - `Owner.` / `CreatedBy.` / `LastModifiedBy.` / `$User.X.Y` resolve through the `…Id` lookup to User fields.
  - Formula second hops on self-lookups match the field by its relationship name.
- **Apex:**
  - Inner-class methods see the enclosing classes' static fields.
  - Resolved call edges are re-derived when the caller changes.
- **LWC record bindings** use static context. With no context they bind only when the field name is unique in the org; they never fan out.
- **Dangling-reference audit:**
  - Namespaces are learned only from `ns__Name__<suffix>` names.
  - Custom metadata types (`__mdt`) expect exactly the platform's standard and audit fields.
  - `SetupOwnerId` is expected only on known custom settings. CustomObject nodes now carry `customSettingsType`.
- **CustomTab** metadata has a parser, and `tabs/` folders are routed to it.
- **Live-org ingest no longer loses data silently.**
  - Before this fix, a Tooling `queryMore` that failed during a dropped connection ended the Apex drain without an error. One org graph lost 1,493 of its 1,738 local classes this way.
  - Transient errors are now retried with backoff (`SFGRAPH_LIVE_RETRY_*`). Anything still lost is recorded as a skip, which `--retry-skipped` re-runs. This applies to the Apex, LWC, Flow, security, integration, generic-metadata, custom-settings, OmniStudio and Vlocity sources.
  - A source that hangs, a failed metadata discovery, and a failed Vlocity or OmniStudio probe are now reported as skips instead of silently dropping members.
  - Members the org refuses to return are reported in their own group: "Unreadable (org refused; re-run with --retry-skipped to try again)".
    - A refusal counts as unreadable when the error is deterministic (for example `INVALID_CROSS_REFERENCE_KEY`), or when the same `UNKNOWN_EXCEPTION` repeats on 3 attempts.
    - These members are not auto-retried. `--retry-skipped` reads them again.
    - After 10 identical refusals, the first pass stops reading that type. A later successful read resumes it.
  - Settings members are read as `<name>Settings`. EntityDefinition object classification is read in prefix-split pages, so large orgs are no longer truncated.
  - The CLI exits as soon as the ingest finishes. Before, a leftover watchdog timer kept the process alive for minutes after the last line.
  - Live-org request throttling no longer inherits a cancelled source's stop signal.
- **A local ApexClass wins over a managed class of the same name**, and carries `shadowsManaged: true`.
- **Platform events** (`__e`) are kept by the live object extractor.

- Vlocity DataPack scanner: `Cards` string lists → VlocityCard, any `dataSource`/`Datasource` (object or string) → `classifyDataSource` (ApexRemote data sources now resolve to ApexClass/ApexMethod), `c:x` / `c__target=c:x` strings → `LWC:x` (CSS-like `-c:hover` excluded). Exact, unique name matches of string values to an IntegrationProcedure/DataRaptor/OmniScript become REFERENCES with `inferred: "name-match"` (post-ingest `resolveVlocityNameMatches`; never overrides an explicit edge). Orphan `*_Element_*.json` siblings are inlined into their OmniScript/IP.
- Apex (default regex parser): `new Foo(…)` → INSTANCE_OF and `Foo.CONST` / enum / inner-type use → REFERENCES to user Apex classes. Trigger bodies, constructors and field initializers now get static-call, constructor and static-member edges. Static-call arity counts string-literal arguments (`Foo.bar('x')` was recorded as `bar(0)`).
- Dynamic SOQL: SELECT string literals built by concatenation (and directly following `q +=`) with a literal FROM object yield READS_FIELD edges marked `dynamic: true`.
- LWC: compiled-OmniScript `_def.js` (OMNIDEF) yields IP/DR/remote/LWC/OS edges plus `REFERENCES OmniScript:<Type>_<SubType>_<Lang>`. `import 'c/x'` and `c__target` link LWC → LWC. Record-literal `X__c` keys bind to a field when its API name is unique in the org (`LWC_BINDS_FIELD`, `inferred`; post-ingest `resolveLwcFieldKeys`).
- Flow: READS_FIELD / WRITES_FIELD from `Flow:<name>` for record-element filters and assignments, `$Record`/`$Record__Prior`, typed variables, Get Records outputs and formulas. Screen components `c:x` → EMBEDS_LWC.
- FlexiPage: embedded custom components now point at `LWC:<name>` (previously a dangling `LightningComponentBundle:` label). Run `sfgraph ingest --rebuild` to drop the old edges.
- `dead_code_audit`: labels outside the scored set (e.g. DataRaptor) are computed live as zero-inbound nodes (label match is case-insensitive; confidence/freshness filters do not apply and the output says so) instead of reporting "no dead code detected".
- Dead code: a node is dead when it has zero real inbound references; freshness now only sets confidence (≤30 days low, 31–180 medium, >180 high) instead of hiding recently modified nodes. Cached and live paths share `scoreDeadCode` and return the same set. LWC bundle-to-own-component containment no longer counts as usage, LWC is scored, and a legacy cache with no current rows falls back to the live scan.
- `analyze_field`: the description says Flow field refs are tracked and that commented-out code and string-only mentions are excluded from the graph.
- DataRaptor field targets: Extract output rows (`Alias:Field`, nested `A:B:Field`) resolve through the step row's `InterfaceObjectName`; the DataPack `%vlocity_namespace%__` token is replaced with the Vlocity namespace detected from the source tree's object folders (stripped otherwise); `Rel__r.Field` paths are stored on the DataRaptor node (`drRelationshipPaths`) and resolved after merge through the lookup field's `referenceTo` (each hop's lookup field is emitted too; unknown or polymorphic targets emit nothing). `Formula`/`Configuration` pseudo pairs and `$Vlocity.*` tokens no longer become field targets. Disabled mapping rows (`IsDisabled: true`) are skipped. Filesystem CustomField nodes now carry `referenceTo` / `relationshipName`. Existing graphs: a plain re-ingest picks this up (the CustomField and DataRaptor node hashes carry a parser-version salt, so unchanged sources re-merge); a DataRaptor that now emits no edges at all keeps its old pseudo-target edges until `sfgraph ingest --rebuild`.
- Object folders with `fields/*.field-meta.xml` but no `<O>.object-meta.xml` now yield a stub CustomObject (`attributes.stub: true`) with its CustomField nodes and DEFINES_FIELD edges. `analyze_field` no longer stops at "field not found" when edges target the qname: it says the node is missing and lists the inbound edges (other rels under "Other inbound").
- Apex member-access field refs: a receiver resolves only to a declaration before the use, then to fields/properties (`T x { get; set; }` included) of its own enclosing class (constructor/initializer locals and other inner classes no longer leak; conflicting outer types are skipped). `Id` is no longer emitted from member access or constructors. AST mode no longer duplicates member-access READS_FIELD.
- Apex classes and triggers now emit READS_FIELD / WRITES_FIELD (`CustomField:<Object>.<Field>`, attribute `via: "member-access"`) for member access on SObject-typed locals, params, enhanced-for vars and class fields, `list[i]` / `.get()` elements, `Trigger.new[i]` / `Trigger.old[i]` / `Trigger.newMap.get()` / `Trigger.oldMap.get()` (trigger object), assignment LHS (write; `+=`/`++` also read) and `new Obj(F = v, ...)` constructors (write). The object comes from the declared type; untyped and `SObject` receivers are skipped. Comments and strings yield nothing. Duplicates of SOQL select-list READS_FIELD are not re-emitted. The AST extractor keeps the `__c` suffix on dotted field refs. The standard-SObject whitelist moved to `domain/standard-sobjects.ts`.
- Apex classes using the null-coalescing operator `??` no longer become ParseError nodes: code-level `??` is rewritten to the same-length `||` for grammar validation only (comments, strings and stored source are untouched). ParseError messages are now `line:column message` instead of `[object Object]`.
- Generic DataPack scanner: fields whose normalised name ends in `DRBundleName`/`BundleName` (DocumentTemplate DataExtract/Token DR, …) with a non-empty string produce REFERENCES edges to `DataRaptor:<value>`.
- Vlocity DataPack types without a dedicated parser (VlocityAction, …) now go through a generic reference scanner: OmniScript launch URLs (`OmniScriptType/<T>/OmniScriptSubType/<S>/OmniScriptLang/<L>` or the query form `OmniScriptType=<T>&…`, URL-decoded) become REFERENCES edges to `OmniScript:<T>_<S>_<L>`.
- VlocityCard parser: `dataSource` objects (any nesting, plus the top-level `Datasource` field) now yield VC_USES_DR (`value.bundle`), VC_CALLS_IP (`value.ipMethod`) and VC_INVOKES_REMOTE (`value.remoteClass`/`remoteMethod`, resolved to Apex by `resolveVlocityApex`).
- Vlocity parsers: any element whose propertySet has a `remoteClass` (Try Catch Block, Log Catch Block, …) now yields a remote ref, so `resolveVlocityApex` links it to Apex. References from inactive elements (`Active`/`IsActive` false, or under an inactive ancestor) are kept and tagged `inactive: true`; an edge is inactive only when every contributing element is inactive, and the flag carries onto the resolved ApexClass/ApexMethod edges.
- `trace_downstream`: containment is no longer a dependency. A reached CustomObject/CustomField/ValidationRule/RecordType/NamedCredential is a leaf (no DEFINES_FIELD, HAS_VALIDATION_RULE, HAS_RECORD_TYPE, CONTAINS, field→field READS_FIELD or DEPENDS_ON_FIELD expansion); new `include_structure: true` restores the old expansion. Reaching an ApexMethod now also reaches its ApexClass and the class's other methods at the same hop (class roll-up). Core `findDependencies` gains opt-in `leafStructure` / `rollupApexClass` options (default off, so `impact_from_git_diff` is unchanged). `trace_upstream` traversal is unchanged.
- `trace_downstream` / `trace_upstream` text output is now a lossless plain list: full qnames grouped by label with min hop and rel, a per-label count header, dangling endpoints marked `(no node)`, capped at 300 entries with an omitted count. New `labels` filter; mermaid only with `mermaid: true`. `data.reached` carries the same list.
- `analyze_field`: readers/writers now include every `*_READS_FIELD` / `*_WRITES_FIELD` rel (DataRaptor `DR_READS_FIELD` / `DR_WRITES_FIELD` were ignored), enumerated by suffix. Output is a plain list of full `<Label>:<Name> — REL`. GRANTS_FIELD_ACCESS sources are hidden unless `include_grants: true` (`data.grants_count` always set); mermaid only with `mermaid: true`. Description now lists every component kind.
- `dead_code_audit`: new `label` and `pattern` (name prefix or glob) filters; output is a plain list instead of a table, capped at `limit` with a narrowing hint. `find_nodes` default cap is 200 with a "N more, narrow with ..." line.
- `trace_downstream` roll-up: sibling methods reached by Apex class roll-up are collapsed under their class line (`ApexClass:C (+k methods via roll-up)`) so they cannot crowd other labels out of the 300-entry cap; core roll-up lists each class's siblings once.
- OmniScript/IntegrationProcedure nodes are now keyed `Type_SubType[_Language]` (was record Id). Existing graphs: run `sfgraph ingest --rebuild` once.

## 1.5.0 — case-insensitive qnames + hybrid search

Two features that subsume the unreleased 1.4.1 line (the audit hardening below
ships as part of 1.5.0). Packages bumped: core/server/cli/`sfgraph` → 1.5.0,
skills → 1.2.1. Two schema migrations run automatically on next open (existing
graphs are upgraded in place; `--rebuild` also works).

### Case-insensitive qnames (migration 9)

Salesforce API names are case-insensitive (`Account` == `account`), but qnames
were stored/looked-up case-sensitively, so a SOQL `from account` produced a
`CustomObject:account` edge that never matched the `CustomObject:Account` node —
dangling edges, duplicate rows, missed joins, case-sensitive lookups. Every
qname-keyed column now uses `COLLATE NOCASE`, so `=`, PK uniqueness, and JOINs
fold case while the original display string is preserved (no data rewrite).
Migration 9 upgrades existing tables (rewriting each table's own CREATE SQL,
collapsing case-duplicate rows); `find_nodes`/`explain_code`/`analyze_field` now
resolve regardless of the case queried. See `docs/design/case-sensitivity.md`.

### Hybrid search: FTS5 keyword leg + relevance floor + identifier word-split (migration 10)

`find_similar` now fuses two legs via Reciprocal Rank Fusion:

- **Vector leg** (MiniLM cosine KNN) with a new `min_similarity` floor (default
  0.3) so it returns the *relevant* matches up to k, not always k including
  irrelevant tail — and reports how many weaker ones were hidden.
- **Keyword leg**: a new FTS5 index (`_sfgraph_node_fts`) over each node's
  embed-text, queried with bm25. Gives exact-name recall the ANN leg misses, and
  answers even when the embedder/vector index is unavailable.
- **Identifier word-split**: `AccountController` → "account controller",
  `Customer_Tier__c` → "customer tier", folded into both the embedding input and
  the FTS body so word queries match camelCase/snake_case identifiers.
- **Label-filtered search** no longer starves (over-fetch then slice to k).

See `docs/design/hybrid-search.md`.

## 1.4.1 — post-1.4.0 audit hardening (two re-audit waves)

Driven by two independent re-audits of the 1.4.0 fix wave. The first found four
regressions the 1.4.0 changes themselves introduced; the second swept the
remaining correctness/cohesion backlog. Every fix below ships with a regression
test that would have caught it (the recurring lesson: the green suite covered
none of these). Packages bumped: core/server/cli/`sfgraph` → 1.4.1, skills → 1.2.1.

### Regressions introduced by 1.4.0 (fixed)

- **Edge reconcile no longer full-table-scans.** `reconcileSources` ran
  `SELECT * FROM <every edge table>` per parsed member (O(members×edges), and it
  read other orgs' rows) — now scoped to `WHERE org_id=? AND src_qname IN (…)`,
  chunked and index-served on the PK.
- **Reconcile no longer deletes MCD/foreign-pass edges.** It now skips edges
  carrying a provenance marker (`attributes.source` = mcd/reflection, or
  `attributes.resolvedBy` = arity), so the pre-fan-out MCD baseline's long-tail
  dependency edges survive a re-parse.
- **Constructors are no longer captured as phantom methods.** Making the method
  modifier optional (for implicit-private methods) let `public Foo(...) {`
  backtrack to a fake `ApexMethod:Foo.Foo`; `findMethods` now rejects a match
  whose return-type is a modifier or whose name equals the class name.
- **Incremental holds its watermark.** When incremental detects changed members
  it can't fetch yet, it no longer advances `last_synced_at` past them (which
  made two consecutive incrementals lose those changes permanently).

### Tool correctness

- **Governor detection is real.** `findGovernorRisks` read a `hasSoqlInLoop`
  attribute no parser ever set → empty SARIF and a fabricated "no risks
  detected" on the no-cache path. It now reads the real `EXECUTES_SOQL/DML`
  edges stamped `inLoop` by the Apex + trigger parsers. `governor_risk_check`
  also gained a `limit`.
- **dead_code_audit** no longer counts permission grants (`GRANTS_*`) or
  reflection-sourced references as "usage" (kept dead code alive).
- **snapshot_create** honors its `kind` argument (was hardcoded `is_auto=false`).
- **test_gap** no longer reports test methods/`@isTest` classes as coverage gaps.
- **deployment_manifest_gen** surfaces an `incomplete` block (diff truncated +
  dropped unmapped labels) instead of silently emitting a partial package.xml.

### Parser / ingest

- **SOQL subquery object** taken from the `FROM` at parenthesis depth 0 — a
  child subquery or `WHERE … IN (SELECT … FROM X)` no longer misattributes the
  query; the stored `query` is now the full bracketed text.
- **All named credentials** captured (the loop re-scanned the wrong string and
  dropped every credential after the first).
- **Braceless loops** (`for (…) doIt();`, `do x(); while(y);`) no longer bleed a
  loop range onto the next unrelated block → no false SOQL/DML-in-loop findings.
- **Incremental deletes resolve + cascade.** Obsolete members are keyed by the
  node label (LWC was a silent no-op under the raw member type); deleting a
  class/trigger cascades to its `CONTAINS_METHOD` children instead of orphaning
  them.
- **Cross-flavor hash churn fixed** — the `+canonical:` suffix no longer
  accumulates, so matched Vlocity/OmniStudio nodes stop reading as "modified"
  every sync.
- **Analysis tables purge stale rows** and repopulate in one transaction
  (also removes the per-node N+1 write storm).
- **start_ingest_job** dropped the bogus `--from-fs` command (the CLI has no
  such flag); live-org only.

### Embeddings / search

- **Unchanged nodes skip the model.** The content-hash is now checked BEFORE
  MiniLM runs (`VectorStore.getContentHash`), so an unchanged org no longer
  re-pays embedding inference every full sync — only the write was skipped before.
- **Descriptions are embedded.** Object/field `description` was extracted then
  dropped by the parser; it's now carried on the node and folded into the
  embedding. Apex/trigger/Flow **snippet source** is folded into the embed input
  too, so `find_similar` matches on what code does.
- **Label-filtered search no longer starves** — `searchNodes` over-fetches then
  slices to `k` (the label filter was applied after the KNN bound, often
  returning < k or zero).

### Skills

- Corrected the now-false "graph stores source only for Apex methods" wording in
  `sf-graph-router`, `sf-debug-root-cause`, `sf-debug-log-analysis`, and the
  `explain_code` description (triggers + Flows now store source).
- Fixed Mermaid claims: `sf-what-broke` embeds the diagram the tool emits;
  `sf-governor-risk-fix` / `sf-deployment-manifest` build their own from tool
  data (those tools return tables/XML, not diagrams).
- Added an **Evidence rule** ("say it only if something backs it") to all 20
  skills, and a CI contract test validating every SKILL.md `tools_used` against
  the live tool registry.

## skills 1.2.1

Shipped with 1.4.1 (skills versioned independently). The Evidence-rule guardrail
across all 20 skills, the source-storage + Mermaid wording corrections, and the
SKILL.md↔registry contract test. See the **1.4.1 — Skills** section above.

## skills 1.2.0

Shipped as part of the 1.4.0 release (the skills package is versioned independently). Adds the `sf-graph-router` start-here/grounding-first skill, `sf-debug-root-cause`, and `sf-debug-log-analysis`; grounding-first cross-links from the `sf-architect-*` design skills; and playbook corrections aligned with real tool behavior. See the **1.4.0 — Skills** section below for detail.

## 1.4.0 — real-org correctness: Vlocity/OmniStudio lineage, config values, tool & skill hardening

Driven by validating sfgraph against a large real Vlocity-CMT enterprise org (89k+ nodes). Every fix below was caught or confirmed by a real ingest, not just unit tests — several were "green tests, broken on a real org" seams. Packages bumped: core/server/cli/`sfgraph` → 1.4.0, skills → 1.2.0, web → 1.1.9.

### Ingest correctness (the "green tests, broken org" class)

- **Members no longer silently dropped.** `adaptParserInput` returned `null` for any metadata type outside a hardcoded switch, so ~250 generic-extractor types (Layout, CustomTab, Bot, GenAi…) were extracted, logged ✓, and never merged — leaving 59k+ grant edges dangling on nodes that were never created. Unknown types now route to their registered rule parser or an opaque node. Visible for months as `fan-out complete (963)` vs `complete members=503`.
- **Vlocity lineage now actually populates.** The runner emits `memberType: "DataRaptor"` but the rich parsers register as `"VlocityDataRaptor"`; dispatch fell through to the opaque parser, so a full ingest produced **zero** DataRaptor/IP/OmniScript lineage edges (only `VlocityCard` happened to align). Added the member→parser-type mapping + an end-to-end runner→dispatch→parser test. Confirmed on a large Vlocity org: `dr_reads_field` 131, `ip_calls_dr` 185, `os_uses_dr` 31.
- **DRMapItem children load by Name, not a non-existent FK.** The DataRaptor child query selected `Input/OutputFieldName__c` (absent on `DRMapItem__c`) and filtered on `DRBundleId__c` (also absent in `vlocity_cmt`). Both threw `INVALID_FIELD` → childless DataRaptors. Now selects the real mapping columns and correlates by `Name` (`linkBy`). Cleared the prior 8 DataRaptor skips.
- **OmniDataTransform field mappings** captured structurally from `OmniDataTransformItem` (SOQL child fetch) + the Metadata-API retrieve XML shape; SOQL/retrieve dedup so a component isn't ingested twice.
- **Apex paginates** (`queryMore`) — was capped at the first 200 of thousands of classes. **Rate-limiter deadlock fixed** (bottleneck@2.19.5 disarms `reservoirRefreshInterval` on any `updateSettings()`; replaced with a self-managed refill) — the cause of full-run hangs. **Full generic coverage** by default (opt-out `SFGRAPH_GENERIC_WHITELIST_ONLY=1`) + child types (ValidationRule/ListView on standard objects) dispatched.
- **Embeddings no longer silently zero.** `sharp`/`sqlite-vec` added to pnpm `onlyBuiltDependencies`; the embedder now warns loudly (once) on the zero-vector fallback instead of swallowing it.

### Config VALUES captured (config resolves to real values)

- **Custom Metadata records** carry their field `values` (endpoints, matching keys, toggles); **Custom Labels** carry `value`/`language` (the redundant singular `CustomLabel` path is suppressed so it can't clobber them); **Custom Settings** get a new `CustomSetting:<obj>` node holding their org-default/hierarchy rows, linked to the schema object. All three are **folded into node embeddings**, so `find_similar("endpoint for product push")` reaches the record holding it.

### Analysis & MCP tools — work on real data, denoised

- **`governor_risk_check`** detects SOQL/DML-in-loop from the graph (the Apex AST and the **default regex** parser both stamp `inLoop`) — was returning 0 on every live org because it scanned an Apex body that live ingest discards.
- **`analyze`/CLI now wires `analysisDb`** — the findings / dead-code / governor / test-coverage tables were never populated, so the analysis tools silently returned empty.
- **`trace_upstream`/`trace_downstream`** hide security-grant and reflection-inferred edges by default (a class granted to 100+ profiles no longer buries its real callers); `include_security` / `include_inferred` / `rel_types` to opt in.
- **`dead_code_audit`** summarizes by confidence/type with a capped list (was a multi-MB dump that blew the token budget). **`security_audit`** filters CMDT/system/audit fields from FLS gaps (was dominated by `__mdt` system-field noise). **Dangling-edge audit** classifies platform-builtin refs (standard tabs / standard-schema fields) separately from real gaps.

### Skills — cohesion, routing, and a debugging spine (skills 1.2.0)

- **`sf-graph-router`** — "start here": routes intent → the right skill+tool across dev/design/debug/quality, and enforces a **grounding-first** rule (query the org graph before generating/changing metadata — the antidote to hallucinated fields/classes).
- **`sf-debug-root-cause`** (symptom → graph cause) and **`sf-debug-log-analysis`** (parse an Apex debug log → ground in the graph) round out the debugging pillar.
- Grounding-first cross-links from the `sf-architect-*` design skills into the graph; playbooks aligned with real tool behavior; `explain_code` documents its method-level qname requirement.

### Tooling

- **`pnpm test:kit`** — one-command Tier-1 pre-publish gate (lint → typecheck → build → test → preflight pack/tarball scan) with a GO/NO-GO verdict, plus `TESTKIT.md` documenting the Tier-2 org-validation checklist.

## 1.3.0 — Phase 1.5: wedge isolation + ingest correctness

A real-org ingest no longer reports a metadata type as "skipped" because of a wedge in an unrelated source. Seven atomic commits closed a cascade failure that, in a baseline run against a Vlocity-CMT org, caused **37 metadata types** (including `security`, `vlocity`, `object`, `flow`, `lwc`, `layout`, `customMetadata`, GenAi types, ExperienceBundle, ConnectedApp, and SamlSsoConfig) to be silently skipped after a single LWC bundle wedged the pool for 440 seconds. Also closed a latent **graph-extinction risk** where the `--detect-deletions` sweep could wipe an entire label on a wedge-induced empty stream.

### Added

- **Wedge isolation (W1.5-01 + W1.5-02).** When the per-source watchdog (90 s first-yield, 5 min inactivity) fires, the source's pool slot is released so the next queued source runs. The wedged iterator continues in the background; late records are drained with `attributes.lateYield: true`. Background-wedge count capped at `SFGRAPH_MAX_BACKGROUND_WEDGES` (default 4); when exceeded, oldest entries are marked `stopWaiting: true` and skipped from the late-drain pass.
- **Stop-waiting semantics (W1.5-03).** New `StopWaitingError` sentinel. `withTimeout` / `soqlWithTimeout` / `scheduleQuery` accept an optional `stopSignal`. On flip: the race rejects with `StopWaitingError`, the local `setTimeout` is cleared, queued Bottleneck jobs are dropped before their callable runs. **Known limitation:** the underlying HTTP request continues until Node's socket idle timeout (~10 min) — jsforce 3.10.15 creates its `AbortController` internally and never exposes it. Worst-case memory leak: 4 wedges × ~1 MB ≈ 4 MB per ingest, garbage-collected at process exit.
- **LWC per-bundle parallelization (W1.5-04).** Replaced the serial for-loop in `extractors/lwc.ts` with a sliding window of 8 concurrent per-bundle `LightningComponentResource` Tooling SOQL calls. Yields as each bundle completes (order-independent). Tooling pool cap = 5 prevents oversubscription; Bottleneck queues the extra 3. One slow bundle no longer freezes the `lwc` source; the watchdog heartbeat stays fresh.
- **Detect-deletions drop-ratio guard (W1.5-07).** The `--detect-deletions` sweep at end of full-sync now refuses to wipe any label whose drop ratio exceeds `SFGRAPH_DETECT_DELETIONS_MAX_DROP_RATIO` (default 0.30), and unconditionally refuses when a label has prior nodes but zero touched (empty-stream case). Refused labels keep their `last_seen_at` so staleness reports still surface them. Emits `wedge:detect-deletions:refuse:label=X:reason=...` warning.
- **Sync-generation counter + MCP `_meta.staleness` (W1.5-08).** New columns on `_sfgraph_orgs`: `sync_generation INTEGER`, `sync_in_progress INTEGER`, `sync_started_at TEXT` (additive migration v8). Every MCP tool response now carries:
  ```ts
  _meta.staleness: { generation, in_progress, started_at, last_sync_at }
  ```
  Concurrent MCP clients can detect `in_progress: true` and warn the user that the graph is being rewritten. No global ingest transaction; per-resolver isolation preserved.
- **`sfgraph diagnose <orgId>` CLI subcommand (W1.5-05).** Runs an ingest with concurrency forced to 1, captures per-source timing + wedge events + capability probe results + detect-deletions refusals, and writes a structured JSON report to:
  - macOS: `~/Library/Application Support/sfgraph/diagnostics/<orgId>-<timestamp>.json`
  - Linux: `~/.local/share/sfgraph/diagnostics/<orgId>-<timestamp>.json`
  - Windows: `%APPDATA%\sfgraph\diagnostics\<orgId>-<timestamp>.json`

  Flags: `--output <path>`, `--max-duration <seconds>`, `--verbose`, `--keep-graph`. Defaults to a temporary graph DB so the user's main graph is untouched.
- **New environment variables.** `SFGRAPH_MAX_BACKGROUND_WEDGES` (4), `SFGRAPH_DETECT_DELETIONS_MAX_DROP_RATIO` (0.30), `SFGRAPH_WATCHDOG_FIRST_YIELD_MS` (90 000), `SFGRAPH_WATCHDOG_INACTIVITY_MS` (300 000), `SFGRAPH_LATE_DRAIN_BUDGET_MS` (60 000). All documented in the new "Environment variables" reference table in the README.
- **`docs/COVERAGE.md`** (new). Authoritative matrix of every metadata type sfgraph ingests, status (Full / Partial / Generic-Only / Unsupported), edges emitted, known limitations, and source file. Replaces the old narrative-style coverage page.

### Changed

- **README reconciled with shipped reality.** Corrected MCP tool count (was claimed "26", actual **28**). Added Reliability, Diagnostics, MCP staleness signal, Environment variables (36 vars documented, sorted alphabetically with type / default / purpose / since-version), Honest disclosures, and Coverage sections. Honest disclosures call out the four security types that are Generic-Only (`PermissionSetGroup`, `MutingPermissionSet`, `ProfileSessionSetting`, `ProfilePasswordPolicy`), the `SECURITY_PER_LABEL_CAP=5000` analysis truncation, the 80-of-327 generic whitelist, the LWC empty-bundle behavior change (see below), and the socket-leak limitation.
- **Warning surface format.** Warnings emitted into `LiveIngestResult.warnings: string[]` now use a namespaced colon-delimited convention: `wedge:<sourceLabel>:firstYield:90s:lastYieldedRecord=...`, `wedge:<sourceLabel>:inactivity:300s`, `wedge:<sourceLabel>:resolvedLate:atMs=N`, `wedge:cap:backgroundWedgeAborted:source=...`, `wedge:lwc:bundleFetchFailed:bundleId=...:bundleName=...:error=...`, `wedge:detect-deletions:refuse:label=L:reason=empty-stream|drop-ratio:...`. Forward-compatible with a future structured shape via a documented parse schema.

### Behavior changes (read before upgrading)

- **LWC empty-bundle nodes will disappear on re-ingest.** Prior versions yielded a stub `RawMember` with `files: {}` on per-bundle resource-fetch failure, creating empty `LightningComponentBundle` nodes in the graph. 1.3.0 emits a `wedge:lwc:bundleFetchFailed:...` warning and no record. Users upgrading from 1.2.x may see previously-recorded empty LWC bundles disappear from their graph on the next re-ingest. **This is correct** — those nodes were artifacts of a silent failure.
- **No public API changes.** All new options are optional with safe defaults; existing call sites of `liveIngest`, `bulkRetrieve`, `withTimeout`, `soqlWithTimeout`, `scheduleQuery`, and `graph.touchSync` keep their pre-1.3.0 contract.

### Tests

- **+59 new tests across the workspace.** Full suite: 807/807 passing.
  - Wedge isolation: 4 cases (`packages/core/src/extractors/live-org/__tests__/wedge-isolation.test.ts`)
  - Detect-deletions guard: 19 cases (`packages/core/src/ingest/__tests__/live-ingest.detect-deletions-guard.test.ts`)
  - LWC parallelization: 5 cases (`packages/core/src/extractors/live-org/extractors/__tests__/lwc.parallel.test.ts`)
  - Sync-generation: 11 cases (`packages/core/src/storage/__tests__/sync-generation.test.ts`)
  - MCP staleness surface: 5 cases (`packages/mcp-server/src/__tests__/staleness-surface.test.ts`)
  - Stop-waiting: 10 cases (`packages/core/src/extractors/live-org/__tests__/stop-waiting.test.ts`)
  - Diagnose CLI: 11 cases (`packages/cli/src/__tests__/diagnose.test.ts`)

### Versions

| Package | 1.2.x | 1.3.0 |
|---|---|---|
| `@ryanstark24/sfgraph-core`    | 1.2.0 | **1.3.0** |
| `@ryanstark24/sfgraph-cli`     | 1.2.1 | **1.3.0** |
| `@ryanstark24/sfgraph-server`  | 1.2.1 | **1.3.0** |
| `@ryanstark24/sfgraph`         | 1.2.1 | **1.3.0** |

Unchanged in this release: `-shared@1.1.3`, `-skills@1.1.4`, `-models@1.1.0`, `-web@1.1.8` (no source changes).

### Publish

Use `pnpm publish` (not `npm publish`) per the 1.2.1 release-hygiene note — required to rewrite `workspace:*` specifiers to concrete versions at pack time.

### Deferred to future phases

- **Bulk API 2.0 migration** for large SOQL paths — gated on profiling proof that parsing is CPU-bound. Tracked in `.planning/STATE.md` backlog.
- **Parallel `processOne` + buffered SQLite writes** — gated on profiling proof; speculative 3–5× throughput claim was rejected without per-record timing data.
- **First-class extractors for PermSetGroup / Muting / ProfileSessionSetting / ProfilePasswordPolicy** — currently Generic-Only; deferred to a future Security phase.
- **`SECURITY_PER_LABEL_CAP` removal** — analysis-layer cap stays at 5000; documented in `docs/COVERAGE.md`.
- **jsforce upgrade exposing `AbortController`** — required for true in-flight HTTP cancellation; tracked as backlog. Worst-case socket leak (4 MB per ingest) is the documented bound.

## 1.2.1 — packaging fix (re-publish of 1.2.0 for `-cli`, `-server`, `sfgraph`)

**No source changes.** This release exists only because `1.2.0` of three
packages (`@ryanstark24/sfgraph-cli`, `@ryanstark24/sfgraph-server`,
`@ryanstark24/sfgraph`) shipped to npm with **unresolved `workspace:*`
dep specifiers** that `npm install` rejects with
`EUNSUPPORTEDPROTOCOL: Unsupported URL Type "workspace:"`.

Root cause: pnpm's `workspace:*` protocol must be rewritten to a
concrete version at pack time. **`pnpm publish` does this; `npm publish`
does not.** The 1.2.0 release used `npm publish` for those three
packages by mistake (`-core@1.2.0` was packed via pnpm and is
fine — no change here).

Affected, now fixed:

| Package | 1.2.0 (broken) | 1.2.1 (fixed) |
|---|---|---|
| `@ryanstark24/sfgraph-cli`    | `workspace:*` in deps | concrete versions |
| `@ryanstark24/sfgraph-server` | `workspace:*` in deps | concrete versions |
| `@ryanstark24/sfgraph`        | `workspace:*` in deps | concrete versions |

Unchanged (1.2.0 was correct):

| Package | Version |
|---|---|
| `@ryanstark24/sfgraph-core` | 1.2.0 (kept) |
| `@ryanstark24/sfgraph-shared` | 1.1.3 |
| `@ryanstark24/sfgraph-skills` | 1.1.4 |
| `@ryanstark24/sfgraph-web` | 1.1.8 |

**Migration:** if you tried `npm i -g @ryanstark24/sfgraph@1.2.0` and got
the `EUNSUPPORTEDPROTOCOL` error, re-run with `@1.2.1`:

```bash
npm i -g @ryanstark24/sfgraph@1.2.1
```

The 1.2.0 broken versions have been deprecated on npm with a pointer to
1.2.1, so `@latest` resolution now skips them automatically.

**Publish hygiene going forward:** every release MUST use `pnpm publish`
(not `npm publish`) from within a pnpm workspace. Added to release docs.

## 1.2.0 — hardening + capability expansion

Eighteen feature commits across six work phases. Every change ships with
tests (core grew 389 → 474, +85 tests). All four new optional passes
default to **on**; see "Default-behavior change" below for the off-switch
filters consumers can use to recover the 1.1.8 precision-first behavior.

### Added — new MCP tools

- **`export_sarif`**. Emit every audit finding (governor risks, security
  gaps, dead code, dangling edges) as a single SARIF 2.1.0 report that
  round-trips into GitHub Code Scanning and the VS Code SARIF Viewer.
  Per-rule definitions come from a new `RULE_CATALOG` indexed by stable
  ruleId (`governor.soql-in-loop`, `security.fls-gap`, etc. — PMD-aligned
  vocabulary). Hand-rolled emitter; no `node-sarif-builder` dep.

- **`find_nodes`**. Glob-pattern node lookup (`ApexClass:*`,
  `CustomField:Account.*`, `Flow:{Lead,Account}_*`, `**:*Email*`). Uses
  `picomatch` with `.` as the path separator (not `/`) so qname-shaped
  globs work the way they read. Sub-millisecond on warm graph; capped at
  500 matches with `truncated: true` on overflow.

### Added — new CLI command

- **`sfgraph reset-elemid-map --org <alias> --yes`**. Clears the new
  service-id ↔ qname rename-stability map (see W3-05 below). Non-
  destructive — touches only the rename-detection lookup table, not
  nodes/edges/snapshots/vectors. Used as recovery hatch when the
  rename layer has produced incorrect inferences (e.g. serviceId
  collisions across managed packages with the same DeveloperName).

### Added — new typed edge relations

- **`USES_GLOBAL_VALUE_SET`** — CustomField (picklist) → GlobalValueSet.
  Synthesized from the field's `valueSet.valueSetName` describe column.
- **`DEPENDS_ON_FIELD`** — CustomField (dependent picklist) → controlling
  CustomField on the same object. Synthesized from
  `valueSet.controllingField`.

Total typed rel-types: **88 → 90**. Both gap-fills cover edge classes
Salesforce's `MetadataComponentDependency` SObject silently omits.

### Added — ingest result fields

- **`LiveIngestResult.warnings: string[]`**. Per-source skips collected
  during ingest (formerly only available in stdout). MCP consumers of
  `get_ingest_job` can now read "what got skipped and why" without
  parsing log lines.
- **`LiveIngestResult.overlap: { matched, diverged, empty, annotated }`**.
  OmniStudio overlap-detector summary.
- **`LiveIngestResult.reflectionEdges: number`**. Edges emitted by the
  reflection walker (zero when disabled).

### Added — post-merge passes (default on; opt-out flags noted)

- **OmniStudio overlap detector** (`disableOverlapDetect: true` to skip).
  Annotates every `CANONICAL_OF` pair (Vlocity DataRaptor ↔ Omni
  DataTransform, IntegrationProcedure ↔ OmniIntegrationProcedure,
  OmniScript ↔ OmniProcess, VlocityCard ↔ OmniUiCard) with
  `signaturesMatch: boolean` and `divergencePoints: string[]`.
  Signature = sorted multiset of `(relType, normalisedDstLabel)` across
  the node's outgoing edges with the four cross-flavour prefixes
  collapsed. Lets a migration audit tell a true duplicate (cleanup
  candidate) from a diverged implementation (manual reconciliation).

- **MCD baseline extractor** (`disableMcdBaseline: true` to skip).
  Queries `MetadataComponentDependency` for Layouts, FieldSets,
  EmailTemplates, CustomTabs, Groups, and Queues with Id-range
  pagination around Salesforce's documented 2000-row LIMIT/OFFSET cap.
  Edges tagged `attributes.source: 'mcd'`; coexist with parsed edges
  via separate rel-type tables. Includes Happy-Soup-equivalent
  `isDynamicReference` heuristic (`id == name` → `dynamic: true`).

- **OmniStudio retrieve()** (`disableOmnistudioRetrieve: true` to skip).
  Metadata API `retrieve()` for `OmniUiCard`,
  `OmniIntegrationProcedure`, `OmniDataTransform` alongside the
  existing SOQL path. Yields `RawMember` records with full design-time
  XML envelopes that the SOQL `PropertySet` JSON path can't reach.
  Auto-skips at ≥90% Metadata API quota utilisation
  (`Sforce-Limit-Info` header). Uses `jszip` for zip extraction.

- **Reflection-based generic walker** (`disableReflectionWalker: true`
  to skip). Walks every node's attributes for string values matching
  an existing qname's bare name; emits low-confidence `REFERENCES`
  edges tagged `attributes.source: 'reflection'`. Catches dependency
  references buried in undocumented blob schemas (OmniStudio
  PropertySet, Vlocity Definition, etc.). Self-references, reserved
  words, whitespace strings, and short strings (<4 chars) filtered;
  ambiguous matches across labels tagged `ambiguous: true`. Per-source
  cap of 200 edges (configurable).

### Added — provenance on every edge

- **`EdgeFact` attributes now carry `sourceUri`, `line`, `column`**
  automatically. `makeEdge` mirrors `makeNode`: threads
  `ParseContext.sourceUri` (and optional AST `loc`) onto every emitted
  edge. All 104 `makeEdge` call sites across parsers picked this up
  for free.

### Added — LWC directive handling

- **`lwc:if / lwc:elseif / lwc:else / lwc:for:each`** (and legacy
  `if:true / if:false / for:each / iterator:each`) directive
  attributes are now harvested by the HTML visitor. Bindings are
  emitted as `LWC_BINDS_PROPERTY` edges with `attributes.directive`
  set so consumers can distinguish conditional-rendering bindings
  from regular property reads. `for:each` records the `for:item`
  alias for future child-binding resolution.

### Added — Apex regex-mode arity counting

- The regex-mode Apex parser now counts call-site arguments with a
  balanced-paren scan (handles nested calls, string literals,
  line/block comments). Emits precise dst arities
  (`ApexMethod:Util.doWork(2)`) tagged
  `resolvedBy: 'regex-arg-count'`, matching what AST mode already
  produced. Falls back to `(?)` + `unresolvedArity: true` only when
  the counter can't determine arity — preserves the existing arity-
  resolver's overload fan-out for genuine unknowns.

### Added — IS_TEST attribute

- `attributes.isTest: boolean` now appears on every Apex method node
  derived from the `@isTest` / `@TestSetup` annotation (or `@isTest`
  on the enclosing class with the method static). The label
  (`TestMethod` vs `ApexMethod`) already encoded this; now the
  attribute lets consumers filter uniformly without knowing both
  labels.

### Added — service-id rename stability

- New SQLite table `_sfgraph_service_ids` (migration v7) with
  composite PK `(org_id, service_id)`. Three storage helpers in
  `storage/sqlite/rename-stability.ts`:
  `lookupServiceId(db, orgId, serviceId)`,
  `recordServiceId(db, orgId, serviceId, qname, label)`, and
  `rewriteEdgesForRename(db, orgId, oldQname, newQname)`. When a
  metadata component's Salesforce Id is unchanged but its
  `fullName` changes (rename), the rewriter migrates every edge
  (both directions) from the old qname to the new one in a single
  transaction — replacing the delete+add pattern that silently
  broke the call graph until the next full sync.

- **Mechanism shipped, ingest-time wiring deferred.** Extractor
  integration (calling `recordServiceId` at emit time, triggering
  rewrites in `mergeNodes`) is a follow-up that benefits from
  incremental rollout against real-org data. The reset CLI command
  exists today so any incorrect inferences can be cleared
  non-destructively.

### Added — SOQL infrastructure

- **`runSoqlInRebatchable`** in `extractors/live-org/rate-limit.ts`
  pre-splits oversized ID sets and recursively halves on HTTP 414/
  431 (URI Too Long / Request Header Fields Too Large) errors.
  Bounded by `maxDepth` (default 6); non-rebatchable errors pass
  through to caller's failSoft. Used by the MCD baseline; available
  to future extractors.

- **`readMetadataBatchAdaptive`** now pre-chunks to the
  Metadata-API per-call cap (`METADATA_READ_BATCH_SIZE = 10`) before
  any bisection. Configurable via `SFGRAPH_METADATA_READ_CHUNK_SIZE`
  (clamped ≤10 — the SOAP-side cap). Bisection only fires on
  legitimate errors now.

### Added — pre-PMD-aligned finding catalog

- `analyze/findings.ts` defines the canonical `Finding` type, the
  `RuleDescriptor` shape (name / shortDescription / fullDescription /
  defaultLevel / helpUri — mirrors PMD), and `RULE_CATALOG` indexing
  every rule sfgraph emits. Adapters
  (`governorRisksToFindings`, `securityAuditToFindings`,
  `deadCodeToFindings`, `danglingEdgesToFindings`,
  `collectFindings`) convert each audit's native shape into
  `Finding[]` for downstream SARIF / IDE / CI consumption.

### Fixed — class-level @isTest detection (latent bug)

- `extractClassHeader` was parsing class-level annotations from an
  empty slice (the regex consumed annotations via its leading
  `(?:@[\w()=,'"\s.]+\s+)*` group; the code looked for them in
  `src.slice(0, headerStart)` which was empty). Every `@isTest`
  class had been reporting `isTest: false` on its node, silently
  disabling the `IS_TEST_FOR` edge emission gated on
  `header.isTest`. Fix wakes up the dormant edges — visible in the
  regenerated `AccountControllerTest` golden showing
  `IS_TEST_FOR` edges to `AccountController` and `System`.

### Fixed — silent Vlocity failures

- The three `catch {}` blocks in `extractors/live-org/vlocity/
  runner.ts` (per-type query failure, child-fetch failure) now
  route through an `onError(label, err)` callback wired to
  `bulkRetrieve`'s existing `skipReport`. Schema drift (e.g.
  `DRBundleId__c` removed in newer `vlocity_cmt` versions) and
  "type genuinely absent" now produce distinguishable telemetry
  on `LiveIngestResult.warnings`.

### Default-behavior change — breadth over precision

The four new post-merge passes (overlap detector, MCD baseline,
OmniStudio retrieve, reflection walker) ship on by default. Two of
them — overlap detector and reflection walker — were flagged in
Pitfalls research as "false-positive recovery cost is high"; we
ship them on regardless because the breadth they add to migration
audits and OmniStudio coverage outweighs the cost of an occasional
false positive.

**Recovering 1.1.8-equivalent precision** on any of the four:

```ts
// At ingest time — disable specific passes
liveIngest({
  ...,
  disableOverlapDetect: true,        // skip CANONICAL_OF annotations
  disableMcdBaseline: true,           // skip MCD long-tail edges
  disableOmnistudioRetrieve: true,    // skip Metadata API retrieve()
  disableReflectionWalker: true,      // skip pattern-match REFERENCES
})

// At query time — filter on edge attributes
edges.filter((e) => e.attributes.source !== 'reflection');  // parsed-only
edges.filter((e) => e.attributes.source !== 'mcd');         // skip MCD
edges.filter(                                                 // skip overlap-flagged divergences
  (e) => !(e.relType === 'CANONICAL_OF' && e.attributes.signaturesMatch === false),
);
```

### Schema migration — v7 (auto-applied)

`MigrationRunner` adds `_sfgraph_service_ids` on next ingest. Single
`CREATE TABLE` + index; no data migration. Backup of the prior
schema taken automatically before the migration runs (default
retention: 5 backups under `<data-dir>/.sfgraph-backups/`). Safe to
roll back by replacing the live DB with a backup file.

### Internal — new dependencies

- `jszip@^3.10.1` (runtime — for OmniStudio retrieve() zip parsing)
- `picomatch@^4.0.4` (runtime — for find_nodes glob matching)
- `@types/picomatch@^4.0.0` (devDependency)

All three were already transitively available via `@salesforce/core`;
now pinned as direct deps.

### Internal — README + docs corrected

`docs/DATA_LOCATIONS.md`, `docs/ARCHITECTURE.md`, `docs/PRIVACY.md`,
`docs/DESIGN.md`, `docs/TROUBLESHOOTING.md`, `docs/CLI.md`, and the
top-level README all corrected to reflect the actual platform-
specific storage paths (`~/Library/Application Support/sfgraph/` on
macOS, `~/.local/share/sfgraph/` on Linux, `%APPDATA%\sfgraph\` on
Windows — resolved via the `env-paths` library) and the real env
var inventory (`SFGRAPH_DATA_DIR` / `_CONFIG_DIR` / `_CACHE_DIR` /
`_LOG_DIR` / `_TEMP_DIR`, not the non-existent `SFGRAPH_HOME`). Rel-
type count updated to **90**.

## Unreleased — known parser limitations (file as follow-ups)

- **DataRaptor / OmniDataTransform field-reference regex** doesn't match
  the colon-separated path format Salesforce uses in real DRMapItem /
  OmniDataTransformItem records (`Step:Field`, `Object:Field`). The
  parsers' `extractFieldRefs()` uses a `/\bObject\.Field\b/` regex
  matching dot-separated paths only — which exist in some Vlocity
  legacy DataPacks but not in modern on-core or namespaced DRs. Effect:
  `DR_READS_FIELD`, `DR_WRITES_FIELD`, and `OMNI_USES_DATA_TRANSFORM`
  edges are silently missing on most real Vlocity-CMT and OmniStudio-on-
  Core orgs. Documented by 0-edge golden tests in
  `packages/core/src/parsers/__tests__/{vlocity,omnistudio}.golden.test.ts`.
  Fix requires walking the JSON structure looking for the structured
  `InputObjectName + InputFieldName` (on-core) / `InterfaceObjectName +
  InterfaceFieldAPIName` (Vlocity) pairs rather than regex-matching the
  flattened JSON string. ~30-50 LOC per parser. Help wanted.

## 1.1.8 — follow_up_tools wire-up, parser bug fixes, dead-code cleanup

### Fixed

- **Parser walk() false-positives**. Five parsers (vlocity/integration-
  procedure, vlocity/omni-script, vlocity/vlocity-card, omnistudio/process,
  omnistudio/integration-procedure, omnistudio/ui-card) previously used
  the parent JSON KEY as a fallback "type" when the visited object had
  no `Type` property. PropertySet blobs contain nested objects under
  keys like `remoteOptions` — each one false-positive matched
  `type.includes("remote")` and emitted phantom `IP_INVOKES_REMOTE →
  Remote:unknown` edges. Eliminated 27 false-positive edges across the
  three real-data golden fixtures.

- **`IP_CALLS_IP` edge type never emitted**. The Vlocity IntegrationProcedure
  parser checked `type.includes("integrationprocedure")` but real elements
  have `Type: "Integration Procedure Action"` (with spaces). Normalized
  type strings now strip non-alphanumerics before substring checks.
  Also enables the parallel `"DataRaptor Post Action"` → DataRaptor
  edge match in OmniProcess.

- **OmniProcess field-name fallback**. After the routing fix above,
  OmniProcess parser also needed to accept Vlocity-flavoured
  `dataRaptorBundleName` and `bundle` PropertySet keys alongside the
  on-core `dataTransformName` — real Vlocity-exported metadata can
  appear with either depending on the source tooling.

### Added

- **`follow_up_tools` populated on all 22 affected tools** (was 1/26).
  Maps each tool's natural next-steps (e.g. `analyze_field` →
  `trace_upstream`, `trace_downstream`, `security_audit`,
  `find_similar`). MCP clients that consume the `_meta.follow_up_tools`
  field can now auto-suggest the next action.

- **Tests for 1.1.5 / 1.1.6 features**: `embedTexts` / `embedSingle`
  contract tests (~5), liveness-probe tests with mocked conn (~5),
  `find_similar` tests with stub VectorStore (~6). Closes the
  "shipped without coverage" gap in the audit.

- **Golden parser tests** for all 4 Vlocity DataPack types and 3
  OmniStudio on-Core types. Closes the 6 originally-skipped tests
  (down from 6 to 0).

### Removed

- 5 dead exports across `core` (`vlocityFallback`, `findTestsFor`,
  `rethrowAsIngestError`, `stripNamespace`, `fieldRefEdge`). Internal-
  only, zero importers; cleaned for clarity.

### Docs

- Full env-var reference in `docs/TROUBLESHOOTING.md` covering paths,
  ingest tuning, coverage knobs, embedding overrides, and parser
  internals (13 previously-undocumented vars surfaced).

## 1.1.3 — edge resolution, Apex AST, dangling-edge audit

### Added

- **Apex AST extractor** (`packages/core/src/parsers/apex/ast-extractor.ts`) —
  full AST walk over `apex-parser` output: class/method/property
  declarations, SOQL/SOSL queries, DML statements, method invocations,
  field access, type references. Replaces the prior regex-driven
  approximation with structured edges and resolves the long tail of
  false-negative impact-trace misses.
- **Apex arity resolver** (`arity-resolver.ts`) — disambiguates overloaded
  Apex methods by (name, arg count, arg-type signature) so cross-class
  call edges land on the right target instead of fanning out across every
  overload.
- **Flow invocable-action resolver** (`invocable-resolver.ts`) — resolves
  `Flow → invocable Apex method` and `Flow → subflow` edges that the
  flow parser used to drop on the floor.
- **LWC binding extractor** — HTML visitor now harvests `@wire`,
  `lwc:if/elseif/else`, template event handlers, and slot bindings; JS
  visitor follows them through to the Apex method they ultimately call.
- **`sfgraph audit` command** (`packages/cli/src/commands/audit.ts`) —
  graph-completeness audit that surfaces dangling edges (edges pointing
  at non-existent nodes), unresolved Apex calls, and orphan invocable
  references. Catches silent extraction regressions before they reach
  consumers.
- **Edge-resolution post-passes** in `liveIngest` — second-pass resolver
  fires after every source completes, re-walking unresolved Apex
  invocations / Flow invocables / LWC bindings now that the full node
  graph is populated. Fixes the prior ordering problem where edges
  emitted by an early extractor had nothing to bind to.

### Changed

- **Skill descriptions tightened for unambiguous routing** — 7 SF
  skills had overlapping triggers that made the host LLM coin-flip
  between them:
  - `sf-explain-code` now scoped to Salesforce code only; cross-refs
    `sf-cross-layer-trace` / `sf-schema-overview` for broader scope.
  - `sf-cross-layer-trace` dropped its "proactively volunteer on every
    explain-style question" override and the `explain this LWC` /
    `explain this component` triggers that double-fired with
    `sf-explain-code`. Now offered as an opt-in follow-up.
  - `sf-cross-org-diff` / `sf-what-broke` / `sf-snapshot-compare` no
    longer all trigger on bare "what changed" — each now requires the
    user to name two orgs, name a deploy, or name a snapshot
    respectively, with explicit "use X instead when…" pointers.
  - `sf-impact-from-diff` (committed git history) vs `sf-wip-impact`
    (uncommitted working tree) now state their scope in caps so the
    LLM can't pick the wrong one for "what would this change do."

### Fixed

- **CodeRabbit review feedback on edge-resolution PR** (commit `9ce141e`).
- **Per-call timeouts on every `conn.*` invocation** — every jsforce
  call (`describe`, `query`, `bulkRetrieve`, `metadata.list`,
  `metadata.read`, `tooling.*`) now wraps in a per-call timeout so a
  single hung Salesforce call cannot wedge the ingest. Previously only
  some extractors had this.
- **Vlocity parallel refactor** — Vlocity extractor was serialising
  every datapack-type query; now fans out across types through the
  shared rate-limit pool, matching the rest of the extractor suite.

## 1.1.2 — per-call timeouts, Vlocity parallelism, auto-retry

### Added

- **Auto-retry transient skips when >10 sources skipped** (commit
  `52c5e84`) — when a debug-mode ingest finishes with more than 10
  fail-soft skips, the orchestrator now reruns `--retry-skipped`
  automatically once before reporting. Recovers cleanly from transient
  rate-limit storms that previously required a manual second pass.

### Fixed

- **Per-call timeouts on every `conn.*`** — see 1.1.3 entry; this
  release shipped the first half of the rollout (commit `4da3edb`).
- **Vlocity parallel refactor** — same commit; restored intra-extractor
  parallelism.
- **Publish must go via `pnpm`** (commit `acddbff`) — version-bump
  commit documenting that `npm publish` from inside the workspace
  resolves wrong dependency tree; only `pnpm publish --filter
  @ryanstark24/sfgraph` produces a correct tarball.

## 1.1.1 — README in tarball

### Fixed

- **`README.md` missing from `@ryanstark24/sfgraph` tarball** (commit
  `0ca9c30`) — npm page rendered blank because the published package
  had no README at root. `prepack` / `postpack` scripts now copy the
  monorepo root README into the package on pack and remove it after,
  so the published tarball ships a README without committing a
  duplicate file.

## 1.1.0 — visualiser, ingest hardening, MCP surface fixes

### Fixed

- **Silent process exit during ingest** — the event loop could drain
  mid-run on managed-package-heavy orgs, killing the process with no
  error and no completion log. A keep-alive timer now anchors the loop
  for the lifetime of the ingest.
- **Mass data-wipe risk in `detect-deletions`** — when `bulkRetrieve`
  aborted mid-stream, the deletion pass treated the partial result set
  as authoritative and removed every qname not in it. Now bails out
  unless every source completed cleanly.
- **Signal-handler leak on multi-org ingest in debug mode** — each
  org registered its own SIGINT/SIGTERM handler; running `--all` on a
  large fleet hit Node's MaxListenersExceededWarning. Handlers are now
  registered once per process.
- **MCP server hang on SIGINT** — `shutdown.ts` now force-exits after
  the watchdog timeout rather than waiting forever on stuck handles.
- **EmbeddingQueue concurrent flush race** — two flushes could
  overlap and double-emit vectors for the same node-hash; the flush
  loop is now serialised.
- **Stale `@sfgraph/*` package names in `.changeset/`** — refer to
  current `@ryanstark24/sfgraph-*` names.
- **better-sqlite3 binding auto-rebuilds on Node ABI mismatch** —
  preflight in `apps/sfgraph/bin/sfgraph.mjs` compiles from source on
  ABI mismatch (~20 s first run, instant after).
- **Object-phase chunk barrier replaced with sliding window** — the
  describe fan-out used to wave-bound at chunk boundaries (every
  describe in the chunk had to finish before the next chunk started),
  which serialised slow managed-package SObjects. Replaced with a
  sliding window: 40–60 % faster on managed-package-heavy orgs.

### Changed

- **`start_ingest_job` no longer enqueues** — the MCP server has no
  in-process ingest worker. The tool now returns
  `{ executed: false, run_this_command: "sfgraph ingest --org <alias>" }`
  for the user to run in a shell.
- **`analyze_field` validates inputs** — `object` and `field` must
  match `/^[A-Za-z][A-Za-z0-9_]*(?:__[a-zA-Z])?$/`. Malformed inputs
  are rejected before any graph query.
- **`cross_layer_flow_map` BFS uses a per-node cap (100)** — response
  includes `data.truncated: boolean`; markdown gains a `_truncated_`
  marker when the cap is hit.
- **Source-iterator merge is sliding-window** — replaced wave-bounded
  merger with a sliding window in `bulk-retrieve.ts` (default
  concurrency 12, override `SFGRAPH_SOURCE_CONCURRENCY`).

### Added

- **`sfgraph serve` + `packages/web`** — local 3D web visualiser at
  `http://localhost:7777`. Obsidian-style force-graph with Trace /
  Overview / Schema tabs, `L` / `F` / `Esc` shortcuts, "Render entire
  org" button against `/api/full`. Loopback only by default;
  `--i-understand-public-bind` to expose. EADDRINUSE auto-recovers by
  killing the stale process holding the port.
- **Per-call timeouts on metadata.list / metadata.read** in
  `security.ts`, `flow.ts`, `integration.ts`, and `generic-metadata.ts`
  extractors. A single hung Metadata API call no longer wedges the
  whole ingest.
- **Source-level inactivity safety net in `failSoft`** — sources that
  stop emitting without erroring are now caught and surfaced.
- **WAL checkpoint hygiene during ingest** — periodic
  `wal_checkpoint(TRUNCATE)` keeps the journal bounded on long runs.

## 1.0.2 — graph completeness + ingest performance + macOS stability

### Graph completeness (silent-data-loss fixes)

- **`CustomObject` parser inline-fields path** — live-org ingest builds
  CustomObject XML with **inline `<fields>` elements** sourced from
  `conn.sobject(name).describe()`. The parser previously only handled
  the source-tree layout (separate `*.field-meta.xml` files via
  `input.fields`), so every SObject ingested from a live org produced a
  parent node with **zero CustomField children and zero edges**. Parser
  now walks the inline array and emits `CustomField:<obj>.<field>`
  nodes, `DEFINES_FIELD` edges, and `REFERENCES_OBJECT` edges for every
  `referenceTo` target on the field (lookups, master-detail, polymorphic
  owners). `trace_downstream` on standard objects (Account, Contact,
  Opportunity, …) now returns the full schema neighbourhood.
- **OmniStudio element graph** — `omnistudio.ts` extractor previously
  queried only `SELECT Id, Name, OmniProcessType FROM OmniProcess`, but
  parsers walked `metadata.elements[].propertySet` looking for
  `dataTransformName` / `integrationProcedureKey` / `cardName`. None
  existed on the parent row. New second-pass batches
  `OmniProcessElement` per parent and JSON-parses each row's
  `PropertySet`. Parsers now emit `OMNI_CALLS_DATA_TRANSFORM` /
  `OMNI_EMBEDS_UI_CARD` / `OMNI_CALLS_INTEGRATION_PROCEDURE` /
  `OMNI_INVOKES_REMOTE` edges.
- **Vlocity datapack content** — the vendored `vlocity_build`
  `QueryDefinitions.yaml` selects only `Id, Name, GlobalKey`; never the
  long-text blobs (`Content__c`, `PropertySet__c`, `Definition__c`)
  where the datapack body lives. SOQL is now enriched per-type with
  those columns, namespace-prefixed keys are normalised
  (`vlocity_cmt__Type__c` → `Type`), blobs are JSON-parsed server-side,
  and a second-pass child fetch runs against `Element__c` /
  `DRMapItem__c` for OmniScript / IntegrationProcedure / DataRaptor.
  Parser walks now emit `IP_CALLS_DR` / `OS_USES_DR` / `DR_READS_FIELD` /
  `DR_WRITES_FIELD` / `VC_USES_DR` / `EMBEDS_VC` edges; the Vlocity
  surface was previously a graph of disconnected nodes.
- **Apex `apiVersion` from live ingest** — `ApexClass` / `ApexTrigger`
  Tooling SOQL now selects `ApiVersion` + `Status`. Extractor wraps
  body in a `{body, metaXml}` JSON envelope; adapter unwraps and
  forwards a synthesised `<apiVersion>` meta XML to the parser. Live-
  ingested Apex nodes used to have `apiVersion: null` while filesystem-
  ingested ones had the real value.

### Ingest performance (3–5× on metadata-heavy orgs)

- **Default Metadata pool 3 → 5** — Salesforce Metadata API tolerates
  5–10 concurrent read calls comfortably; 3 left perf on the table.
- **Three new CLI flags / env vars** for pool sizing:
  `--tooling-pool <n>` / `SFGRAPH_TOOLING_POOL`,
  `--metadata-pool <n>` / `SFGRAPH_METADATA_POOL`,
  `--data-pool <n>` / `SFGRAPH_DATA_POOL`. CLI flags win over env vars.
  `configureDefaultPools()` live-mutates the Bottleneck singletons via
  `updateSettings`.
- **Parallel inter-extractor drain** — `mergeAsyncIterablesParallel`
  advances every source iterator concurrently via `Promise.race`.
  Previously serial: while Security ground through Profiles, Apex /
  Vlocity / Data pools sat at 0%. Now all three pools saturate
  simultaneously. Escape hatch: `SFGRAPH_SEQUENTIAL_SOURCES=1`.
- **Parallel intra-extractor batches** — every extractor's
  `metadata.read` calls now fire concurrently through
  `Promise.allSettled` against the rate-limit pool, instead of awaiting
  one batch at a time. Also fixes three pool-routing bugs in
  `security.ts` / `flow.ts` / `integration.ts` (which were using
  `scheduleQuery` / Tooling pool for what are clearly Metadata API
  calls). `object.ts` chunks `describe()` 25-at-a-time through the Data
  pool.
- **`Promise.allSettled` not `Promise.all`** — a rejecting batch no
  longer produces orphan rejections that crash the Node process under
  the default unhandled-rejection policy.

### macOS stability (silent-SIGKILL fix)

- **Auto re-sign all `.node` addons** in postinstall on darwin.
  macOS 26+ rejects "linker-signed adhoc" stamps on `dlopen()` and
  SIGKILLs the process — at kernel level, bypassing every JS handler.
  Postinstall now walks the install tree and re-signs every binding
  with `codesign --force --sign -` (no developer cert needed). Both
  on fresh install and after any rebuild.
- **`sfgraph doctor` macOS code-signing check** — verifies the binding
  signature via `codesign --verify --strict` and flags the brittle
  linker-signed stamp before the next ingest hits it. Emits the exact
  copy-paste `codesign` command in the fix hint.
- **Unhandled rejection + uncaught exception handlers** on the CLI
  entry print loudly instead of letting the process exit silently.

### Diagnostics

- **`sfgraph ingest --debug`** — heartbeat every 10s with heap/RSS/
  last-active source label, per-record parse and graph-merge phase
  logs, SIGTERM/SIGINT stack traces. Names the exact extractor and
  record on any silent exit. Cheap to leave on.
- **Per-record trace** in debug mode logs every `processOne` phase:
  `[trace] parse ←`, `[trace] parse ✓`, `[trace] graph-merge ←`,
  `[trace] graph-merge ✓`. The phase that completes vs. the one that
  doesn't disambiguates JS parser failure from native better-sqlite3
  crash.

## 1.0.1 — security + UX patches (post-v1.0.0)

### Security (audit findings)

- **P0**: read-only Proxy now blocks every top-level Tooling write method —
  `tooling.create`, `tooling.update`, `tooling.delete`, `tooling.executeAnonymous`,
  `tooling.deploy`, `tooling.runTests`, `tooling.request*` — not just
  `tooling.sobject(...)`. 9 new adversarial tests.
- **P1**: path-traversal in MCP org input. New `validateOrgIdentifier`
  rejects `..`, path separators, NUL bytes, Windows reserved names, etc.
  `safeOrgDbPath` containment-checks via `path.resolve` before opening
  any DB. Applied at every entry that builds an org DB path.
- **P1**: cross-org tools (`cross_org_diff`, `deployment_manifest_gen`)
  now correctly open two contexts — one SQLite per org — instead of
  comparing two org IDs inside one DB.
- **P1**: pinned `protobufjs` to `^7.2.5` via `pnpm.overrides` to clear
  the @xenova/transformers → onnxruntime-web → onnx-proto CVE chain.

### Ingest hardening

- **describeGlobal-based object extractor** replaces the EntityDefinition
  + metadata.read path that returned 0 records on Agentforce / scratch
  orgs. Now enumerates every visible SObject via `conn.describeGlobal()`
  and pulls fields via `conn.sobject(name).describe()` — universally
  available, no Metadata API permissions needed.
- **Fail-soft per metadata source**: one extractor failing (e.g.
  INSUFFICIENT_ACCESS on a single type) no longer aborts the run.
  Per-source skip is recorded and surfaced in an end-of-run summary
  bucketed by category (insufficient_access / rate_limit / not_found /
  network / unknown) with a targeted remediation recipe per bucket.
- **Skip report persisted** to `<dataDir>/<orgId>.skips.json` so
  `--retry-skipped` can replay only failed sources on the next run.
- **Per-source progress + 5s heartbeat** during fan-out so long ingests
  show liveness instead of going silent for minutes.

### CLI surface

- `sfgraph ingest --rebuild [--no-backup]` — move existing graph to
  `backups/` and start fresh; forced full sync.
- `sfgraph ingest --detect-deletions` — after a clean full sync, remove
  qnames present in the graph but not touched this run. Bails out on
  parse errors to avoid mass-wipe on transient SF errors.
- `sfgraph ingest --orgs a,b,c` / `--all` / `--parallel` —
  multi-org orchestrator (sequential by default).
- `sfgraph ingest --only <labels>` / `--retry-skipped` — partial refresh
  flows for rate-limit recovery and post-permission backfill.
- `sfgraph ingest --embed-model <path> / --embed-model-id <id> /
  --embed-model-dim <n>` — BYO embedding model (also via
  `SFGRAPH_EMBED_MODEL_PATH/ID/DIM` env vars).
- `sfgraph snapshot {list,create,diff,prune,delete}` — full snapshot
  subcommand the README's Step 5 referenced but wasn't actually wired.
- `sfgraph link --org <alias>` + `sfgraph wip` — WIP local-impact
  workflow for uncommitted sfdx-source changes. Workspace concept stored
  at `~/.sfgraph/workspaces/<projectHash>.json`.
- `sfgraph install --local` — write an MCP entry pointing at the local
  build (`node <absPath> mcp`) instead of npx-ing a not-yet-published
  package. Lets you wire Cursor / Claude / VS Code into a dev checkout.

### MCP tools added

- `list_orgs` — enumerates orgs from sf CLI auth AND local data dir
  (two-pass fallback so an unreachable sf auth context doesn't hide
  ingested graphs).
- `staleness_check` — single-org freshness with the exact CLI command
  to refresh.
- `explain_code` — read a stored code snippet + cache an LLM
  explanation back to the graph (migration v6: `_sfgraph_snippets`).
- `wip_impact` / `wip_diff` / `wip_test_gap` — uncommitted local source
  overlay tools.

### Skills

- `sf-wip-impact`, `sf-schema-overview`, `sf-snapshot-compare`,
  `sf-metadata-refresh`, `sf-explain-code` — 5 new playbooks. Total now 15.
- All existing skills got `## Visualization` and `## Staleness check`
  sections.
- Cursor `.mdc` writer now emits proper Cursor frontmatter
  (`description / globs / alwaysApply`) so rules actually auto-attach
  on Salesforce file patterns instead of just being listed in the UI.

### MCP wiring fixes

- `@salesforce/core` and `better-sqlite3` now declared as direct deps
  on `@ryanstark24/sfgraph-server` so ESM resolution from
  `mcp-server/dist/...` actually finds them. Without this, `list_orgs`
  silently returned empty when invoked from a Cursor child process.
- Auth resolves alias → username via `@salesforce/core`'s
  `StateAggregator` before calling `AuthInfo.create({username})`. Fixes
  `E_SF_AUTH: No authorization information found for <alias>` on orgs
  that ARE registered and connected per `sf org list`.
- Windows: MCP config writer emits `npx.cmd` on win32 + platform-aware
  VS Code path (`%APPDATA%/Code/User/mcp.json`).

### Documentation

- `docs/ARCHITECTURE.md` deep-dive added covering ingestion / embedding
  / DB-loading / parallel-org math / snapshot model / WIP workflow /
  snippet store / Windows.
- README rewritten for npm-page consumption (Python → TS pivot
  disclaimer, design decisions table, initial ingestion walkthrough,
  Windows note, custom-model usage, multi-org refresh).
- `docs/TOOLS.md` covers all 25 tools.
- `docs/SKILLS.md` covers all 15 skills.
- `docs/PRIVACY.md` corrected: machine-id is a random UUIDv4 generated
  only on opt-in (was incorrectly described as a hash of OS user + host).

### Quality

- Test count grew from 298 → 433 (post-1.0.0 patches added ~130 tests
  including the audit-fix suites).
- `pnpm audit` clears all high/critical CVEs; only 2 moderate dev-only
  findings (vitest → vite, esbuild) remain — never ship to users.

## 1.0.0

First general-availability release. The TypeScript engine is now feature-
complete for the v1 charter.

### Phase 0 — Scaffold

- pnpm workspace, 7 packages stubbed.
- TS strict-mode, Biome lint/format, Vitest, GitHub Actions CI.
- Read-only Salesforce connection Proxy.
- Telemetry scaffolding (`NullSink`, `LocalFileSink`, `Sanitizer`) with 50+
  adversarial tests.

### Phase 1 — Storage, snapshots, freshness

- `GraphStore` SQLite impl with composite PK `(org_id, qualified_name)`.
- `VectorStore` via `sqlite-vec` partitioned by `org_id`.
- `SnapshotStore` with copy-on-snapshot tables and 30-day retention.
- Migration registry with pre-migration auto-backup.
- Freshness columns on every node; 50k synthetic-node perf gate.

### Phase 2 — Typed parsers

- Apex (apex-parser), LWC (Babel + parse5), Flow (fast-xml-parser).
- Object/Field + record types + validation rules.
- Vlocity hot-4: DataRaptor, IntegrationProcedure, OmniScript, Card.
- OmniStudio native: OmniProcess, OmniDataTransform, OmniUiCard,
  OmniIntegrationProcedure.
- Security: Profile, PermissionSet, SharingRule.
- Integration: NamedCredential, ExternalServiceRegistration, PlatformEvent.
- Cross-flavor resolver + piscina worker pool.

### Phase 3 — Live sync

- `@salesforce/core` auth, `jsforce` wrapped read-only.
- Capability probe, bulk-retrieve, SourceMember polling.
- `sfgraph ingest --org <alias>` end-to-end.

### Phase 4 — Tools + render + visuals

- 19 MCP tools (impact, trace, cross-org, security, governor, dead-code,
  deployment manifest, snapshot, what-broke, freshness, ...).
- Mermaid render layer with dual `{ summary, markdown, data }` envelope.

### Phase 5 — Skills + installer + binary

- 10 SKILL.md playbooks under `packages/skills`.
- `sfgraph install` writes Cursor / Claude / VS Code MCP config.
- Vendored MiniLM-L6-v2 (Git LFS) + checksum loader.

### Phase 6 — Long-tail parsers, analysis tables, manifest, docs

- 15 long-tail parsers: ApexPage, ApexComponent, FlexiPage, Layout, Report,
  Dashboard, GenAiPlanner, GenAiPlugin, Network, Workflow, ApprovalProcess,
  DuplicateRule, MatchingRule, CustomMetadata, CustomLabels,
  PermissionSetGroup, plus a generic OpaqueNodeParser fallback for the rest
  of the metadata long-tail.
- Schema v5: pre-computed `_sfgraph_findings`, `_sfgraph_dead_code_scores`,
  `_sfgraph_governor_risks`, `_sfgraph_test_coverage` tables.
- `analyze/populate.ts` runs in `liveIngest` to materialize cached analysis.
- `governor_risk_check`, `dead_code_audit`, `security_audit` read cached
  tables when present (< 50 ms hot path).
- `deployment_manifest_gen` emits real package.xml + destructiveChanges.xml
  with API-version fallback and label-aware member formatting.
- Documentation: `TOOLS.md`, `SKILLS.md`, `PRIVACY.md`, root `README.md`.

### Notes

- SQLite divergence: `_sfgraph_findings` PK uses `line` directly (sentinel
  `-1` for "no specific line") instead of `IFNULL(line,0)` because SQLite
  does not permit expressions in PRIMARY KEY declarations.
