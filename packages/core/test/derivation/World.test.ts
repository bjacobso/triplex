import { describe, it, expect } from "vitest";
import { Effect } from "effect";
import { KvTriples, Triples, EntityId, string } from "../../src/index.js";
import { World, make } from "../../src/derivation/index.js";

describe("World", () => {
  it("pins zero, reads only the captured store and closes all time views", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* Triples;
        const id = EntityId.make("room");
        const query = { find: ["?room"], where: [["?room", ":room/state", "open"]] } as const;
        const escaped = yield* Effect.scoped(
          Effect.gen(function* () {
            const options = { validAt: 100, configSnapshot: "A" };
            const zero = yield* World.capture(store, options);
            expect(zero.basis.recordedPosition).toBe(0);
            yield* store.assert({
              entityId: id,
              attribute: ":room/state",
              value: string("open"),
              validFrom: 0,
            });
            expect(yield* zero.entity(id)).toEqual([]);
            expect((yield* zero.queryAll(query)).results).toEqual([]);
            const current = yield* World.capture(store, options);
            expect(yield* current.match({ entityId: id })).toHaveLength(1);
            const other = yield* make({
              name: "open",
              configSnapshot: "B",
              identity: ["?room"],
              query,
            });
            expect((yield* Effect.flip(current.evaluate(other))).message).toMatch(/snapshot/);
            yield* Effect.flip(zero.at(-1));
            yield* Effect.flip(World.capture(store, { ...options, recordedPosition: 9 }));
            return (yield* current.at(200)).entity(id);
          }),
        );
        expect((yield* Effect.flip(escaped)).message).toMatch(/closed/);
      }).pipe(Effect.provide(KvTriples.layer)),
    );
  });
});
