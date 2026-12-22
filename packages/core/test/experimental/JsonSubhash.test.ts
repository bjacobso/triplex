/**
 * Spike tests for the experimental JSON sub-hash index
 * (docs/rfcs/json-subhash-index.md). The module is not exported from any
 * package entrypoint.
 */

import { describe, expect, it } from "vitest";
import { Effect } from "effect";

import { KvTriples, Triples } from "../../src/index.js";
import * as CanonicalJson from "../../src/content/CanonicalJson.js";
import * as ContentId from "../../src/content/ContentId.js";
import * as Jsh from "../../src/experimental/JsonSubhash.js";

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect);

const hmacKey = async (keyId: string, seed: string) => ({
  keyId,
  key: await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(seed.padEnd(32, "#")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  ),
});

// --- Fixtures --------------------------------------------------------------

const license = {
  type: "drivers_license",
  issuingAuthority: "CA DMV",
  number: "D1234567",
  expires: "2029-04-30",
  class: "C",
  restrictions: ["corrective lenses"],
};

/** The same block with its keys in a different order. */
const licenseReordered = {
  restrictions: ["corrective lenses"],
  class: "C",
  expires: "2029-04-30",
  number: "D1234567",
  issuingAuthority: "CA DMV",
  type: "drivers_license",
};

const i9 = (ssn: string, licenseBlock: unknown) => ({
  form: "I-9",
  edition: "08/01/23",
  section1: {
    employee: {
      name: { last: "Lovelace", first: "Ada", middleInitial: "K" },
      dateOfBirth: "1990-12-10",
      address: { street: "12 Analytical Way", city: "Oakland", state: "CA", zip: "94607" },
      contact: { email: "ada@example.test", phone: "555-0100" },
    },
    identifiers: { ssn },
    attestation: { status: "citizen", signedAt: "2026-12-01" },
  },
  section2: {
    listB: licenseBlock,
    listC: { type: "ssn_card", number: ssn },
    employer: { name: "Acme", title: "HR", firstDayOfEmployment: "2026-12-07" },
  },
  uploads: [
    { kind: "front", sha256: "a".repeat(64), mime: "image/jpeg" },
    { kind: "back", sha256: "b".repeat(64), mime: "image/jpeg" },
  ],
});

/** A different document type that nests the same license deeper, in an array. */
const backgroundCheck = (licenseBlock: unknown) => ({
  form: "background-check",
  subject: { name: { last: "Lovelace", first: "Ada" } },
  identity: { verifiedDocuments: [licenseBlock], verifiedAt: "2026-12-02" },
  result: { status: "clear" },
});

const unkeyedPolicy = { hasher: Jsh.unkeyed };

// --- Tests -----------------------------------------------------------------

