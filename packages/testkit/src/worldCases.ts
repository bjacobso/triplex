import { Effect } from "effect";
import { boolean, EntityId, number, string, Triples } from "@triplex-internal/core";
import * as D from "@triplex-internal/core/derivation";
import type { ConformanceCase } from "./index.js";

const rule = (threshold: number) =>
  D.make({
    name: "booking-review",
    configSnapshot: "review-" + threshold,
    identity: ["?booking"],
    query: {
      find: ["?booking"],
      where: [
        ["?booking", ":booking/group", "?group"],
        ["?group", ":group/size", "?size"],
        [">", "?size", threshold],
        ["not", ["?group", ":group/waiver", true]],
      ],
    },
  });

const check = (ok: boolean, reason: string) => (ok ? Effect.void : Effect.fail(new Error(reason)));

// B1–B4 share one source cut. Exact IDs also check the unrelated booking.
export const worldCase: ConformanceCase = {
  name: "pinned booking reviews survive hypothetical edits and a later correction",
  run: Effect.scoped(
    Effect.gen(function* () {
      const t = yield* Triples;
      const group = EntityId.make("conf:world:G");
      const waiver = { entityId: group, attribute: ":group/waiver", value: boolean(true) };
      const size = (n: number) => ({
        op: "assert" as const,
        entityId: group,
        attribute: ":group/size",
        value: number(n),
        validFrom: 0,
      });
      const seed = yield* t.transact([
        {
          op: "assert",
          entityId: EntityId.make("conf:world:B"),
          attribute: ":booking/group",
          value: string(group),
          validFrom: 0,
        },
        {
          op: "assert",
          entityId: EntityId.make("conf:world:C"),
          attribute: ":booking/group",
          value: string("conf:world:H"),
          validFrom: 0,
        },
        size(16),
        { ...size(8), entityId: EntityId.make("conf:world:H") },
        { op: "assert", ...waiver, validFrom: 200, validTo: 300 },
      ]);
      const a = yield* rule(20);
      const b = yield* rule(10);
      const capture = (d: D.Definition) =>
        D.World.capture(t, { validAt: 150, configSnapshot: d.configSnapshot });
      const worlds = [yield* capture(a), yield* capture(b)];
      const read = (
        d: D.Definition,
        validAt: number,
        overlay?: D.Overlay.Overlay,
        recordedPosition = seed.position,
      ) => {
        const basis = { recordedPosition, validAt };
        const direct = overlay
          ? D.Overlay.evaluateOverlay(t, d, { basis, overlay })
          : D.evaluate(t, d, { basis });
        return Effect.gen(function* () {
          const world =
            recordedPosition === seed.position ? worlds[d === a ? 0 : 1]! : yield* capture(d);
          const view = yield* world.at(validAt);
          const result = yield* view.evaluate(d, overlay);
          const reference = yield* direct;
          yield* check(
            JSON.stringify(result) === JSON.stringify(reference),
            "view diverged from explicit basis",
          );
          return result;
        });
      };
      const expect = (e: D.Evaluation, needed: boolean) =>
        check(
          needed
            ? e.candidates.length === 1 && e.candidates[0]!.identity["?booking"] === "conf:world:B"
            : e.candidates.length === 0,
          "unexpected review set at " +
            JSON.stringify(e.basis) +
            " under " +
            e.definition.configSnapshot,
        );
      const compare = Effect.gen(function* () {
        const early = { assertions: [{ ...waiver, validFrom: 150 }] };
        const baseline = yield* read(b, 150);
        yield* expect(baseline, true);
        yield* expect(yield* read(a, 150), false);
        for (const d of [a, b]) yield* expect(yield* read(d, 150, early), false);
        return baseline.candidates[0]!.revision;
      });
      const revision = yield* compare;
      for (const v of [199, 200, 299, 300]) {
        const e = yield* read(b, v);
        yield* expect(e, v < 200 || v >= 300);
        if (v === 200) yield* check(e.nextTemporalBoundary === 300, "negation hid the expiry wake");
      }
      const undo = { retractions: [seed.triples[4]!.id] };
      const first = yield* read(b, 250, undo);
      yield* expect(first, true);
      yield* check(
        (yield* read(b, 250, undo)).candidates[0]?.revision === first.candidates[0]?.revision,
        "unstable hypothetical evidence",
      );
      yield* expect(yield* read(b, 250), false);
      const missing = yield* Effect.flip(read(b, 250, { retractions: ["missing"] }));
      yield* check(missing instanceof D.Overlay.InvalidOverlayError, "missing retraction accepted");
      yield* check(
        (yield* t.currentPosition()) === seed.position &&
          (yield* t.transactions({ after: seed.position })).transactions.length === 0 &&
          (yield* t.match({ entityId: group, attribute: waiver.attribute }, { validAt: 150 }))
            .length === 0,
        "simulation leaked into live state",
      );
      const correction = yield* t.transact([{ op: "retract", id: seed.triples[2]!.id }, size(24)]);
      yield* check((yield* compare) === revision, "correction changed pinned evidence");
      for (const d of [a, b])
        yield* expect(yield* read(d, 150, undefined, correction.position), true);
    }),
  ),
};
