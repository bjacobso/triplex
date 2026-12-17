# Pinned booking review baseline

Build the public package with `pnpm build`. From the repository root, run each shape in
a fresh process. The arguments are backend, booking count, shape and measured samples.
PostgreSQL requires a different empty, disposable PG_BENCH_URL for each invocation.
The benchmark writes seed data and leaves it in that database.

```sh
pnpm -C test/stress benchmark:worlds kv 2000 dense 5
pnpm -C test/stress benchmark:worlds sqlite 2000 sparse 5
pnpm -C test/stress benchmark:worlds postgres 2000 dense 5
```

The dense shape assigns every booking to the target group. The sparse shape assigns
only booking zero. Both simulate one group flag at a fixed cut and check the entire
candidate set and unchanged live position after each evaluation. Increase booking count
independently of result size in the sparse shape to expose copying costs.

## First run

Base f6ba14e, Triplex 0.5.0 runtime, macOS arm64 M2 Max, Node 24.13.0, local PostgreSQL 17.11,
in-memory SQLite and KV. One warmup, five sequential samples, 2,000 bookings per process.
Times include base reads, copying and private KV evaluation. They exclude setup and checks.
JSON includes all samples and the process high-water memory mark including setup.

| Source     | Dense median / max (ms) | Sparse median / max (ms) |
| ---------- | ----------------------: | -----------------------: |
| KV         |           344.5 / 553.2 |            196.1 / 229.9 |
| SQLite     |           199.6 / 208.9 |             92.3 / 106.1 |
| PostgreSQL |           211.6 / 236.6 |             89.8 / 105.3 |

Five samples make the nearest-rank p95 the maximum. Treat these as reproduction data.
The common evaluator still copies dependencies for a single match. Use repeated runs
and more samples before drawing conclusions about tail latency or engine performance.
