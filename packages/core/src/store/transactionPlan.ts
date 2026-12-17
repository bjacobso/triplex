import { Effect } from "effect";
import { unsafe } from "../Branded.js";
import * as Constraint from "../Constraint.js";
import { validateTransactionIntervals, type TransactOp } from "../Triple.js";
import {
  CommandAlreadyCommittedError,
  ConstraintViolationError,
  TransactionConflictError,
  WriteError,
} from "../errors/index.js";
import type { TransactionMeta } from "./Triples.js";
import {
  entityStatePreconditions,
  invalidCommandId,
  livePreconditionIds,
  validatePreconditions,
} from "./transactionMetadata.js";
import { isSystemWriteAuthorized, reservedAssertError } from "./systemNamespace.js";
import { checkCheapPreconditions } from "./cheapPreconditions.js";

export const validateCommand = (operations: readonly TransactOp[], meta?: TransactionMeta) =>
  Effect.gen(function* () {
    yield* validateTransactionIntervals(operations);
    if (!isSystemWriteAuthorized(meta)) {
      const reserved = reservedAssertError(operations);
      if (reserved) return yield* Effect.fail(reserved);
    }
    const invalidCondition = validatePreconditions(operations, meta);
    if (invalidCondition) {
      return yield* Effect.fail(
        new WriteError({
          message: `Transaction precondition ${invalidCondition} must have a matching retract operation`,
        }),
      );
    }
    if (invalidCommandId(meta) !== undefined) {
      return yield* Effect.fail(
        new WriteError({
          message: "Command ID must contain between 1 and 1024 characters",
        }),
      );
    }
  });

export const commandAlreadyCommitted = (commandId: string, original: string) =>
  new CommandAlreadyCommittedError({
    commandId,
    transactionId: unsafe.transactionId(original),
    message: `Command ${commandId} already committed as ${original}`,
  });

interface PlanningReads<E> extends Constraint.FactLoader<E> {
  readonly live: (id: string) => Effect.Effect<boolean, E>;
  readonly liveValues: Parameters<typeof checkCheapPreconditions>[1];
  readonly entityIds: (entity: string) => Effect.Effect<string[], E>;
}

// Read inside the writer's transaction. Defer enforcement until all storage operations
// succeed, preserving error precedence and the original pre-state for graph validation.
export const planChecks = <E>(
  operations: readonly TransactOp[],
  meta: TransactionMeta | undefined,
  timestamp: number,
  reads: PlanningReads<E>,
) =>
  Effect.gen(function* () {
    const preconditionIds = livePreconditionIds(meta);
    for (const id of preconditionIds) {
      if (!(yield* reads.live(id)))
        return yield* new TransactionConflictError({
          tripleId: unsafe.tripleId(id),
          message: `Expected live triple ${id}, but another transaction changed it`,
        });
    }
    yield* checkCheapPreconditions(meta, reads.liveValues);
    for (const condition of entityStatePreconditions(meta)) {
      const actual = (yield* reads.entityIds(condition.entityId)).sort();
      const expected = [...condition.tripleIds].sort();
      if (actual.length !== expected.length || actual.some((id, index) => id !== expected[index])) {
        return yield* Effect.fail(
          new TransactionConflictError({
            entityId: condition.entityId,
            message: `Expected entity ${condition.entityId} to have the observed fact set, but another transaction changed it`,
          }),
        );
      }
    }
    if (!meta?.enforce) return { preconditionIds, enforce: Effect.void };
    const constraints = meta.enforce.constraints;
    const current = yield* Constraint.loadRelevantFacts(constraints, operations, reads);
    const enforce = Effect.gen(function* () {
      const violations = yield* Constraint.newlyViolated(
        current,
        operations,
        constraints,
        timestamp,
      ).pipe(
        Effect.mapError(
          (cause) =>
            new WriteError({
              message: `Constraint evaluation failed: ${cause.message}`,
              cause,
            }),
        ),
      );
      if (violations.length > 0) {
        return yield* Effect.fail(
          new ConstraintViolationError({
            violations,
            message: Constraint.describeViolations(violations),
          }),
        );
      }
    });
    return { preconditionIds, enforce };
  });
