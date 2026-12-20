# Architecture

Triplex publishes one package, `@triplex-build/triplex`, assembled by `packages/triplex`
from private implementation workspaces. The assembly rewrites cross-workspace imports
to relative ESM paths so service identities are shared across subpaths. Core remains
browser-safe and independent of backends; drivers and Node platform adapters are optional
peers imported only by the owning backend subpath or bin. The dashboard ships as prebuilt
assets, without UI runtime dependencies in the published manifest.

### World modules

Use one Triplex store and one recorded history. A host resolves the immutable
configuration release and captures a scoped world. Policy reads that world,
and simulation branches from it without committing edits. Both consume the
same derivation semantics. Forma authors data for these modules. Loading the
prelude requires no database and grants no authority to execute commands.

The current policy experiment treats absence from a complete relation as false.
For evidence-based workflows, distinguish unknown, expired and rejected evidence
before mapping results to work. Keep approvals, citations and reconciliation
above storage, with dispatch and external effects in the host. These are design
constraints for future modules, not guarantees of the current policy API.

The storage-independent data model and backend implementations retain this module graph:

- `@triplex-build/triplex` owns triples, typed values, Effect service contracts, the in-memory ordered-KV
  hexastore, Datalog schemas and engines, snapshots, and subscriptions. It also owns
  the merged **`Triples`** service (writes + triple reads + Datalog reads in one tag) and both of
  its implementations: `TriplesLive` (over `StorageAdapter` + the `QueryExecutor` SPI) and
  `KvTriplesLive` (a single hexastore handle over any `KvBackend`). The Datalog-over-SQL wiring
  now lives in core (`TriplesLive` + the `QueryExecutor` SPI), not in the SQL package. Recursive
  rule closure, grouped aggregation, and declarative clause ordering are covered by the shared
  KV/SQLite/PostgreSQL corpus; SQL rule identifiers are validated and quoted, while every rule
  value and recursion bound is parameterized. KV establishes positive and negation-local bindings
  before predicates so written clause order cannot change query meaning. A shared runtime preflight
  schema-decodes queries and enforces binding, projection, aggregation, wrapper, and supported
  binary-rule invariants before either engine runs; invalid input remains a typed Effect failure.
  Binary rules operate only on string identities, and repeated variables in rule bodies and
  applications are equality constraints rather than independent bindings. Same-named definitions
  union into one relation; SQL evaluates that relation with recursive CTEs while KV iterates to a
  deduplicated fixpoint.
  Aggregate duplicate, distinct-count, and empty-input behavior is also backend-independent. Raw
  ordered predicates are numeric-only and guard number/datetime storage types explicitly, avoiding
  SQLite text coercion and PostgreSQL cast failures. Identity bindings remain string-typed during
  equality predicates, so incompatible literals become backend-independent false conditions rather
  than SQL casts. `having` applies that typed equality to the exact canonical `GROUP BY`
  expressions and requires numeric operands when an aggregate target participates. Pattern constants use the same flattened scalar-family
  identity in positive patterns, negation, and disjunction; explicitly typed refs retain exact
  storage-type matching. Pattern entity, attribute, and transaction identities are restricted to
  strings or variables, preventing backend-specific stringification and PostgreSQL type errors.
  The reserved `?` prefix is accepted only for validated variable identifiers, and constant
  projections carry explicit scalar metadata through SQL wrappers so KV and SQL decode them alike.
  Wrapped filters use hidden typed projection columns rather than flattened SQL text, preserving
  numeric, text-family, boolean, and null semantics through pagination. Direct ordering and
  keyset pagination share the same hidden typed total-order key, including deterministic null and
  mixed-family placement. Projection identity is canonicalized into those public scalar families
  before SQL distinctness, grouping, counting, and pagination, matching the KV result model even
  when different stored value types flatten to the same public value.
- Core's `content` module owns deterministic canonical encoding, domain-separated browser-safe
  SHA-256, and the shared `ContentId` format. Entity snapshots and configuration use distinct
  domains over this one foundation.
