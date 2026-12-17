/** Run against an empty, disposable database. See test/stress/worlds.md. */
import assert from "node:assert/strict";
import { arch, cpus, platform } from "node:os";
import { Effect } from "effect";
import { boolean, EntityId, KvTriples, string, Triples } from "@triplex-build/triplex";
import { SqliteTriples } from "@triplex-build/triplex/sqlite";
import { PgTriples } from "@triplex-build/triplex/postgres";
import * as D from "@triplex-build/triplex/derivation";

const [backend = "kv", count = "2000", density = "dense", repetitions = "5"] =
  process.argv.slice(2);
const size = Number(count),
  samples = Number(repetitions);
assert(Number.isSafeInteger(size) && size > 0 && size <= 1_000_000);
assert(Number.isSafeInteger(samples) && samples > 0 && samples <= 100);
assert(density === "dense" || density === "sparse");
assert(backend === "kv" || backend === "sqlite" || backend === "postgres");
const url = process.env["PG_BENCH_URL"];
if (backend === "postgres" && !url)
  throw new Error("Set PG_BENCH_URL to an empty disposable database");
const layer =
  backend === "kv"
    ? KvTriples.layer
    : backend === "sqlite"
      ? SqliteTriples.layerMemory
      : PgTriples.layerFromUrl(url!);
const program = Effect.gen(function* () {
  const t = yield* Triples;
  assert.equal(yield* t.currentPosition(), 0, "use an empty database");
  const expected = density === "dense" ? size : 1;
  const definition = yield* D.make({
    name: "review",
    configSnapshot: "v1",
    identity: ["?booking"],
    query: {
      find: ["?booking"],
      where: [
        ["?booking", ":booking/group", "?g"],
        ["?g", ":group/review", true],
      ],
    },
  });
  const start = performance.now();
  for (let offset = 0; offset < size; offset += 500) {
    yield* t.assertBatch(
      Array.from({ length: Math.min(size - offset, 500) }, (_, i) => ({
        entityId: EntityId.make("booking-" + (offset + i)),
        attribute: ":booking/group",
        value: string(offset + i < expected ? "target" : "other"),
        validFrom: 0,
      })),
    );
  }
  const basis = { recordedPosition: yield* t.currentPosition(), validAt: 150 };
  const setupMs = performance.now() - start;
  assert.equal((yield* D.evaluate(t, definition, { basis })).candidates.length, 0);
  const timings: number[] = [];
  for (let i = 0; i <= samples; i++) {
    const begin = performance.now();
    const result = yield* D.Overlay.evaluateOverlay(t, definition, {
      basis,
      overlay: {
        assertions: [
          { entityId: EntityId.make("target"), attribute: ":group/review", value: boolean(true) },
        ],
      },
    });
    if (i > 0) timings.push(performance.now() - begin);
    const actual = new Set(result.candidates.map((c) => c.identity["?booking"]));
    assert.equal(result.candidates.length, expected);
    for (let j = 0; j < expected; j++) assert(actual.has("booking-" + j));
    assert.equal(yield* t.currentPosition(), basis.recordedPosition);
  }
  const sorted = [...timings].sort((a, b) => a - b);
  const percentile = (p: number) => sorted[Math.ceil(p * samples) - 1];
  console.log(
    JSON.stringify({
      backend,
      size,
      density,
      expected,
      setupMs,
      warmups: 1,
      overlayMs: timings,
      p50Ms: percentile(0.5),
      p95Ms: percentile(0.95),
      peakProcessKiB: process.resourceUsage().maxRSS,
      node: process.version,
      platform: platform(),
      arch: arch(),
      cpu: cpus()[0]?.model,
    }),
  );
});
await Effect.runPromise(program.pipe(Effect.provide(layer)));
