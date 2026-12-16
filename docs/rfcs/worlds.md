# RFC: pinned worlds and portable transaction planning

**Proposed for discussion.** This document changes no exports, storage formats or release
commitments. The [acceptance matrix and implementation plan](./worlds-acceptance.md) define
how to test it. See [current state](../current-state.md) for what ships today.

## Decision requested

Use one immutable description of the inputs to a decision, called a **world**, across historical
reads, hypothetical evaluation and transaction planning. Share the rules for evaluating changes
between the KV and adapter implementations. Keep final conflict checks and durable publication
inside the backend's atomic boundary.

Start with one pinned read and one temporary set of changes. Keep the existing public runtime
builders and package distribution while testing this design. Defer a new driver interface until
the tests identify which operations a backend can actually delegate.

## A decision that can go stale

A library lends a room to a group. A booking under release A needs review when the group has
more than 20 members and there is no active waiver. Release B lowers the threshold to 10.
At position 42 the group has 16 members. A waiver would take effect tomorrow.

| At position 42, evaluated today  | Release A | Release B |
| -------------------------------- | --------- | --------- |
| Recorded facts only              | Clear     | Review    |
| Suppose the waiver started today | Clear     | Clear     |

All four answers must use the same recorded facts. A later change to the group must leave the
comparison reproducible. Tomorrow's waiver changes the answer under B even with no new write.
A host that wants to open a review must first check that another writer hasn't already granted
a waiver. No waiver ID existed to guard when the host first looked.

This example separates three questions. A stored result tells us what a previous run recorded.
Evaluation computes what follows from a particular release and basis. Simulation changes selected
inputs and compares two evaluations. Compare a stored result with its own recomputation first,
so a delayed projection cannot masquerade as the effect of a new rule.

## What exists today

- [Database preview](../database.md) compiles a single advisory command. It skips commit
  validators. Builder reads observe persisted data. This proposal preserves those semantics.
- [Derivation overlays](../derivations.md) copy fixed dependency attributes into a temporary KV
  index. They support hypothetical provenance and reject unsupported definitions explicitly.
- [Commit validators](../commit-validators.md) already see before and after views inside a
  transaction. [The runner](../runner.md) replays temporal boundaries and delivers durable
  batches after commit. A handler cannot make its work part of an earlier commit.
- [Runtime composition](../custom-runtimes.md) offers `Runtime.fromKv` and `Runtime.define`.
  The KV and adapter paths implement much of the same transaction logic independently.

## World identity and lifetime

Capture a world inside an Effect scope. Resolve the database scope including generation, one
committed position P, one valid instant V and an immutable configuration release, if configured.
Resolve a mutable release reference at P. If a host supplies a different release explicitly,
label it as a comparison input. Fail when the release cannot be resolved. A position of zero
is a valid empty cut.

| Operation         | Proposed observable behavior                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Capture           | Resolve the head once, or validate the requested cut. Return the resolved inputs with the view.                                              |
| Read              | Entity, match, query, journal and explanation reads share the cut. Bind cursors to their inputs and reject reuse across incompatible worlds. |
| Change valid time | Derive another view at the same P and release. Never resample the live head.                                                                 |
| Overlay           | Apply temporary assertions and retractions to a child view. Give temporary evidence deterministic identities in a separate namespace.        |
| Compare           | Match results by scope, stable rule key and subject. Report code changes, evidence changes, additions and withdrawals separately.            |
| Close             | Release any backend resources. Further use fails. A later reopen must verify generation, access and retention again.                         |

A world is a scoped view within a database. It does not provision a database, grant access or
bypass erasure. An unavailable pin fails explicitly. Current authorization and removal restrictions
still apply to old cuts. Persist only the reproducible inputs needed by the host. Keep protected
data out of diffs, proofs, job payloads and errors.

For a future sequence of simulated commands, identify each step by the base world and ordered
changes. A virtual clock drives boundaries without sleeping. Each step sees all preceding steps
in that scenario. Never issue a durable receipt, move a checkpoint, deliver a handler or emit a
live change during simulation. Applying an approved proposal submits a fresh command through the
live transaction path. A simulated result cannot authorize a write.