- Core's `config` subpath owns `TypeExpr`, config nodes, catalogs, evaluation proofs, reactors,
  immutable `ConfigSnapshot` release roots, the pure `InMemoryConfigStore` reference semantics,
  and the Effect-native `ConfigStore` persisted through `Triples`.
- The ontology DSL compiles `Attribute` and `EntityType` declarations onto that same graph.
  Attribute keyword identity and value type live in independently addressed nodes; entity-schema
  nodes reference them and own usage-local requiredness/cardinality. TypeScript aliases are
  ergonomic handles only and do not become global attribute identity.
- `ConfigStore` records reserved `_triplex/config/*` entities and `:triplex/*` attributes through
  the `Triples` transaction boundary. Release creation and an optional ref move are atomic;
  reverse-dependency and impact-candidate discovery use Datalog, while content identity and proof
  verification remain Merkle operations. Reads are targeted: resolving a ref reads the ref and the
  objects reachable from its snapshot, and a commit reads only the records its transition consults.
  Immutable records are cached by identity; decoded snapshot trees are cached until
  `:triplex/valid-under` changes, checked through `dependencyState`. `load()` remains the
  whole-store view.
- `ConfigRuntime` is the narrow execution bridge between the models. It resolves a config ref,
  derives a catalog from that immutable release, materializes only the current or historical
  Triple facts statically reachable by the rule, and invokes the pure evaluator. It rejects
  ambiguous multi-valued reads instead of hiding cardinality and keeps storage out of proof
  verification.
- `EntityValidation` is the schema-to-facts bridge. Runtime entity schemas are deployed as config
  nodes. Independently content-addressed `GraphConstraint` children describe required attributes,
  cardinality, uniqueness, and reference targets without expanding the value-local `TypeExpr`
  algebra. Explicit revalidation writes immutable content-addressed results and individual
  violation facts, then atomically moves per-ref heads and a projection checkpoint. The checkpoint
  records the latest non-validation transaction position observed, so convenience reads distinguish
  current, stale, and unvalidated state while Datalog can still query last-known invalid entities,
  ever-invalid entities, and historical messages. Materialized entity bodies are committed by a
  domain-separated state CID rather than copied into validation facts.
- The `Triples` transaction boundary owns portable operational guarantees. KV implementations run
  `transact` through `KvBackend.transact`, SQL implementations use their native transaction, and
  compare-and-retract preconditions turn moving facts such as config refs and validation heads
  into optimistic concurrency boundaries. Every successful `transact` writes one journal entry in
  that atomic boundary, outside the fact store: the causal envelope and ordered `[tripleId, op]`
  references to the changed facts (SQL: `triplex_transactions` and `triplex_transaction_entities`;
  KV: a journal keyspace). Records are rebuilt from the referenced facts, and Datalog reads the
  envelope as `:_tx/*` facts of the transaction entity. The backend also allocates a monotonic
  commit position in that boundary; `Triples.transactions` pages the journal from a durable resume
  cursor. Command IDs are atomically unique per database through the journal entry's unique
  command ID, which is also the queryable receipt.
- Entity-state preconditions compare the complete observed live fact-ID set after entering that
  serialized boundary. They extend compare-and-retract to insertion-only races, so replacement and
  deletion cannot silently overlook facts written between read and commit.
- Hosts may opt a transaction into graph-constraint enforcement using plain versioned rules loaded
  from its pinned `ConfigSnapshot`. After allocating the serialized commit position, the backend
  evaluates the projected post-state at every valid-time boundary after applying operations and
  before writing the journal, retaining the pre-state baseline. Required,
  cardinality, uniqueness, and reference-target violations that are new or worse abort facts,
  journal, command receipt, and position together; unchanged legacy violations do not prevent an
  unrelated write or repair. Enforcement discovers candidate subjects through entity-type indexes,
  batch-loads only their facts, and loads only referenced target types; it does not scan unrelated
  live facts. The shared commit-position contention point prevents concurrent Triplex writers from
  both winning an absence or uniqueness check. Direct adapter writes remain outside this guarantee,
  and authorization remains host-owned.
