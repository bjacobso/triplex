# RFC: a sub-hash index for JSON facts

Status: **exploration / proposal; not approved**. A spike exists as an internal, unexported
module (`packages/core/src/experimental/JsonSubhash.ts`) with tests in
`packages/core/test/experimental/JsonSubhash.test.ts`. It adds no public API, no package export,
no migration and no release change; `packages/core/tsdown.config.ts` excludes
`src/experimental` from the build, so it is not in any published tarball. Nothing in this document is a compatibility commitment.

## Problem

A `json` value is stored inline as canonical JSON text. It is not content-addressed and not
indexed below the value: Datalog can match a whole `json` value, but nothing answers
"which stored JSON values contain this exact sub-object?" A `blob` value is only a hash
reference, and [typed configuration](../configuration.md) is a Merkle graph of config nodes, not
of fact values.

Document workflows ask that question often. An I-9 bundle and a background check both carry the
same driver's license block; a correction to the license should find every document that still
holds the old block, and an audit should be able to ask the same question as of last Tuesday.
Today that needs a host-side scan that parses every candidate value.

## Recommendation

Merkle-ize JSON values at **opted-in attributes**. Each object or array node gets a _subhash_
computed from its children's subhashes and its inline scalars, so hashing a value is O(n) in its
size. Store each node once, parent-to-child edges, and one row mapping each fact to its root. A
lookup canonicalizes and hashes a query fragment, walks edges up to roots and maps roots to facts.

