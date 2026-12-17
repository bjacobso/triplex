# Derivations

Use [Live queries](/live-queries) to observe complete query snapshots across commits and expiry.

`@triplex-build/triplex/derivation` turns structural Datalog results into content-addressed candidates
with explicit identity, provenance, temporal basis, and configuration identity. It is a derived-fact
engine, not a workflow engine: applications decide whether a candidate opens a task, updates a
projection, triggers an integration, or has no operational consequence.

For an accessible example of a placement producing safety-training work, start with [Derived work
and provenance](/concepts#derived-work-and-provenance). This page defines the detailed evaluation,
materialization, reconciliation, and overlay contracts.

## Definitions and candidates

```ts
import * as Derivation from "@triplex-build/triplex/derivation";

const program = Effect.gen(function* () {
  const openTraining = yield* Derivation.make({
    name: "task.site-training",
    configSnapshot: deployedSnapshot.id,
    identity: ["?worker", "?site"],
    query: {
      find: ["?worker", "?site"],
      where: [
        ["?placement", ":placement/worker", "?worker"],
        ["?placement", ":placement/site", "?site"],
        ["not", ["?worker", ":training/site", "?site"]],
      ],
    },
  });

  const evaluation = yield* Derivation.evaluate(triples, openTraining, {
    basis: { validAt: Date.now() },
  });

  return { openTraining, evaluation };
});
```

A definition content-binds its name, complete query, optional result `TypeExpr`, declared identity
projection, discovered dependencies, and config snapshot. Results sharing the declared identity
become one candidate; source provenance from every positive graph path is merged.

Candidate identity is stable across definition revisions. Candidate revision changes when the
definition, config pin, result, or explanation changes. Conflicting results for one identity fail
with a typed error rather than being selected arbitrarily.

Each positive source records its triple ID, assertion transaction ID, and transaction position.
The candidate also retains the pinned bitemporal basis and earliest future `validTo` among its
supporting facts when known.

## Provenance contract

The initial exact-provenance language supports patterns, predicates, and negation. Recursive rules,
disjunction, aggregation, pagination, dynamic attributes, and transaction-binding clauses are
rejected when the engine cannot provide a complete and stable source explanation.

Negation explains that the candidate depended on absence but naturally has no positive source fact
for the missing evidence. `nextTemporalBoundary` compensates for temporal negation by considering
recorded future edges across all fixed dependency attributes, including evidence that currently
suppresses every candidate.

## Reconciliation

`Derivation.reconcile(previous, next)` is a pure diff over stable candidate identity. It returns:

- `added` — a logical candidate appeared;
- `removed` — it no longer applies;
- `changed` — it remains but its revision changed; and
- `unchanged` — both identity and revision are unchanged.

The host translates that diff into domain work. A compliance host might create a durable
requirement occurrence for `added`, satisfy or cancel one for `removed`, revise its explanation for
`changed`, and perform no write for `unchanged`. Triplex deliberately does not define those lifecycle
semantics.

## Materialization

```ts
const inspectMaterialization = Effect.gen(function* () {
  const run = yield* Derivation.Materialization.materialize(triples, openTraining, {
    basis: { validAt: now },
  });

  const state = yield* Derivation.Materialization.current(triples, openTraining, {
    basis: { validAt: now },
  });

  return { run, state };
});
```

Materialization persists immutable candidate revisions and a complete evaluation run as reserved
Triplex entities. A run atomically binds:

- definition and configuration IDs;
- the bitemporal basis;
- candidate membership;
- the latest dependency-relevant source position; and
- the next temporal boundary, including for an empty candidate set.

`current` returns `current`, `stale`, or `unmaterialized`. Stale state retains the last durable
candidates and source position. An unrelated transaction does not make a fixed-dependency run stale.
Definition changes, relevant writes, and a different basis do.

There is no mutable first-writer head race. Runs are ordered by dependency source position and then
their materialization commit position. Stored candidate bodies are schema-decoded and their content
IDs are verified on read. `Materialization.runsQuery` exposes immutable historical membership as
ordinary Datalog.

## Dependency state and temporal wakeups

`Triples.dependencyState(attributes, basis)` reads backend indexes rather than replaying the journal.
It returns the latest assertion-or-retraction commit position and the earliest recorded future
`validFrom` or `validTo` for the fixed attribute set.

Every evaluation and materialized run exposes the conservative `nextTemporalBoundary`, including
empty runs suppressed by negation. The [durable runner](/runner) owns delivery, retries and
boundary replay for registered definitions. It uses the same public dependency planner as live
queries; it does not consume their observation stream.

The schedule is attribute-conservative: an unrelated entity sharing a dependency attribute may
cause an extra wakeup, but recorded future-effective or expiring evidence is not omitted.
Manual materialization remains available for previews and audit projections; callers using it
without the runner own their timer delivery.

## Hypothetical overlays

```ts
const previewChange = Effect.gen(function* () {
  const preview = yield* Derivation.Overlay.evaluateOverlay(triples, openTraining, {
    basis: { validAt: now },
    overlay: {
      assertions: [proposedPlacement, proposedTraining],
      retractions: [supersededFactId],
    },
  });

  return preview;
});
```

Overlay evaluation copies only the definition's fixed dependency attributes at the requested basis
into a private in-memory KV index, applies temporary assertions and visible-fact retractions, and
runs the same structural evaluator. It never mutates the source facts or transaction journal.

Base sources retain their durable IDs. Temporary sources receive deterministic hypothetical content
commitments and are marked `hypothetical: true`, making collect-versus-reuse previews comparable to
committed evaluation without claiming they happened.

An assertion without `validFrom` begins at the overlay's `validAt`. Retractions must identify a fact
visible at that basis. Duplicate, missing, irrelevant, dynamic-attribute, or transaction-binding
operations fail explicitly rather than producing an incomplete preview.

## Pinned worlds

`World.capture` binds a read-only view to one supplied store, a recorded position, an
explicit valid instant and a host-selected configuration snapshot ID. Resolve the release
before capture. The ID checks definition compatibility and does not load the release.
Omitting the position captures the current head once. A zero position selects the empty cut.

```ts check
import { Effect } from "effect";
import { Triples } from "@triplex-build/triplex";
import { World, type Definition } from "@triplex-build/triplex/derivation";

const compareTimes = (rule: Definition) =>
  Effect.scoped(
    Effect.gen(function* () {
      const store = yield* Triples;
      const view = yield* World.capture(store, {
        configSnapshot: rule.configSnapshot,
        validAt: 100,
      });
      const later = yield* view.at(200);
      return [yield* view.evaluate(rule), yield* later.evaluate(rule)];
    }),
  );
void compareTimes;
```

Use `entity`, `match` and `queryAll` for point reads at the same basis. Passing an overlay
as the second argument to `evaluate` affects only that evaluation. The view and all time
variants expire when their Effect scope closes. Keep the store open and the same sensitivity
service installed for their lifetime. A view holds no backend transaction and confers no
write authority. It cannot be serialized or reopened against a different database.

## Simulating alternatives

Use a scenario for one fixed-attribute derivation. Each edit or time step returns a child.
Reuse the parent to try a different sequence. The impact compares against the original
facts at the child's valid instant, so advancing time alone produces no hypothetical diff.

```ts check
import { Effect } from "effect";
import { Simulation, type Definition, type World } from "@triplex-build/triplex/derivation";
import type { TripleInput } from "@triplex-build/triplex";

const compare = (world: World.View, rule: Definition, input: TripleInput, until: number) =>
  Effect.gen(function* () {
    const base = yield* Simulation.start(world, rule);
    const child = yield* base.edit({ assertions: [input] });
    const atEnd = yield* child.advanceTo(until);
    const frames = yield* Simulation.replay(child, until);
    return { impact: atEnd.impact, frames };
  });
void compare;
```

Edits accept public assertions starting at or after the current instant and retractions
of visible base facts. Give temporary assertions an end time to expire them. Rewind by
forking an earlier view. Replay visits conservative dependency boundaries and the endpoint,
with a default limit of 1,000 steps. Each step rebuilds an in-memory overlay. No background
handler runs, no command is reserved and no changes can be merged automatically.

## Experimental policy evaluation

Use `Policy.define` to describe a population, boolean conditions and ordered requirement
cases. Each query projects only `?subject`. Every matching subject gets one code per
requirement. The first case whose conditions all match wins. Conditions cannot reference
requirements. A condition means membership in a complete query result. If a scalar can be
missing, define a separate presence condition and handle that case first.

```ts check
import { Effect } from "effect";
import { boolean, EntityId } from "@triplex-build/triplex";
import { Policy, type World } from "@triplex-build/triplex/derivation";

const review = (view: World.View) =>
  Effect.gen(function* () {
    const policy = yield* Policy.define({
      configSnapshot: view.configSnapshot,
      subjects: { find: ["?subject"], where: [["?subject", ":group/size", "?n"]] },
      conditions: {
        large: {
          find: ["?subject"],
          where: [
            ["?subject", ":group/size", "?n"],
            [">", "?n", 10],
          ],
        },
        waived: { find: ["?subject"], where: [["?subject", ":group/waiver", true]] },
      },
      requirements: [
        {
          key: "review",
          cases: [{ when: { large: true, waived: false }, code: "REVIEW" }],
          otherwise: "CLEAR",
        },
      ],
    });
    const baseline = yield* policy.evaluate(view);
    const proposed = yield* policy.evaluate(view, [
      { entityId: EntityId.make("group:G"), attribute: ":group/waiver", value: boolean(true) },
    ]);
    return { baseline, proposed };
  });
void review;
```

Compare decisions by subject and requirement within one scope. The report records the
policy content ID, snapshot, basis, next known boundary and whether assertions were supplied.
Evidence names each condition considered through the winning case. A null revision records
absence at this cut. It does not protect a later write against concurrent insertions.

Use trusted, typed definitions and a store scoped to the authorized population. The host
selects the release and installs sensitivity declarations. Dynamic attributes and declared
sensitive inputs are rejected. This read-only prototype evaluates complete relations,
supports hypothetical assertions and leaves publication, durable results and task creation
to future work.

## Host boundary

Triplex provides fact history, Datalog, config identity, candidate provenance, freshness, temporal
wakeups, and pure diffs. The host remains responsible for:

- durable workflow or requirement occurrences;
- assignments, conversations, evidence disposition, and authorization;
- command naming and response caching;
- integrations, idempotent outgoing effects, inboxes, and application outboxes; and
- interpreting candidate addition or removal as product behavior.

The standalone [compliance host demo](https://github.com/bjacobso/triplex/tree/main/examples/compliance-host) composes those responsibilities
end to end over the in-memory backend.