- Commit validators are the host's in-transaction seam. After operations and the journal envelope
  are applied and before commit, every `Triples` implementation runs `meta.validate` with the
  resolved changes and read-only `before`/`after` views at exact commit-position cuts (entity,
  match, and complete Datalog). Rejections fail the whole transaction with `CommitRejectedError`.
  `CommitValidation.layer` decorates any `Layer<Triples>` so every application write path runs
  runtime-wide validators, and it can durably record rejections as reserved facts after rollback.
  Triplex system writes bypass runtime-wide validators. Triplex supplies the seam; hosts define the
  policies.
- The `operational` subpath owns consumer checkpoints as reserved, Datalog-queryable facts.
  Compare-and-retract prevents stale workers from overwriting a newer position. Checkpoint
  maintenance is the one unjournaled internal mutation: emitting it into the feed would cause a
  consumer to recursively consume and checkpoint its own cursor update.
- `Triples.dependencyState` is the storage-independent projection index. SQL implementations query
  covering attribute/history indexes, while KV scans the AEVT prefix. It returns the latest
  assertion-or-retraction position and earliest future valid-time edge for one fixed dependency
  set, so freshness checks and temporal wakeups do not replay the transaction journal.
- Both raw and wrapped Datalog reads default to 100 rows (maximum 1,000 per page); complete
  internal/batch Datalog materialization is explicit through `Triples.queryAll`. Pagination uses
  versioned opaque cursors whose content-addressed fingerprints bind
  the canonical query, complete projected-row keyset order, temporal basis, and database scope.
  Facts retain assertion and retraction commit positions internally, so subsequent pages read the
  exact first-page snapshot even when concurrent commits share an epoch-millisecond timestamp.
  Historical pages intersect the recorded timestamp with that commit cut. SQL wrappers support
  recursive queries, omit redundant unbounded inner sorts, and report count execution separately.
- `Triples.entityPage` is the entity-materialization counterpart: its opaque cursor binds database
  scope, entity type, temporal basis, and exact commit position, and both ID discovery and batched
  bodies are read from that cut.
- `_triplex/` entities, `:triplex/` and `:_tx/` attributes, and Triplex-owned entity types are
  reserved for core services. Ordinary writes fail before mutation; config and validation services
  cross that boundary through a private core capability.
- Core's `sensitive` subpath owns sensitive attribute values. `Sensitive.layer` decorates any
  `Triples`: it seals sensitive assertions through the `ValueCodec` service before they reach the
  inner store, rewrites plaintext equality to blind-index tokens, and rejects every other Datalog
  use of a sealed value during planning. Storage is self-describing: the `sealed` value type
  persists a codec envelope and optional blind token in dedicated columns or KV encodings and never
  plaintext. The engines independently guarantee that sealed bindings project as `null` and
  compare only by blind token. Opening is an explicit `Sensitive.open` effect. Codecs use
  WebCrypto, so the subpath stays browser- and edge-safe. See
  [Sensitive values](docs/sensitive-values.md).
- `EntitySnapshot` and `ConfigSnapshot` are deliberately separate models: the former materializes
  one fact entity at a transaction/time; the latter pins an immutable release graph, revision
  stamps, dependency closures, and movable refs.
- Entity snapshots are post-commit projections. Their reads are pinned to the source transaction
  time so a later writer cannot be mislabeled as part of an earlier snapshot; projection failure
  is reported to the caller but cannot roll back the already-committed source transaction. They do
  not maintain a second transaction log: causal audit reads belong to the authoritative `Triples`
  journal APIs.
- `@triplex-build/triplex/sql` is now migrations and `SqlQueryExecutor` (the SQL implementation of the
  `QueryExecutor` SPI) shared by SQLite and PostgreSQL. Datalog SQL projections retain hidden
  canonical scalar-family columns until result decoding, and
  scalar-family joins and typed keyset ordering compare values consistently with the KV executor.
  A shared KV/SQLite/PostgreSQL conformance corpus is the regression boundary for this contract.
