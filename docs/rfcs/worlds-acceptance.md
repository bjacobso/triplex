# Pinned worlds acceptance matrix and implementation plan

**Proposed tests for the [worlds RFC](./worlds.md).** These are expected outcomes. No row
claims a passing test. The first group exercises existing public APIs. Subsequent groups
require new work. Record unsupported cases separately from failures and passes.

## First executable fixture

Use two library branches with distinct groups and bookings. At P, group G has 16 members,
booking B references G, and no waiver covers G today. A second booking in the other branch
references a group of 8 members. A waiver for G covers the half-open interval [200, 300) in epoch
milliseconds. Use V = 150. Define review as membership above a threshold and no active waiver.
Keep membership fixed and positive. A missing group is an invalid fixture.

For initial tests express each threshold as a separate structural derivation and use the
booking ID as candidate identity. A candidate means review. Compute expected IDs separately
with plain comparisons and sets. Test release selection through configuration in a later step.
Run each case on a fresh scope with a fixed seed and record the actual commit position.

| ID  | Exercise now                                                                                                                                          | Expected observation                                                                                                                                                        |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | Evaluate thresholds 20 and 10 at P, with and without a temporary waiver starting at 150.                                                              | The four results for B match the RFC table. The other branch is unchanged. No new journal entry or durable waiver.                                                          |
| B2  | Evaluate threshold 10 at 199, 200, 299 and 300.                                                                                                       | B appears, disappears, stays absent and reappears. The next relevant edge is discoverable even while the answer set is empty.                                               |
| B3  | Temporarily retract the active waiver at 250. Repeat with the same pin.                                                                               | B reappears in both simulations. The stored waiver remains visible. A missing retraction target fails explicitly.                                                           |
| B4  | Change membership to 24 after P. Replay B1 and separately evaluate the new head.                                                                      | The old candidate sets and provenance are unchanged. B now needs review under both thresholds at 150.                                                                       |
| B5  | Reject a command after inspecting its staged journal and operational entry in a validator. Retry with rejection removed.                              | The failed attempt leaves neither receipt nor work. The retry succeeds once. A duplicate identifies that transaction. Disable independent rejection auditing for this case. |
| B6  | In a fresh fixture with no waiver at any time, race two writers using the same absence precondition on G's waiver attribute and distinct command IDs. | At most one waiver survives. With both writers healthy one succeeds. Inspect the winner's receipt, the loser's missing receipt and the journal.                             |

Extend the operational rollback cases in `packages/testkit/src/commitValidatorCases.ts` for
B5. Inspect the attempted envelope through the validator's transaction metadata and check the
receipt through the public journal after rollback. For B6, extend the concurrent
`AttributeAbsent` case in `packages/testkit/src/index.ts` with command IDs and journal checks.

B6 tests a direct precondition. It does not prove protection for reverse links. Coordinate
concurrent sessions with barriers, never sleep to guess the interleaving. For a serialized
driver, allow the second transaction to observe the winner. Never require two writers to
hold the same exclusive lock simultaneously.

## Proposed policy requirements

| ID  | Scenario                                                                                                                                      | Acceptance condition                                                                                                                                                                                   |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1  | Initialize an empty rule catalogue and repeat local IDs under another scope.                                                                  | Normal writes work. Cross-scope reads and forged derived records cannot influence a result.                                                                                                            |
| P2  | Publish two immutable releases, then switch one scope.                                                                                        | Reject undeclared paths, protected inputs, invalid types and cycles. Old pins resolve the prior release. Define missing scalar input separately from a proven empty set.                               |
| P3  | Stage a booking and its group in either order. Include a result that must commit inline.                                                      | The result sees the complete state and shares the business position. Validator rejection removes both.                                                                                                 |
| P4  | Advance a virtual clock across a zoned calendar deadline without a business write.                                                            | Check one millisecond before and exactly at the boundary. Catch-up after downtime retains the effective instant. Exercise daylight-saving gaps and folds with an explicit disambiguation rule.         |
| P5  | Change a branch rule affecting 2,000 bookings through groups. Limit background pages to 17 results and crash between pages.                   | Evaluation at the source cut is complete. Any deferred work is durable with the cause. After drain every target agrees with full evaluation and retains its source position. No duplicate transitions. |
| P6  | A review requirement depends on a group condition and absence of an incoming waiver link. Insert a new waiver record between read and commit. | Reject a stale plan or serialize it before the waiver. An unrelated waiver never clears the requirement. The application owns review creation.                                                         |
| P7  | Compare stored and evaluated results during backlog, after convergence and after a correction.                                                | Stored history identifies the actual write and calculation cuts. Evaluated results carry no fabricated revision. A pin before correction reproduces the prior answer.                                  |
| P8  | Resume a paged feed through inline, scheduled and deferred updates.                                                                           | Rebuilding by affected booking yields the same ordered revisions as direct history, even when another entity triggered the change.                                                                     |
| P9  | Retire a booking, then test sensitive-value erasure separately.                                                                               | Retirement withdraws current results while retaining valid prior history. Access restrictions still cover old pins, explanations and temporary evidence.                                               |
| P10 | Drop the commit reply and restart before resolving it. Repeat with a paused worker from an older release.                                     | One durable outcome per command. No duplicate work or stale overwrite. A timeout alone cannot establish failure.                                                                                       |
| P11 | Present the comparison to a caller.                                                                                                           | Return scope, pin, effective time, release, changed subjects and permitted evidence. Clearly distinguish hypothetical results from committed revisions.                                                |

