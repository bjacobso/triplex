/**
 * EXPERIMENTAL spike: a Merkle "sub-hash" index over JSON values.
 *
 * Not exported from any package entrypoint and not a public API commitment.
 * See `docs/rfcs/json-subhash-index.md` for the design this spike tests.
 *
 * An object or array node's subhash covers its children's subhashes, so
 * hashing a document is O(n) in its canonical size rather than re-hashing the
 * text of every subtree. Storing parent-to-child edges lets a caller hash a
 * query fragment and walk edges up to the roots that contain it.
 *
 * Subhashes are deliberately not `ContentId`s:
 *
 * - they are hashed under their own domain (`triplex/json-subhash/v1`), over a
 *   node encoding (child hashes plus inline scalars), not over the subtree's
 *   canonical JSON text, so `ContentId.hash(domain, canonical(subtree))` and a
 *   subhash never agree even for the same value;
 * - the rendered form is `jsh:sha256:<hex>` (unkeyed) or
 *   `jsh:hmac-sha256:<keyId>:<hex>` (keyed), which `ContentId.isContentId`
 *   rejects, so one cannot be stored or compared as the other.
 */

import { Data, Effect } from "effect";

import * as CanonicalJson from "../content/CanonicalJson.js";
import * as Sha256 from "../content/Sha256.js";
import type { EntityId } from "../Branded.js";
import type { TripleInput } from "../Triple.js";

export const Domain = "triplex/json-subhash/v1";

/** `jsh:sha256:<hex>` or `jsh:hmac-sha256:<keyId>:<hex>`. */
export type Subhash = string & { readonly JsonSubhash: unique symbol };

export const isSubhash = (value: string): value is Subhash =>
  /^jsh:(sha256|hmac-sha256:[^:]+):[0-9a-f]{64}$/.test(value);

export class SubhashError extends Data.TaggedError("SubhashError")<{
  readonly reason:
    | "unkeyed_sealed_attribute"
    | "unkeyed_sensitive_path"
    | "fragment_in_sensitive_path"
    | "unsupported_value"
    | "encoding"
    | "hash_failure";
  readonly path: string;
  readonly message: string;
}> {}

// ---------------------------------------------------------------------------
// Hashers
// ---------------------------------------------------------------------------

export interface SubhashHasher {
  readonly mode: "unkeyed" | "keyed";
  /** Rendered prefix, including the key ID in keyed mode. */
  readonly prefix: string;
  readonly digest: (preimage: string) => Effect.Effect<string, SubhashError>;
}

const preimage = (payload: string) => `${Domain.length}:${Domain}:${payload}`;

/**
 * Plain SHA-256. Anyone who can guess a fragment can confirm it, so this mode
 * must never index sealed attributes or declared sensitive paths.
 */
export const unkeyed: SubhashHasher = {
  mode: "unkeyed",
  prefix: "jsh:sha256:",
  digest: (input) => Effect.succeed(Sha256.hex(input)),
};

const toHex = (bytes: Uint8Array) => {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
};

/**
 * HMAC-SHA-256 under a per-tenant key, in the spirit of the sensitive-value
 * blind index. Equal fragments still share a subhash within one key (tenant),
 * so dedup and containment lookups work; without the key a stored subhash
 * cannot be confirmed by guessing.
 */
export const keyed = (key: { readonly keyId: string; readonly key: CryptoKey }): SubhashHasher => {
  if (key.keyId.includes(":")) {
    throw new Error("A subhash key ID must not contain ':'");
  }
  const encoder = new TextEncoder();
  return {
    mode: "keyed",
    prefix: `jsh:hmac-sha256:${key.keyId}:`,
    digest: (input) =>
      Effect.tryPromise({
        try: () => globalThis.crypto.subtle.sign("HMAC", key.key, encoder.encode(input)),
        catch: (cause) =>
          new SubhashError({
            reason: "hash_failure",
            path: "",
            message: `HMAC subhash failed: ${String(cause)}`,
          }),
      }).pipe(Effect.map((mac) => toHex(new Uint8Array(mac)))),
  };
};

// ---------------------------------------------------------------------------
// Policy
// ---------------------------------------------------------------------------

/**
 * Paths are JSON-pointer-like (`/license`, `/documents/*\/number`); `*` matches
 * any one key or array index and `""` is the root.
 */
export interface SubhashPolicy {
  readonly hasher: SubhashHasher;
  /** Scalars that get their own node. By default only objects and arrays do. */
  readonly leafPaths?: readonly string[];
  /** Arrays whose order is not significant; children are sorted by subhash. */
  readonly setPaths?: readonly string[];
  /**
   * Subtrees that are never standalone nodes. Keyed mode still hashes them into
   * their ancestors; unkeyed mode refuses a document that contains one.
   */
  readonly sensitivePaths?: readonly string[];
  /** True when the attribute is a sealed (`Attribute.sensitive`) attribute. */
  readonly sealedAttribute?: boolean;
}