- Backend packages construct the storage adapters and runtime layers for their platforms.
- `@triplex-build/triplex/cloudflare` composes its synchronous Durable Object SQLite adapter with the
  shared SQL compiler/row decoder through the narrow `SqlStatementRunner` contract. Its public
  `CloudflareTriples.layer({ state, scope })` binds migrations, Datalog, writes, journal positions,
  command receipts, and opaque cursors to the same object-owned storage handle. It remains private
  and experimental. The shared backend corpus runs in workerd against SQLite-backed Durable Object
  storage by default; credentialed provider and operational testing is still incomplete.
- `@triplex-build/triplex/host` is the portable layer above public core APIs. It owns immutable
  environment/tenant/database/generation identity, provider-safe keys, lifecycle and CAS registry
  contracts, authorization, the versioned data protocol, and target-side route fencing. It does
  not import a backend. Concrete gateway, registry, and provisioner wiring depends on both host and
  backend packages and initially lives in examples.
- The `triplex` bin is an application over the public core, config, SQLite, and
  PostgreSQL surfaces. It uses Effect v4's CLI modules for typed parsing and service composition;
  it does not expose or depend on backend adapters or `@triplex-build/triplex/internal`.
- `@triplex-build/triplex/http` is an optional application-facing package over public core and config
  exports. It compiles immutable releases into runtime schemas, Effect `HttpApi` contracts,
  OpenAPI, and backend-neutral handlers. Hosts own database selection, authorization, and server
  allocation; core and backend packages never import HTTP.
- The PostgreSQL package also owns SQL-aware host composition. Its ambient-client layer builds
  `Triples` from the caller's exact `SqlClient`, preserving Effect SQL's fiber-local transaction
  and savepoint boundary without exposing `StorageAdapter`. Its database-scoped layer returns both
  a schema-bound client and `Triples`; this belongs in the backend package so core remains
  independent of SQL.
- Backend maturity is explicit rather than inferred from package existence. In-memory KV and
  SQLite are the supported baseline. PostgreSQL passes the shared conformance and isolation
  integration suite in CI but remains a pre-1.0 production candidate. Cloudflare and FoundationDB
  ship as experimental and frozen subpaths from private workspaces: they must keep compiling and their
  existing tests must keep passing, but new surface targets only in-memory KV, SQLite and
  PostgreSQL and does not have to cover them. Cloudflare's workerd conformance is part of the
  default check; FoundationDB's native suite also runs in CI and remains opt-in locally.
  Triplex is greenfield before 1.0: breaking public API changes are allowed when they make the
  API right; update callers and record breaks in Changesets instead of keeping compatibility shims.
- `@triplex-build/triplex/testkit` is the public home for reusable backend conformance helpers.
- `examples/tenant-host-cloudflare` is the first concrete isolated host: a singleton registry
  Durable Object plus one SQLite Durable Object and scoped Effect runtime per database. Its
  Alchemy v2 stack is separate from the documentation stack and retains the Worker/namespace on
  removal. A workerd suite verifies two-tenant authorization, storage and cursor isolation,
  lifecycle fencing, restart persistence, and recreation. Provider credentials and tenant
  lifecycle remain control-plane concerns.
- `test/integration` owns tests that intentionally compose multiple public subpaths.
- `test/stress` owns opt-in performance and scale tests.

The core package may not depend on a backend package. SQL and backend packages may depend on core,
and concrete SQL backends may depend on `@triplex-build/triplex/sql`. This one-way graph keeps the core
usable in browsers and edge runtimes.

The core package must not use `node:crypto` or another Node-only hashing API. Canonical encoding
and SHA-256 live in `content`, so both entity snapshots and typed configuration retain identical
content-addressing semantics in Node.js, browsers, and edge runtimes.

Repository and release maturity are tracked separately in
[`docs/current-state.md`](docs/current-state.md). The GitHub repository has moved to
`bjacobso/triplex`; npm publication is governed by
[`docs/releasing.md`](docs/releasing.md).