## Proposed simulation requirements

| ID  | Scenario                                                                                             | Acceptance condition                                                                                                                               |
| --- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | Compare facts only, release only and both against a recomputed baseline.                             | Explain changes by stable subject and rule key. Distinguish a delayed stored projection from a rule change.                                        |
| S2  | Hold the evaluation clock fixed while commit timestamps increase, then move it backward and forward. | No premature deadline. Preserve logical order for ties. A command at a boundary sees its complete state before evaluating that boundary.           |
| S3  | Fork twice at P. Add a waiver in one child, advance both clocks and change live membership.          | Only the intended child sees the waiver. No live callbacks, journal entries, emissions or checkpoint movement. Reject incompatible cursors.        |
| S4  | Backdate a correction across two processed deadlines and replay from the original input sequence.    | Recomputed spans match exhaustive evaluation at each edge. An earlier knowledge cut is unchanged. Applying a proposal rechecks live dependencies.  |
| S5  | Generate short action sequences and replay across engines.                                           | Compare normalized results after every step against an independent fixture evaluator. Preserve the failing seed and shortest reproducing sequence. |

## Stress protocol

Keep small deterministic examples in shared conformance. Run the larger workloads separately.
These sizes are proposed inputs. Establish baseline distributions before setting latency gates.

| Workload         | Proposed sweep                                                                                      | What to record                                                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Related bookings | 10, 2,000, 10,000 and 100,000 per group                                                             | Exact changed set, rows visited, evaluation time, peak memory and drain lag                           |
| Sparse changes   | One affected booking among up to one million unrelated assertions                                   | Reads and allocations as unrelated history grows                                                      |
| Contention       | 1, 10 and 100 writers on shared and disjoint groups                                                 | Committed commands, conflicts, retries, unresolved outcomes and tail latency                          |
| Replay           | 10 releases, 100 isolated scenarios, 365 virtual days, 100 repeats of a fixed seed in separate runs | Deterministic result and proof digests, missed boundaries, leaked writes and resource use after close |

Record the revision, engine and driver versions, machine, seed, shape, concurrency, warmup,
sample count and cache state. Separate setup, capture, overlay copy, execution, publication
and recovery. Compare like workloads. A shared KV overlay measures the cost of that path even
when SQLite supplies the base facts. For cross-engine comparisons map generated IDs back to
fixture identities while checking actual references within each run.

## Implementation sequence

1. **This PR** asks for review of the semantic boundary and the first fixture. No runtime changes.
2. **Conformance** adds B1–B6 to the testkit or integration fixtures where multi-session
   coordination is necessary. Reuse existing cases when they already prove the outcome.
   Run KV, SQLite and PostgreSQL. Resolve discrepancies before refactoring.
3. **Baseline** adds opt-in workload generation under `test/stress`. Publish reproducible commands
   and measurements for existing paths. Start with small and sparse fan-out.
4. **Shared planning** extracts one operation at a time behind existing public APIs. Verify
   journal ordering, validator views, negative reads, ambient SQL rollback and duplicate races.
   Stop if an adapter needs an unbounded scan or loses a transactional guarantee.
5. **Pinned views** adds scoped capture, time selection and a single temporary overlay.
   Require B1–B4 through both paths and explicit failures for expired views and scope mismatch.
   Review the public API and add a Changeset before exposing it.

Only then consider multi-step simulation, policy publication, new backend packages and a
separately deployed adapter. Keep Cloudflare and FoundationDB compiling with their existing
tests under the [backend policy](../current-state.md#backend-and-api-policy).