type Matcher = (segments: readonly string[]) => boolean;

const compile = (patterns: readonly string[] | undefined): Matcher => {
  const parsed = (patterns ?? []).map((p) => (p === "" ? [] : p.replace(/^\//, "").split("/")));
  return (segments) =>
    parsed.some(
      (pattern) =>
        pattern.length === segments.length &&
        pattern.every((part, i) => part === "*" || part === segments[i]),
    );
};

interface CompiledPolicy {
  readonly hasher: SubhashHasher;
  readonly leaf: Matcher;
  readonly set: Matcher;
  readonly sensitive: Matcher;
}

export const policy = (input: SubhashPolicy): Effect.Effect<CompiledPolicy, SubhashError> =>
  input.sealedAttribute === true && input.hasher.mode === "unkeyed"
    ? Effect.fail(
        new SubhashError({
          reason: "unkeyed_sealed_attribute",
          path: "",
          message: "A sealed attribute can only be indexed in keyed mode",
        }),
      )
    : Effect.succeed({
        hasher: input.hasher,
        leaf: compile(input.leafPaths),
        set: compile(input.setPaths),
        sensitive: compile(input.sensitivePaths),
      });

// ---------------------------------------------------------------------------
// Hashing
// ---------------------------------------------------------------------------

export type NodeKind = "object" | "array" | "leaf";

export interface NodeRecord {
  readonly kind: NodeKind;
  /** Bytes of the hashed node payload (child refs plus inline scalars). */
  readonly payloadBytes: number;
}

export interface IndexedJson {
  readonly root: Subhash;
  readonly nodes: ReadonlyMap<Subhash, NodeRecord>;
  /** Deduplicated `[parent, child]` edges. */
  readonly edges: ReadonlyArray<readonly [Subhash, Subhash]>;
  /** Bytes of the canonical JSON text of the whole value. */
  readonly canonicalBytes: number;
}

type Ref = readonly ["h", Subhash] | readonly ["v", CanonicalJson.CanonicalValue];

const pointer = (segments: readonly string[]) =>
  segments.length === 0 ? "" : `/${segments.join("/")}`;

const isContainer = (value: unknown): value is object =>
  typeof value === "object" && value !== null;

const encode = (value: CanonicalJson.CanonicalValue, path: string) =>
  Effect.try({
    try: () => CanonicalJson.encodeOrThrow(value),
    catch: (cause) =>
      new SubhashError({
        reason: "encoding",
        path,
        message: cause instanceof Error ? cause.message : String(cause),
      }),
  });

const utf8Length = (text: string) => new TextEncoder().encode(text).byteLength;

interface Builder {
  readonly policy: CompiledPolicy;
  readonly nodes: Map<Subhash, NodeRecord>;
  readonly edges: Map<string, readonly [Subhash, Subhash]>;
}

const hashPayload = (b: Builder, payload: string) =>
  b.policy.hasher
    .digest(preimage(payload))
    .pipe(Effect.map((hex) => `${b.policy.hasher.prefix}${hex}` as Subhash));

/**
 * Returns the ref the parent embeds plus, when this position is emitted as a
 * node, its subhash. `hidden` is true inside a sensitive subtree.
 */
const visit = (
  b: Builder,
  value: unknown,
  segments: readonly string[],
  hidden: boolean,
): Effect.Effect<{ readonly ref: Ref; readonly node?: Subhash }, SubhashError> =>
  Effect.gen(function* () {
    const path = pointer(segments);
    const sensitiveHere = b.policy.sensitive(segments);
    if (sensitiveHere && b.policy.hasher.mode === "unkeyed") {
      return yield* new SubhashError({
        reason: "unkeyed_sensitive_path",
        path,
        message: `Sensitive path ${path} cannot be indexed with unkeyed subhashes`,
      });
    }
    const isHidden = hidden || sensitiveHere;

    if (!isContainer(value)) {
      if (value === undefined) return { ref: ["v", null] as Ref };
      // Validate and normalise the scalar exactly as canonical JSON would.
      const text = yield* encode(value as CanonicalJson.CanonicalValue, path);
      const scalar = JSON.parse(text) as CanonicalJson.CanonicalValue;
      const ref: Ref = ["v", scalar];
      if (isHidden || !(segments.length === 0 || b.policy.leaf(segments))) return { ref };
      const payload = yield* encode(["v", scalar], path);
      const node = yield* hashPayload(b, payload);
      b.nodes.set(node, { kind: "leaf", payloadBytes: utf8Length(payload) });
      return { ref, node };
    }

    if (Array.isArray(value)) {
      const children: Array<{ ref: Ref; node?: Subhash }> = [];
      for (let i = 0; i < value.length; i++) {
        children.push(yield* visit(b, value[i], [...segments, String(i)], isHidden));
      }
      let refs = children.map((c) => c.ref);
      if (b.policy.set(segments)) {
        const keyed = yield* Effect.forEach(refs, (r) =>
          encode(r as CanonicalJson.CanonicalValue, path).pipe(Effect.map((k) => [k, r] as const)),
        );
        refs = keyed.sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([, r]) => r);
      }
      const payload = yield* encode(["a", refs as CanonicalJson.CanonicalValue], path);
      const subhash = yield* hashPayload(b, payload);
      if (isHidden) return { ref: ["h", subhash] as Ref };
      b.nodes.set(subhash, { kind: "array", payloadBytes: utf8Length(payload) });
      for (const c of children) if (c.node) b.edges.set(`${subhash}>${c.node}`, [subhash, c.node]);
      return { ref: ["h", subhash] as Ref, node: subhash };
    }

    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return yield* new SubhashError({
        reason: "unsupported_value",
        path,
        message: `Unsupported value at ${path}; project it to plain JSON first`,
      });
    }
    const keys = Object.keys(value)
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
    const entries: Array<readonly [string, Ref]> = [];
    const childNodes: Subhash[] = [];
    for (const key of keys) {
      const child = yield* visit(
        b,
        (value as Record<string, unknown>)[key],
        [...segments, key],
        isHidden,
      );
      entries.push([key, child.ref]);
      if (child.node) childNodes.push(child.node);
    }
    const payload = yield* encode(["o", entries as CanonicalJson.CanonicalValue], path);
    const subhash = yield* hashPayload(b, payload);
    if (isHidden) return { ref: ["h", subhash] as Ref };
    b.nodes.set(subhash, { kind: "object", payloadBytes: utf8Length(payload) });
    for (const child of childNodes) b.edges.set(`${subhash}>${child}`, [subhash, child]);
    return { ref: ["h", subhash] as Ref, node: subhash };
  });

/** Hash `value` and collect its nodes and edges under `policy`. */
export const index = (
  compiled: CompiledPolicy,
  value: unknown,
): Effect.Effect<IndexedJson, SubhashError> =>
  Effect.gen(function* () {
    const builder: Builder = { policy: compiled, nodes: new Map(), edges: new Map() };
    const result = yield* visit(builder, value, [], false);
    const canonical = yield* encode(value as CanonicalJson.CanonicalValue, "");
    // A sensitive root is still emitted: a fact without a root cannot be found.
    const root =
      result.node ??
      (result.ref[0] === "h"
        ? result.ref[1]
        : yield* hashPayload(
            builder,
            yield* encode(result.ref as CanonicalJson.CanonicalValue, ""),
          ));
    if (!builder.nodes.has(root)) {
      builder.nodes.set(root, {
        kind: isContainer(value) ? (Array.isArray(value) ? "array" : "object") : "leaf",
        payloadBytes: 0,
      });
    }
    return {
      root,
      nodes: builder.nodes,
      edges: [...builder.edges.values()],
      canonicalBytes: utf8Length(canonical),
    };
  });

/**
 * Subhash of a query fragment. `at` is the path the fragment would occupy,
 * which only matters for set arrays and sensitive paths below it.
 */
export const fragment = (
  compiled: CompiledPolicy,
  value: unknown,
  at = "",
): Effect.Effect<Subhash, SubhashError> =>
  Effect.gen(function* () {
    const segments = at === "" ? [] : at.replace(/^\//, "").split("/");
    if (compiled.sensitive(segments)) {
      return yield* new SubhashError({
        reason: "fragment_in_sensitive_path",
        path: at,
        message: `Sensitive path ${at} is not queryable by subhash`,
      });
    }
    const builder: Builder = { policy: compiled, nodes: new Map(), edges: new Map() };
    const result = yield* visit(builder, value, segments, false);
    if (result.ref[0] === "h") return result.ref[1];
    return yield* hashPayload(
      builder,
      yield* encode(result.ref as CanonicalJson.CanonicalValue, at),
    );
  });

// ---------------------------------------------------------------------------
// In-memory store (the KV/SQL tables proposed by the RFC, as maps)
// ---------------------------------------------------------------------------

/** The fact that holds a JSON root. Temporal metadata lives on the fact. */
export interface HolderRef {
  readonly factId: string;
  readonly entityId: string;
  readonly attribute: string;
}

export interface IndexStats {
  readonly nodes: number;
  readonly edges: number;
  readonly holders: number;
  /** Estimated bytes as stored rows: hash text per node/edge/holder row. */
  readonly estimatedBytes: number;
}

export const makeMemoryIndex = () => {
  const nodes = new Map<Subhash, NodeRecord>();
  const parents = new Map<Subhash, Set<Subhash>>();
  const children = new Map<Subhash, Set<Subhash>>();
  const holders = new Map<string, { readonly holder: HolderRef; readonly root: Subhash }>();
  const rootHolders = new Map<Subhash, Set<string>>();

  const link = (map: Map<Subhash, Set<Subhash>>, from: Subhash, to: Subhash) => {
    let set = map.get(from);
    if (!set) map.set(from, (set = new Set()));
    set.add(to);
  };

  const put = (holder: HolderRef, indexed: IndexedJson) => {
    for (const [hash, record] of indexed.nodes) if (!nodes.has(hash)) nodes.set(hash, record);
    for (const [parent, child] of indexed.edges) {
      link(parents, child, parent);
      link(children, parent, child);
    }
    holders.set(holder.factId, { holder, root: indexed.root });
    let set = rootHolders.get(indexed.root);
    if (!set) rootHolders.set(indexed.root, (set = new Set()));
    set.add(holder.factId);
  };

  /** Every root reachable upward from `subhash` (inclusive). */
  const roots = (subhash: Subhash): Subhash[] => {
    const seen = new Set<Subhash>([subhash]);
    const queue = [subhash];
    const found: Subhash[] = [];
    while (queue.length > 0) {
      const next = queue.pop()!;
      if (rootHolders.has(next)) found.push(next);
      for (const parent of parents.get(next) ?? []) {
        if (!seen.has(parent)) {
          seen.add(parent);
          queue.push(parent);
        }
      }
    }
    return found;
  };

  const containing = (subhash: Subhash): HolderRef[] =>
    roots(subhash)
      .flatMap((root) => [...(rootHolders.get(root) ?? [])])
      .map((id) => holders.get(id)!.holder)
      .sort((a, b) => (a.factId < b.factId ? -1 : a.factId > b.factId ? 1 : 0));

  /** Forget a holder. Nodes are reclaimed by `sweep`, not here. */
  const remove = (factId: string) => {
    const entry = holders.get(factId);
    if (!entry) return;
    holders.delete(factId);
    const set = rootHolders.get(entry.root);
    set?.delete(factId);
    if (set?.size === 0) rootHolders.delete(entry.root);
  };

  /** Mark from live roots, delete everything unreachable. Returns nodes removed. */
  const sweep = () => {
    const live = new Set<Subhash>();
    const stack = [...rootHolders.keys()];
    while (stack.length > 0) {
      const next = stack.pop()!;
      if (live.has(next)) continue;
      live.add(next);
      for (const child of children.get(next) ?? []) stack.push(child);
    }
    let removed = 0;
    for (const hash of nodes.keys()) {
      if (live.has(hash)) continue;
      nodes.delete(hash);
      removed++;
      for (const child of children.get(hash) ?? []) parents.get(child)?.delete(hash);
      children.delete(hash);
      parents.delete(hash);
    }
    return removed;
  };

  const stats = (): IndexStats => {
    let edges = 0;
    let estimatedBytes = 0;
    for (const hash of nodes.keys()) estimatedBytes += hash.length + 8; // hash + kind/refcount
    for (const [child, set] of parents) {
      edges += set.size;
      for (const parent of set) estimatedBytes += child.length + parent.length;
    }
    for (const { holder, root } of holders.values()) {
      estimatedBytes += holder.factId.length + root.length;
    }
    return { nodes: nodes.size, edges, holders: holders.size, estimatedBytes };
  };

  return { put, roots, containing, remove, sweep, stats, has: (h: Subhash) => nodes.has(h) };
};

export type MemoryIndex = ReturnType<typeof makeMemoryIndex>;

// ---------------------------------------------------------------------------
// Projection to Triplex facts
// ---------------------------------------------------------------------------

/** Attribute for node-to-child edges when projected as facts. */
export const ChildAttribute = ":jsh/child";

/**
 * Express the index as ordinary facts so recursive Datalog and as-of reads
 * work: `[node :jsh/child child]` per edge and `[holder rootAttribute root]`.
 * Node edges are immutable; a real writer inserts each one once.
 */
export const toTripleInputs = (
  indexed: IndexedJson,
  holder: { readonly entityId: string; readonly rootAttribute: string },
  alreadyWritten: (parent: Subhash, child: Subhash) => boolean = () => false,
): TripleInput[] => [
  ...indexed.edges
    .filter(([parent, child]) => !alreadyWritten(parent, child))
    .map(([parent, child]) => ({
      entityId: parent as string as EntityId,
      attribute: ChildAttribute,
      value: { type: "ref" as const, value: child as string as EntityId },
    })),
  {
    entityId: holder.entityId as EntityId,
    attribute: holder.rootAttribute,
    value: { type: "ref" as const, value: indexed.root as string as EntityId },
  },
];