describe("JSON sub-hash index (experimental)", () => {
  it("finds every fact that contains an exact sub-object, regardless of key order or depth", async () => {
    await run(
      Effect.gen(function* () {
        const policy = yield* Jsh.policy(unkeyedPolicy);
        const index = Jsh.makeMemoryIndex();
        const otherLicense = { ...license, number: "D7654321" };

        const docs = [
          {
            factId: "f1",
            entityId: "doc:i9-1",
            attribute: ":doc/body",
            value: i9("000-00-0000", license),
          },
          {
            factId: "f2",
            entityId: "doc:bg-1",
            attribute: ":doc/body",
            value: backgroundCheck(licenseReordered),
          },
          {
            factId: "f3",
            entityId: "doc:i9-2",
            attribute: ":doc/body",
            value: i9("000-00-0000", otherLicense),
          },
        ];
        for (const { value, ...holder } of docs) index.put(holder, yield* Jsh.index(policy, value));

        const target = yield* Jsh.fragment(policy, licenseReordered);
        expect(Jsh.isSubhash(target)).toBe(true);
        expect(index.containing(target).map((h) => h.entityId)).toEqual(["doc:i9-1", "doc:bg-1"]);

        // One differing scalar is a different node: exact structural match only.
        const other = yield* Jsh.fragment(policy, otherLicense);
        expect(index.containing(other).map((h) => h.entityId)).toEqual(["doc:i9-2"]);

        // The shared license is stored once.
        const solo = Jsh.makeMemoryIndex();
        solo.put(
          { factId: "f1", entityId: "x", attribute: ":doc/body" },
          yield* Jsh.index(policy, docs[0]!.value),
        );
        const shared = Jsh.makeMemoryIndex();
        shared.put(
          { factId: "f1", entityId: "x", attribute: ":doc/body" },
          yield* Jsh.index(policy, docs[0]!.value),
        );
        shared.put(
          { factId: "f2", entityId: "y", attribute: ":doc/body" },
          yield* Jsh.index(policy, docs[1]!.value),
        );
        const bgAlone = yield* Jsh.index(policy, docs[1]!.value);
        // license object + restrictions array are not duplicated
        expect(shared.stats().nodes).toBe(solo.stats().nodes + bgAlone.nodes.size - 2);
      }),
    );
  });

  it("uses its own domain and ID shape, distinct from ContentId", async () => {
    const policy = await run(Jsh.policy(unkeyedPolicy));
    const subhash = await run(Jsh.fragment(policy, license));
    const contentId = ContentId.hash(Jsh.Domain, CanonicalJson.encodeOrThrow(license));
    expect(subhash.startsWith("jsh:sha256:")).toBe(true);
    expect(ContentId.isContentId(subhash)).toBe(false);
    expect(Jsh.isSubhash(contentId)).toBe(false);
    // Even under the same domain the payloads differ, so the digests differ.
    expect(subhash.slice("jsh:sha256:".length)).not.toBe(contentId.slice("sha256-".length));
  });

  it("creates nodes for objects and arrays only, unless a scalar path is declared", async () => {
    await run(
      Effect.gen(function* () {
        const plain = yield* Jsh.index(
          yield* Jsh.policy(unkeyedPolicy),
          i9("000-00-0000", license),
        );
        expect([...plain.nodes.values()].every((n) => n.kind !== "leaf")).toBe(true);
        // 14 objects and 2 arrays in the fixture; a tree has one edge fewer
        expect(plain.nodes.size).toBe(16);
        expect(plain.edges).toHaveLength(15);

        const withLeaf = yield* Jsh.policy({
          ...unkeyedPolicy,
          leafPaths: ["/section2/listB/number"],
        });
        const indexed = yield* Jsh.index(withLeaf, i9("000-00-0000", license));
        expect(indexed.nodes.size).toBe(17);
        // Declaring a leaf path does not change any container's subhash.
        expect(indexed.root).toBe(plain.root);
        const number = yield* Jsh.fragment(withLeaf, "D1234567");
        expect(indexed.nodes.get(number)?.kind).toBe("leaf");
      }),
    );
  });

  it("treats arrays as ordered unless the path is declared a set", async () => {
    await run(
      Effect.gen(function* () {
        const ordered = yield* Jsh.policy(unkeyedPolicy);
        const a = { tags: ["x", "y", { z: 1 }] };
        const b = { tags: [{ z: 1 }, "y", "x"] };
        expect(yield* Jsh.fragment(ordered, a)).not.toBe(yield* Jsh.fragment(ordered, b));

        const set = yield* Jsh.policy({ ...unkeyedPolicy, setPaths: ["/tags"] });
        expect(yield* Jsh.fragment(set, a)).toBe(yield* Jsh.fragment(set, b));
        // A fragment that is itself the set must be hashed at its position.
        expect(yield* Jsh.fragment(set, a.tags, "/tags")).toBe(
          yield* Jsh.fragment(set, b.tags, "/tags"),
        );
      }),
    );
  });

  it("refuses unkeyed hashes for sealed attributes and sensitive paths", async () => {
    const sealed = await run(
      Effect.flip(Jsh.policy({ hasher: Jsh.unkeyed, sealedAttribute: true })),
    );
    expect(sealed.reason).toBe("unkeyed_sealed_attribute");

    const policy = await run(
      Jsh.policy({
        hasher: Jsh.unkeyed,
        sensitivePaths: ["/section1/identifiers", "/section2/listC"],
      }),
    );
    const error = await run(Effect.flip(Jsh.index(policy, i9("123-45-6789", license))));
    expect(error.reason).toBe("unkeyed_sensitive_path");
    expect(error.path).toBe("/section1/identifiers");
    expect(error.message).not.toContain("123-45-6789");
  });

  it("shows why: an unkeyed subhash of a small sub-object is brute-forceable", async () => {
    const policy = await run(Jsh.policy(unkeyedPolicy));
    const stored = await run(Jsh.index(policy, i9("123-45-6789", license)));

    // An attacker with read access to the index enumerates a tiny space.
    let recovered: string | undefined;
    for (let n = 6700; n <= 6800 && recovered === undefined; n++) {
      const guess = `123-45-${String(n).padStart(4, "0")}`;
      const hash = await run(Jsh.fragment(policy, { ssn: guess }));
      if (stored.nodes.has(hash)) recovered = guess;
    }
    expect(recovered).toBe("123-45-6789");
  });

  it("keyed mode: dedupes within a tenant, differs across tenants, resists guessing", async () => {
    const tenantA = Jsh.keyed(await hmacKey("tenant-a.v1", "tenant-a-secret"));
    const tenantB = Jsh.keyed(await hmacKey("tenant-b.v1", "tenant-b-secret"));
    const sensitivePaths = ["/section1/identifiers", "/section2/listC"];

    await run(
      Effect.gen(function* () {
        // A sealed attribute is allowed in keyed mode.
        const a = yield* Jsh.policy({ hasher: tenantA, sensitivePaths, sealedAttribute: true });
        const b = yield* Jsh.policy({ hasher: tenantB, sensitivePaths });
        const indexA = Jsh.makeMemoryIndex();

        const doc1 = yield* Jsh.index(a, i9("123-45-6789", license));
        const doc2 = yield* Jsh.index(a, backgroundCheck(license));
        indexA.put({ factId: "f1", entityId: "doc:1", attribute: ":doc/body" }, doc1);
        indexA.put({ factId: "f2", entityId: "doc:2", attribute: ":doc/body" }, doc2);

        const licenseA = yield* Jsh.fragment(a, license);
        expect(licenseA.startsWith("jsh:hmac-sha256:tenant-a.v1:")).toBe(true);
        expect(indexA.containing(licenseA).map((h) => h.entityId)).toEqual(["doc:1", "doc:2"]);

        // Another tenant's key produces an unrelated subhash for the same block.
        const licenseB = yield* Jsh.fragment(b, license);
        expect(licenseB).not.toBe(licenseA);
        expect(indexA.containing(licenseB)).toEqual([]);

        // Without the key, guessing with the unkeyed hash confirms nothing.
        const unkeyed = yield* Jsh.policy(unkeyedPolicy);
        expect(indexA.containing(yield* Jsh.fragment(unkeyed, license))).toEqual([]);

        // Sensitive subtrees contribute to their ancestors but are never nodes.
        const ssnCard = { type: "ssn_card", number: "123-45-6789" };
        const flipped = yield* Effect.flip(Jsh.fragment(a, ssnCard, "/section2/listC"));
        expect(flipped.reason).toBe("fragment_in_sensitive_path");
        // ...not even when hashed elsewhere: the stored index has no node for it.
        expect(indexA.has(yield* Jsh.fragment(a, ssnCard))).toBe(false);
        expect(indexA.has(yield* Jsh.fragment(a, { ssn: "123-45-6789" }))).toBe(false);
        // Changing only the SSN changes the root: the sensitive value is still covered.
        const doc3 = yield* Jsh.index(a, i9("987-65-4321", license));
        expect(doc3.root).not.toBe(doc1.root);
      }),
    );
  });

  it("reclaims unshared nodes by mark-and-sweep after a holder is removed", async () => {
    await run(
      Effect.gen(function* () {
        const policy = yield* Jsh.policy(unkeyedPolicy);
        const index = Jsh.makeMemoryIndex();
        index.put(
          { factId: "f1", entityId: "doc:1", attribute: ":doc/body" },
          yield* Jsh.index(policy, i9("000-00-0000", license)),
        );
        index.put(
          { factId: "f2", entityId: "doc:2", attribute: ":doc/body" },
          yield* Jsh.index(policy, backgroundCheck(license)),
        );
        const target = yield* Jsh.fragment(policy, license);
        const onlyInI9 = yield* Jsh.fragment(policy, { type: "ssn_card", number: "000-00-0000" });

        index.remove("f1");
        // Removal is immediately visible to lookups; storage is reclaimed by sweep.
        expect(index.containing(target).map((h) => h.entityId)).toEqual(["doc:2"]);
        expect(index.has(onlyInI9)).toBe(true);
        const removed = index.sweep();
        expect(removed).toBe(14); // 16 I-9 nodes minus the shared license object and its array
        expect(index.has(onlyInI9)).toBe(false);
        expect(index.has(target)).toBe(true);
      }),
    );
  });

  it("projects to facts: recursive Datalog finds holders, and as-of reads see the past", async () => {
    const policy = await run(Jsh.policy(unkeyedPolicy));
    const i9Doc = await run(Jsh.index(policy, i9("000-00-0000", license)));
    const bgDoc = await run(Jsh.index(policy, backgroundCheck(license)));
    const bgEdited = await run(
      Jsh.index(policy, backgroundCheck({ ...license, expires: "2031-04-30" })),
    );
    const target = await run(Jsh.fragment(policy, license));
    const rootAttribute = ":doc/body-jsh";

    const holdersOf = (basis?: { readonly recordedPosition: number }) =>
      Effect.gen(function* () {
        const t = yield* Triples;
        const { results } = yield* t.queryAll(
          {
            find: ["?doc"],
            where: [
              ["?doc", rootAttribute, "?root"],
              ["contains", "?root", target],
            ],
            rules: [
              { name: "contains", body: [["?x", Jsh.ChildAttribute, "?y"]] },
              {
                name: "contains",
                body: [
                  ["?x", Jsh.ChildAttribute, "?z"],
                  ["contains", "?z", "?y"],
                ],
              },
            ],
          },
          basis ? { basis } : undefined,
        );
        return results.map((r) => r["?doc"]).sort();
      });

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const t = yield* Triples;
        const written = new Set<string>();
        const write = (indexed: Jsh.IndexedJson, entityId: string) => {
          const inputs = Jsh.toTripleInputs(indexed, { entityId, rootAttribute }, (p, c) =>
            written.has(`${p}>${c}`),
          );
          for (const [p, c] of indexed.edges) written.add(`${p}>${c}`);
          return t.assertBatch(inputs);
        };

        yield* write(i9Doc, "doc:i9");
        const bgFacts = yield* write(bgDoc, "doc:bg");
        const before = yield* t.currentPosition();

        // Edit the background check so it no longer holds the original license.
        const rootFact = bgFacts.find((f) => f.attribute === rootAttribute)!;
        yield* t.retract(rootFact.id);
        yield* write(bgEdited, "doc:bg");

        return {
          now: yield* holdersOf(),
          earlier: yield* holdersOf({ recordedPosition: before }),
        };
      }).pipe(Effect.provide(KvTriples.layer)),
    );

    expect(result.earlier).toEqual(["doc:bg", "doc:i9"]);
    expect(result.now).toEqual(["doc:i9"]);
  });

  it("measures storage overhead on a realistic corpus", async () => {
    // Worst case for sharing: stamp every object except the license with the
    // document number so nothing else can dedupe.
    const stamp = (value: unknown, n: number): unknown =>
      Array.isArray(value)
        ? value.map((v) => stamp(v, n))
        : typeof value === "object" && value !== null && !("issuingAuthority" in value)
          ? Object.fromEntries([
              ...Object.entries(value).map(([k, v]) => [k, stamp(v, n)] as const),
              ["docNo", n],
            ])
          : value;

    const measure = async (hasher: Jsh.SubhashHasher, unique: boolean) => {
      const policy = await run(Jsh.policy({ hasher }));
      const index = Jsh.makeMemoryIndex();
      const docs = 1000;
      let jsonBytes = 0;
      let hashedNodes = 0;
      const started = performance.now();
      for (let i = 0; i < docs; i++) {
        // 100 distinct licenses, each reused by ten documents.
        const block = { ...license, number: `D${String(i % 100).padStart(7, "0")}` };
        const doc =
          i % 2 === 0 ? i9(`000-00-${String(i).padStart(4, "0")}`, block) : backgroundCheck(block);
        const indexed = await run(Jsh.index(policy, unique ? stamp(doc, i) : doc));
        jsonBytes += indexed.canonicalBytes;
        hashedNodes += indexed.nodes.size;
        index.put({ factId: `f${i}`, entityId: `doc:${i}`, attribute: ":doc/body" }, indexed);
      }
      const elapsed = performance.now() - started;
      const stats = index.stats();
      expect(stats.holders).toBe(docs);
      expect(stats.nodes).toBeLessThanOrEqual(hashedNodes);
      return {
        mode: hasher.mode,
        sharing: unique ? "license only" : "realistic",
        avgJsonBytes: Math.round(jsonBytes / docs),
        hashedNodesPerDoc: hashedNodes / docs,
        storedNodesPerDoc: stats.nodes / docs,
        storedEdgesPerDoc: stats.edges / docs,
        // Rows: one per node, edge and holder; projected as facts this is
        // nodes - 1 + edges + 1 facts per document before dedup.
        factsPerDocIfProjected: (stats.edges + stats.holders) / docs,
        estimatedIndexBytesPerJsonByte: +(stats.estimatedBytes / jsonBytes).toFixed(2),
        msPerDoc: +(elapsed / docs).toFixed(3),
      };
    };

    const keyedHasher = Jsh.keyed(await hmacKey("tenant-a.v1", "tenant-a-secret"));
    const rows = [
      await measure(Jsh.unkeyed, false),
      await measure(Jsh.unkeyed, true),
      await measure(keyedHasher, false),
      await measure(keyedHasher, true),
    ];
    if (process.env["JSH_REPORT"]) console.info(JSON.stringify(rows, null, 2));
  });
});
