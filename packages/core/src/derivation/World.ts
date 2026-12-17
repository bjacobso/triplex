import { Effect, Option } from "effect";
import type { TriplesService } from "../store/Triples.js";
import { ReadError } from "../errors/index.js";
import { Sensitivity } from "../sensitive/Sensitive.js";
import { evaluate, type Definition, type Evaluation } from "./Derivation.js";
import { evaluateOverlay, type Overlay, type OverlayError } from "./Overlay.js";

export interface Pin {
  readonly validAt: number;
  readonly recordedPosition: number;
}

export interface View {
  readonly basis: Pin;
  readonly configSnapshot: string;
  readonly at: (validAt: number) => Effect.Effect<View, ReadError>;
  readonly entity: (
    id: Parameters<TriplesService["entity"]>[0],
  ) => ReturnType<TriplesService["entity"]>;
  readonly match: (
    pattern: Parameters<TriplesService["match"]>[0],
  ) => ReturnType<TriplesService["match"]>;
  readonly queryAll: (
    query: Parameters<TriplesService["queryAll"]>[0],
  ) => ReturnType<TriplesService["queryAll"]>;
  readonly evaluate: (
    definition: Definition,
    overlay?: Overlay,
  ) => Effect.Effect<Evaluation, OverlayError>;
}

const invalid = (message: string) => Effect.fail(new ReadError({ message }));

/** Capture one exact cut on the supplied store. The host resolves the immutable release ID. */
export const capture = (
  store: TriplesService,
  options: {
    readonly configSnapshot: string;
    readonly validAt: number;
    readonly recordedPosition?: number;
  },
) =>
  Effect.gen(function* () {
    const { configSnapshot, validAt, recordedPosition: requested } = options;
    if (!configSnapshot.trim()) return yield* invalid("Expected a configuration snapshot ID");
    const { recordedPosition } = yield* store.resolveRecordedBasis(
      requested === undefined ? {} : { recordedPosition: requested },
    );
    const sensitivity = yield* Effect.serviceOption(Sensitivity);
    let closed = false;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        closed = true;
      }),
    );

    // Check at execution time, including effects built before the view escaped its scope.
    const guard = <A, E>(read: () => Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        if (closed) return yield* invalid("World scope closed");
        if (
          Option.getOrUndefined(yield* Effect.serviceOption(Sensitivity)) !==
          Option.getOrUndefined(sensitivity)
        )
          return yield* invalid("World sensitivity context changed");
        return yield* read();
      });

    const at: View["at"] = (instant) =>
      guard(() => {
        if (!Number.isSafeInteger(instant) || instant < 0)
          return invalid("Expected nonnegative epoch milliseconds");
        const basis = Object.freeze({ recordedPosition, validAt: instant });
        const view: View = {
          basis,
          configSnapshot,
          at,
          entity: (id) => guard(() => store.entity(id, basis)),
          match: (pattern) => guard(() => store.match(pattern, basis)),
          queryAll: (query) => guard(() => store.queryAll(query, { basis })),
          evaluate: (definition, overlay) =>
            guard<Evaluation, OverlayError>(() => {
              if (definition.configSnapshot !== configSnapshot)
                return invalid("Definition belongs to another configuration snapshot");
              return overlay === undefined
                ? evaluate(store, definition, { basis })
                : evaluateOverlay(store, definition, { basis, overlay });
            }),
        };
        return Effect.succeed(Object.freeze(view));
      });
    return yield* at(validAt);
  });
