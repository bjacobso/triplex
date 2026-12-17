import { describe, expect, it } from "vitest";
import { Effect } from "effect";
import { Triples, EntityId, KvTriples, boolean } from "../../src/index.js";
import { World, Simulation, make } from "../../src/derivation/index.js";

const fixture = Effect.gen(function* () {
  const t = yield* Triples;
  const flag = { entityId: EntityId.make("room"), attribute: ":room/flag", value: boolean(true) };
  const saved = yield* t.assert({ ...flag, validFrom: 200, validTo: 300 });
  const world = yield* World.capture(t, { configSnapshot: "A", validAt: 150 });
  const rule = yield* make({
    name: "review",
    configSnapshot: "A",
    identity: ["?room"],
    query: { find: ["?room"], where: [["?room", ":room/flag", true]] },
  });
  return { world, rule, flag, saved, t };
});

describe("simulation", () => {
  it("forks, advances, expires masks and leaves the live journal alone", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { world, rule, flag, saved, t } = yield* fixture;
          const root = yield* Simulation.start(world, rule);
          const timeline = yield* Simulation.replay(root, 350);
          expect(
            timeline.map((frame) => [frame.result.basis.validAt, frame.result.candidates.length]),
          ).toEqual([
            [200, 1],
            [300, 0],
            [350, 0],
          ]);
          yield* Effect.flip(Simulation.replay(root, 350, 2));
          const hypothetical = { ...flag, validTo: 180 };
          const left = yield* root.edit({ assertions: [hypothetical] });
          hypothetical.validTo = 159;
          expect(left.impact.added).toHaveLength(1);
          expect(left.result.candidates[0]?.sources[0]?.hypothetical).toBe(true);
          expect((yield* left.advanceTo(160)).result.candidates).toHaveLength(1);
          expect((yield* left.advanceTo(180)).result.candidates).toHaveLength(0);
          expect((yield* root.advanceTo(160)).result.candidates).toHaveLength(0);
          const right = yield* root.advanceTo(200);
          const hidden = yield* right.edit({ retractions: [saved.id] });
          expect(hidden.impact.removed).toHaveLength(1);
          expect((yield* hidden.advanceTo(300)).impact.removed).toHaveLength(0);
          yield* Effect.flip(hidden.advanceTo(199));
          yield* Effect.flip(hidden.edit({ retractions: [saved.id] }));
          expect(yield* t.currentPosition()).toBe(world.basis.recordedPosition);
          yield* t.retract(saved.id);
          expect((yield* root.advanceTo(200)).result).toEqual(right.result);
        }),
      ).pipe(Effect.provide(KvTriples.layer)),
    );
  });
  it("retains a scheduled base start when the overlay initially has no candidates", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { world, rule } = yield* fixture;
          expect((yield* world.evaluate(rule, {})).nextTemporalBoundary).toBe(200);
        }),
      ).pipe(Effect.provide(KvTriples.layer)),
    );
  });
});