The spike shows the idea works on the in-memory baseline and as ordinary facts queried by
recursive Datalog with as-of reads. It also shows that projecting edges as ordinary facts is
too expensive to be the storage format (see [Overhead](#measured-overhead)). The recommended
shape, if this proceeds, is dedicated backend tables with a Datalog-visible derived relation, not
facts written through `Triples`.

## Hash construction

### Node encoding

A node payload is canonical JSON (the [encoder](../content-hashing.md)) of:

| Node   | Payload                                                           |
| ------ | ----------------------------------------------------------------- |
| object | `["o", [[key, ref], ...]]`, keys sorted in UTF-16 code-unit order |
| array  | `["a", [ref, ...]]`, in array order                               |
| leaf   | `["v", scalar]` (only when emitted)                               |

A `ref` is `["h", <child subhash>]` for an object or array child, and `["v", scalar]` for a scalar,
inlined. Scalars are normalized exactly as canonical JSON normalizes them (`-0` is `0`, `undefined`
properties are dropped, `undefined` array slots are `null`, non-finite numbers and class instances
are rejected). A node's payload contains fixed-length child hashes rather than child text, so each
byte of the value is encoded once and the whole value costs O(n) hashing, not O(n · depth).

A container's subhash does **not** depend on which scalar leaves are emitted as nodes, because a
parent always inlines its scalars. Declaring a leaf path later adds leaf nodes and edges without
changing any existing object or array subhash.

### Its own domain and ID shape

Subhashes are a different kind of ID from `ContentId`, and the two must not be confusable:

- The pre-image is `<len>:triplex/json-subhash/v1:<payload>`, a new domain, over the node
  encoding above. `ContentId.hash(domain, canonical(subtree))` hashes subtree _text_, so even
  under the same domain the digests differ.
- The rendered form is `jsh:sha256:<64 hex>` (unkeyed) or `jsh:hmac-sha256:<keyId>:<64 hex>`
  (keyed). `ContentId.isContentId` rejects both, and `isSubhash` rejects content IDs. A store
  should keep them in separate columns rather than rely on the prefix.
- `v1` is in the domain so a future change of node encoding (for example a different set-array
  rule) yields a new ID space instead of silently colliding with the old one.

### Arrays and sets

Arrays are ordered: `["x","y"]` and `["y","x"]` are different nodes. An array that the schema
declares set-like (`setPaths`) has its child refs sorted by their canonical encoding before
hashing. That sort is a property of the attribute's index configuration and of the position in the
value, so a query fragment that is, or contains, a set array must be hashed with the same
configuration and its position (`fragment(policy, value, at)`). Changing `setPaths` changes
subhashes and needs a reindex. The spike sorts; a real implementation should take set-ness from
the attribute's declared JSON type rather than a free-form path list.

### Scalars

By default only objects and arrays are nodes. A value with _k_ containers produces _k_ nodes and,
as a tree, _k − 1_ edges; scalar-heavy values cost nothing extra. Scalar paths can be declared
(`leafPaths`) when a lookup by exact scalar is wanted, but a scalar equality lookup is usually
better served by an ordinary attribute.

## Sensitive values

An unkeyed subhash is a confirmation oracle. The spike demonstrates this: with `{"ssn": …}` stored
as a node, enumerating 100 candidate SSNs recovers the stored one in milliseconds. The SSN space is
about 10⁹, which is well within reach offline. The rules:

1. **Keyed mode.** `hmac-sha256` under a per-tenant subhash key, in the same spirit as the
   [blind index](../sensitive-values.md). Equal fragments still share a subhash within one key, so
   dedup and containment work within a tenant; another tenant's key gives unrelated subhashes, and
   without the key a stored subhash cannot be confirmed by guessing. The key ID is part of the
   rendered subhash. Use a dedicated key, or one derived from the tenant root key with its own
   label, not the blind-index key itself: the two have different leakage and rotation needs.
2. **Sealed attributes are keyed-only.** Declaring an index on an `Attribute.sensitive` attribute
   with an unkeyed hasher fails when the policy is built (`unkeyed_sealed_attribute`).
   Indexing sealed values also requires hashing the plaintext before sealing, inside the
   `Sensitive` decorator boundary; the spike does not wire that and a real design must not write
   a subhash of a sealed value from outside the codec boundary.
3. **Sensitive paths.** `sensitivePaths` names subtrees (`/section1/identifiers`) that are never
   emitted as standalone nodes. In keyed mode they are still hashed into their ancestors, so two
   documents that differ only in the SSN have different roots and exact matching stays exact,
   but there is no node equal to the SSN subtree to correlate across documents, and querying such
   a path fails (`fragment_in_sensitive_path`). In unkeyed mode a document that contains a
   sensitive path is refused (`unkeyed_sensitive_path`), because its ancestors would be an oracle
   for it once the rest of the document is known. Error messages carry the path, never the value.
4. **What keyed mode still leaks.** Anyone with read access to the index learns which facts share
   an exact sub-object, and the shape of the tree (node counts, depth, fan-out). That is the same
   class of equality leakage as the blind index. Tenants that must not leak equality across
   documents should not enable the index on that attribute.

Key rotation follows the blind index's open problem: a rotated key needs dual lookups or a
reindex. Nothing here solves that; a real design would version the key ID in the subhash and
reindex per tenant.

## API sketch

The spike's internal surface, which is the shape the RFC proposes rather than a commitment.
`policy`, `index` and `fragment` return Effects in the spike (keyed hashing uses WebCrypto);
they are shown unwrapped here:

```ts
// Policy is per attribute and opt-in.
const policy = JsonSubhash.policy({
  hasher: JsonSubhash.keyed({ keyId: "tenant-a.v1", key }), // or JsonSubhash.unkeyed
  sensitivePaths: ["/section1/identifiers", "/section2/listC"],
  setPaths: ["/tags"],
  leafPaths: [],
  sealedAttribute: false,
});

const indexed = JsonSubhash.index(policy, value); // put(json) -> { root, nodes, edges }
const target = JsonSubhash.fragment(policy, licenseBlock); // hash a query fragment
index.put(holder, indexed);
index.containing(target); // -> holders (fact id, entity, attribute)
```

A productized version would be declared on the attribute (for example
`Attribute.json(":doc/body").subhashIndexed({ keyed: true, sensitivePaths })`) so that the policy is
part of the attribute's content-addressed config node, maintained by the write path in the same
transaction as the fact, and queried by a Datalog built-in such as
`[(json-contains ?v <fragment>)]` or a `containing(attribute, fragment, basis)` read. The planner
hashes the constant fragment with the attribute's policy; an untrusted caller must not be able to
request arbitrary hashes under a tenant key (the same token-authority concern as the blind index).

## Storage schema

Proposed SQL tables (KV equivalents are three keyspaces with the same keys):

```sql
-- One row per distinct node, per tenant/key.
CREATE TABLE triplex_json_nodes (
  subhash    BLOB PRIMARY KEY,  -- 32-byte digest; key ID kept in a separate column/table
  key_id     TEXT,              -- NULL for unkeyed
  kind       INTEGER NOT NULL   -- object | array | leaf
);
-- Parent -> child edges; the reverse index drives the upward walk.
CREATE TABLE triplex_json_edges (
  parent BLOB NOT NULL,
  child  BLOB NOT NULL,
  PRIMARY KEY (parent, child)
);
CREATE INDEX triplex_json_edges_child ON triplex_json_edges (child, parent);
-- One row per fact that holds a root. Temporal data stays on the fact.
CREATE TABLE triplex_json_roots (
  triple_id TEXT PRIMARY KEY REFERENCES triples(id),
  attribute TEXT NOT NULL,
  root      BLOB NOT NULL
);
CREATE INDEX triplex_json_roots_root ON triplex_json_roots (root, triple_id);
```

Nodes and edges are immutable and content-addressed (insert-if-absent, like `entity_blobs` in the
snapshot service). They carry no time. Time lives on the holding fact: a lookup finds candidate
`triple_id`s and then applies the normal temporal filter (`recorded_position`, `retracted_position`,
valid interval) of the requested basis. Because a node, once written, never changes meaning, an
as-of query needs no versioned edges: if a fact visible at the basis holds a root, everything below
that root was written in the same or an earlier transaction.

## Query paths

1. **Containment lookup.** Hash the fragment. Recursive walk up `triplex_json_edges` by `child`
   (a recursive CTE on SQL, a fixpoint on KV) to the set of ancestors, including the fragment
   itself; join to `triplex_json_roots.root`; join to `triples` under the read basis. Depth is
   bounded by the document's nesting depth, not by corpus size; fan-in at a widely shared node (a
   license reused by 10⁵ documents) is the real cost, and the walk should deduplicate visited
   nodes.
2. **Datalog.** Expose edges as a read-only derived relation (`:jsh/child`) and roots as a
   per-attribute relation, so the existing bounded binary recursive rules apply:

   ```ts
   {
     find: ["?doc"],
     where: [["?doc", ":doc/body-jsh", "?root"], ["contains", "?root", target]],
     rules: [
       { name: "contains", body: [["?x", ":jsh/child", "?y"]] },
       { name: "contains", body: [["?x", ":jsh/child", "?z"], ["contains", "?z", "?y"]] },
     ],
   }
   ```

   The spike runs exactly this query on `KvTriples` with the edges written as ordinary facts, and
   reads it at an earlier `recordedPosition` to answer "which documents held this license block
   before the edit". The holder's root link is retracted on edit, so the as-of answer comes from
   the ordinary fact history. Note the rule above does not match a root equal to the fragment; a
   built-in should add the reflexive case.

3. **Impact.** Downward (root to descendants) uses the primary key of `triplex_json_edges`, which
   gives "what changed between two versions of a document" as a set difference of node sets,
   analogous to config diffing.

## Erasure

Shared nodes complicate subject erasure: a node may be referenced by roots that belong to other
subjects or are retained for other reasons, so it cannot be deleted when one holder goes.

Proposal: **mark-and-sweep, not refcounts**. Removing or scrubbing a holder deletes its
`triplex_json_roots` row immediately, which removes it from every lookup. A maintenance sweep marks
nodes reachable from remaining roots and deletes the rest. The spike implements this; removing an
I-9 deletes its 14 private nodes and keeps the license object and array it shares with a
background check. Refcounts on a DAG would need to be maintained per edge insert/delete in every
write transaction and are fragile under crash/retry; a sweep is idempotent and can run
incrementally.

Two open issues keep full erasure out of scope for this RFC:

- In unkeyed mode, a node shared with a retained document stays, and it remains a confirmation
  oracle for the erased subject's data. Keyed mode plus key destruction for a per-subject key
  would fix this but breaks cross-subject dedup; per-tenant keys do not.
- Historical reads. Retained retracted facts still name their roots; erasing a subject's nodes
  while history keeps the fact must leave history readable but non-matchable, which is the same
  read-barrier problem described in the
  [host-sealed values RFC](./tx3-host-sealed-values.md#erasure-and-blind-token-scrub).

## Measured overhead

From the spike's measurement test (`JSH_REPORT=1`), 1,000 documents alternating an I-9-like
bundle (16 containers) and a background check (8 containers), 100 distinct licenses each reused by
ten documents. "Realistic" lets identical sub-objects (employer, uploads, names) dedupe; "license
only" stamps every other object with the document number so only licenses can share.

| Hasher  | Sharing      | Avg JSON | Nodes hashed/doc | Nodes stored/doc | Edges stored/doc | Index bytes per JSON byte¹ | Hash time/doc |
| ------- | ------------ | -------: | ---------------: | ---------------: | ---------------: | -------------------------: | ------------: |
| unkeyed | realistic    |    618 B |               12 |             2.76 |             4.86 |                       1.68 |       0.21 ms |
| unkeyed | license only |    725 B |               12 |             9.65 |             9.65 |                       3.21 |       0.25 ms |
| keyed   | realistic    |    618 B |               12 |             2.76 |             4.86 |                       2.05 |       0.33 ms |
| keyed   | license only |    725 B |               12 |             9.65 |             9.65 |                       3.92 |       0.34 ms |

¹ Hex-text rows without index overhead (the spike's in-memory estimate). Times are on a laptop,
include Effect overhead, and use WebCrypto HMAC per node in keyed mode.

What the numbers mean:

- **Dedicated tables with binary hashes** (estimated, not measured): a node row is about 40 bytes and an edge row about 64
  bytes plus its reverse index, so the worst case above is roughly 1.5–2 KB per 725-byte document
  in SQLite including indexes, around 2–3× the JSON it indexes. Opt-in per attribute is
  therefore essential.
- **Edges as ordinary facts**: 10.65 facts per document in the worst case. At the measured
  [~699 bytes per asserted triple](../storage-footprint.md) on SQLite that is about 7.4 KB per
  725-byte document, about 10× the JSON, plus a journal entry per edge. That rules out
  `Triples`-written edges as the storage format; Datalog should see a derived relation instead.
- Hashing is cheap compared with a commit (about 1 ms per 10-fact SQLite transaction).

## Non-goals and boundaries

- **Exact structural match only.** This index answers "contains this exact sub-object". It does not
  answer "contains an object with these fields", JSON-path predicates, ranges, or full text. Those
  need different indexes (path/value inverted indexes, GIN-style `jsonb_path_ops`, or a full-text
  engine) and are not approximated by this one.
- **No selective-disclosure proofs.** Proving that a document contained a field without revealing
  the rest uses _salted per-document commitments_, explored separately in the ontology.run repo.
  Salting is what makes a commitment hiding, and it is also what prevents two documents from
  sharing a node, so those commitments and these subhashes are deliberately different hashes over
  different pre-images and must not be unified.
- **No change to `json` storage.** Values stay inline canonical JSON. The index is an additional
  structure that can be dropped and rebuilt from the facts.
- **`blob` values are out of scope.** They are already a hash reference to bytes Triplex does not
  hold.

## Open questions

1. Is there enough demand for exact sub-object containment to justify new tables on every adapter
   (KV, SQLite, PostgreSQL, Cloudflare, FoundationDB)? PostgreSQL `jsonb @>` already answers a
   superset of the question without a Merkle structure, though not with dedup or keyed privacy.
2. Should the policy live on the attribute's config node (content-addressed, so a change of
   `setPaths` is a visible release change) or in runtime layer options?
3. How does a sealed `json` attribute get indexed: inside the `Sensitive` decorator before sealing,
   with the subhash key from the `KeyProvider`? That reopens the token-authority questions of the
   host-sealed values RFC.
4. Key rotation and per-subject erasure in keyed mode, as above.
5. Should the Datalog surface be a built-in containment predicate, or the derived `:jsh/child`
   relation plus recursive rules? The built-in can add the reflexive case and hash the fragment
   under the right key without letting callers supply hashes.
6. Root-level scalars: the spike always emits the root as a node so every holder is findable. Is
   indexing a scalar `json` value useful, or should it be rejected?
