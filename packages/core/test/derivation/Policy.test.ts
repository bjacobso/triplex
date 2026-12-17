import { Effect } from "effect";
import { describe, it, expect } from "vitest";
import { Triples, KvTriples, EntityId, boolean, number } from "../../src/index.js";
import { World, Policy } from "../../src/derivation/index.js";

const required = {
  key: "review",
  cases: [
    { when: { waived: true }, code: "EXEMPT" },
    { when: { large: true, waived: false }, code: "REVIEW" },
  ],
  otherwise: "CLEAR",
} as const;
const policy = (threshold: number): Policy.Input => ({
  configSnapshot: "library-" + threshold,
  subjects: { find: ["?subject"], where: [["?subject", ":group/size", "?n"]] },
  conditions: {
    large: {
      find: ["?subject"],
      where: [
        ["?subject", ":group/size", "?n"],
        [">", "?n", threshold],
      ],
    },
    waived: { find: ["?subject"], where: [["?subject", ":group/waiver", true]] },
  },
  requirements: [required],
});
describe("read-only policy", () => {
  it("compares releases at a single cut and explains absence without inventing evidence", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const t = yield* Triples;
          const entityId = EntityId.make("library:g");
          const waiver = { entityId, attribute: ":group/waiver", value: boolean(true) };
          yield* t.assertBatch([
            { entityId, attribute: ":group/size", value: number(16), validFrom: 0 },
            { ...waiver, validFrom: 200, validTo: 300 },
          ]);
          const position = yield* t.currentPosition();
          const a = yield* Policy.define(policy(20));
          const b = yield* Policy.define(policy(10));
          expect(a.policyId).not.toBe(b.policyId);
          expect((yield* Policy.define(policy(10))).policyId).toBe(b.policyId);
          const capture = (configSnapshot: string) =>
            World.capture(t, { configSnapshot, recordedPosition: position, validAt: 150 });
          const first = yield* capture(a.configSnapshot);
          const second = yield* capture(b.configSnapshot);
          yield* Effect.flip(a.evaluate(second));
          expect((yield* a.evaluate(first)).decisions[0]?.code).toBe("CLEAR");
          const baseline = yield* b.evaluate(second);
          expect(baseline.nextTemporalBoundary).toBe(200);
          expect(baseline.decisions).toMatchObject([
            {
              subject: entityId,
              requirement: "review",
              code: "REVIEW",
              matchedCase: 1,
              evidence: [
                { condition: "large", revision: expect.stringMatching(/^sha256-/) },
                { condition: "waived", revision: null },
              ],
            },
          ]);
          for (const [p, v] of [
            [a, first],
            [b, second],
          ] as const) {
            const preview = yield* p.evaluate(v, [waiver]);
            expect(preview.hypothetical).toBe(true);
            expect(preview.decisions[0]?.code).toBe("EXEMPT");
          }
          expect((yield* b.evaluate(yield* second.at(200))).decisions[0]?.code).toBe("EXEMPT");
          expect(yield* t.currentPosition()).toBe(position);
          yield* t.assert({ ...waiver, validFrom: 120 });
          expect(yield* b.evaluate(second)).toEqual(baseline);
        }),
      ).pipe(Effect.provide(KvTriples.layer)),
    );
  });
  it("rejects cycles, duplicate keys and dynamic dependencies", async () => {
    const input = policy(10);
    for (const bad of [
      {
        ...input,
        requirements: [{ ...required, cases: [{ when: { review: true }, code: "LOOP" }] }],
      },
      { ...input, requirements: [required, required] },
      {
        ...input,
        subjects: { find: ["?subject"], where: [["?subject", "?attribute", true]] as const },
      },
    ])
      expect(await Effect.runPromise(Effect.flip(Policy.define(bad)))).toBeInstanceOf(
        Policy.InvalidPolicy,
      );
  });
});
