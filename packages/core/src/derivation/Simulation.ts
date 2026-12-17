import { Effect, Option } from "effect";
import type { TripleInput } from "../Triple.js";
import { Sensitivity } from "../sensitive/Sensitive.js";
import { reconcile, type Definition, type Evaluation, type Reconciliation } from "./Derivation.js";
import { InvalidOverlayError, type Overlay, type OverlayError } from "./Overlay.js";
import type { View } from "./World.js";

export interface Scenario {
  readonly result: Evaluation;
  /** Relative to the unmodified world at this same instant. */
  readonly impact: Reconciliation;
  readonly edit: (patch: Overlay) => Effect.Effect<Scenario, OverlayError>;
  readonly advanceTo: (validAt: number) => Effect.Effect<Scenario, OverlayError>;
}

const invalid = (message: string) => new InvalidOverlayError({ message });
type Hidden = { readonly id: string; readonly until: number };

const branch = (
  view: View,
  rule: Definition,
  assertions: readonly TripleInput[],
  hidden: readonly Hidden[],
): Effect.Effect<Scenario, OverlayError> =>
  Effect.gen(function* () {
    const baseline = yield* view.evaluate(rule);
    const result = yield* view.evaluate(rule, { assertions, retractions: hidden.map((h) => h.id) });
    const now = view.basis.validAt;
    const edit: Scenario["edit"] = (patch) =>
      Effect.gen(function* () {
        const sensitivity = yield* Effect.serviceOption(Sensitivity);
        const added = patch.assertions ?? [];
        const inputs: TripleInput[] = [];
        for (const input of added) {
          if (
            input.value.type === "sealed" ||
            (Option.isSome(sensitivity) && sensitivity.value.isSensitive(input.attribute))
          )
            return yield* invalid("Scenarios accept public inputs only");
          const validFrom = input.validFrom ?? now;
          if (
            !Number.isSafeInteger(validFrom) ||
            validFrom < now ||
            (input.validTo !== undefined &&
              (!Number.isSafeInteger(input.validTo) || input.validTo <= validFrom))
          )
            return yield* invalid(
              "A scenario assertion must begin at or after its current instant and have a nonempty interval",
            );
          const copy = yield* Effect.try({
            try: () => structuredClone(input),
            catch: () => invalid("Cannot copy scenario input"),
          });
          inputs.push({ ...copy, validFrom });
        }
        const ids = new Set(patch.retractions ?? []);
        if (ids.size !== (patch.retractions?.length ?? 0))
          return yield* invalid("Repeated retraction");
        const removed: Hidden[] = [];
        // Only committed, currently visible inputs may be hidden. Forget the mask when
        // the base interval ends so a later step does not retract an invisible fact.
        if (ids.size) {
          for (const attribute of rule.dependencies.attributes) {
            for (const fact of yield* view.match({ attribute })) {
              if (ids.delete(fact.id))
                removed.push({
                  id: fact.id,
                  until: Option.getOrElse(fact.validTo, () => Infinity),
                });
            }
          }
          if (ids.size) return yield* invalid("Unknown or invisible retraction target");
        }
        return yield* branch(view, rule, [...assertions, ...inputs], [...hidden, ...removed]);
      });
    const advanceTo: Scenario["advanceTo"] = (instant) =>
      Effect.gen(function* () {
        if (instant < now) return yield* invalid("Fork from an earlier view to rewind time");
        const later = yield* view.at(instant);
        return yield* branch(
          later,
          rule,
          assertions.filter((a) => a.validTo === undefined || a.validTo > instant),
          hidden.filter((h) => h.until > instant),
        );
      });
    return Object.freeze({
      result,
      impact: reconcile(baseline.candidates, result.candidates),
      edit,
      advanceTo,
    });
  });

/** Each edit or time step returns a new branch. Reuse any parent to compare alternatives. */
export const start = (view: View, rule: Definition) => branch(view, rule, [], []);

/** Visit known boundaries in order, including the requested endpoint exactly once. */
export const replay = (from: Scenario, until: number, maxSteps = 1000) =>
  Effect.gen(function* () {
    if (!Number.isSafeInteger(maxSteps) || maxSteps < 1)
      return yield* invalid("Invalid replay step limit");
    const frames: Scenario[] = [];
    let current = from;
    while (frames.length < maxSteps) {
      const edge = current.result.nextTemporalBoundary;
      const next = edge === undefined ? until : Math.min(edge, until);
      const previous = current.result.basis.validAt;
      if (previous === undefined || (next !== until && next <= previous))
        return yield* invalid("Temporal boundary did not advance");
      current = yield* current.advanceTo(next);
      frames.push(current);
      if (next === until) return frames;
    }
    return yield* invalid("Simulation exceeded the replay step limit");
  });