## Where the transaction boundary belongs

A backend can hold a native transaction throughout planning or stage against an immutable
snapshot and validate it at submission. Both paths must produce the same observable result.

1. Check command identity in the selected scope. Capture the before view and establish the
   attempted position, IDs and timestamp using the backend's transaction rules.
2. Core applies all business operations to a temporary view, checks preconditions against the
   before view and evaluates constraints over the complete proposed state. Preserve operation
   order in the journal. Preserve existing handling of unjournaled system writes.
3. If a host requires derived records in this commit, compute them from the complete business
   view under a pinned rule release. Stage them and any durable follow-up work before final
   validation. Keep the dependency direction explicit to prevent results feeding themselves.
4. Stage the journal and command claim. Run existing validators over the exact before and after
   views, including operational changes. Rejecting the attempt rolls back its facts, receipt,
   work and position allocation. Separately configured rejection auditing remains independent.
5. The backend verifies the protected inputs and publishes atomically. If it cannot honor the
   position, clock or inputs observed by validation, discard the plan. Never substitute a new
   timestamp after evaluating a deadline. A successful response identifies the committed cut.

Start with a guard covering **every relevant mutation** in the scope. A journal head alone is
insufficient if an unjournaled write can invalidate a read. A native serializable transaction
or a revision advanced by every participating writer can provide that guard. A narrower guard
must protect empty scans, incoming links, range membership, release selection and operational
reads as well as rows found by ID. Reject a stale negative observation even when all returned
rows still exist. Concurrency improvements need evidence from the
[invariant scope investigation](./tx1-invariant-scope-investigation.md).

| Submission outcome            | Caller-visible rule                                                                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Duplicate command             | Return the existing typed duplicate outcome with the original transaction ID. Discard staged changes.                                              |
| Rejected or definite conflict | No partial state. Preserve the reason. Never silently replay arbitrary host callbacks.                                                             |
| Lost acknowledgement          | Resolve by durable identity. If resolution is inconclusive, surface uncertainty and allow reconciliation. Never infer rollback from timeout alone. |

Interruption before submission must abort. Once submission can have reached storage, preserve
the identity needed for recovery. For commands without a durable ID, the protocol for resolving
an uncertain outcome is an open question. Preserve ambient PostgreSQL transaction ownership,
including rollback of host rows alongside Triplex writes.

## What each layer owns

| Layer            | Responsibility                                                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core             | Basis resolution, transaction planning, shared validation, temporal semantics, provenance and deterministic comparison                                                      |
| Storage          | Consistent views, indexed fact and journal access, ordered publication, isolation, command uniqueness and recovery                                                          |
| Query engine     | Validated Datalog, typed ordering and stable pagination. Native execution may decline a plan before execution only when an equivalent bounded evaluator exists.             |
| Policy evaluator | Immutable rule definitions, declared dependencies, time boundaries and results. A condition reads facts. A requirement can read conditions and describes work for the host. |
| Host             | Authorization, choosing a release, permitted simulation inputs, approval and external effects                                                                               |

Keep indexed journal seeks, precondition lookups and operational entries as explicit performance
requirements. Shrinking a TypeScript interface by replacing these with unbounded scans would
make the design worse. A first prototype can use existing adapters. New physical engines and
separate npm packages are independent decisions.

## Decisions to revisit after the prototype

- Can a shared planner preserve exact validator observations and host-owned SQL rollback without
  making all drivers emulate an interactive transaction?
- Which reads can use an immutable position alone, and which require a held snapshot or revision
  guard? Measure how long the prototype retains resources.
- Does copying fixed dependencies still work when only one booking changes among a million
  unrelated records? Measure input visits and memory before selecting a branch representation.
- Which result types require synchronous publication? Use deferred materialization when a fresh
  evaluation is sufficient. An inline guarantee needs explicit bounds and a defined overflow rule.
