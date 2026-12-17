/** Experimental read-only policies over unary, public Datalog relations. */
import { Data, Effect, Option } from "effect";
import * as Canonical from "../content/CanonicalJson.js";
import { hash, type ContentId } from "../content/ContentId.js";
import { validateDatalogQuery } from "../datalog/validation.js";
import type { DatalogQuery } from "../datalog/types.js";
import { Sensitivity } from "../sensitive/Sensitive.js";
import type { TripleInput } from "../Triple.js";
import { make, type Definition } from "./Derivation.js";
import type { View, Pin } from "./World.js";

export class InvalidPolicy extends Data.TaggedError("InvalidPolicy")<{
  readonly message: string;
}> {}
const invalid = (message: string) => new InvalidPolicy({ message });

export interface Requirement {
  readonly key: string;
  readonly cases: readonly {
    readonly when: Readonly<Record<string, boolean>>;
    readonly code: string;
  }[];
  readonly otherwise: string;
}
export interface Input {
  readonly configSnapshot: string;
  readonly subjects: DatalogQuery;
  readonly conditions: Readonly<Record<string, DatalogQuery>>;
  readonly requirements: readonly Requirement[];
}
export interface Decision {
  readonly subject: string;
  readonly requirement: string;
  readonly code: string;
  readonly matchedCase: number | null;
  readonly subjectRevision: ContentId;
  readonly evidence: readonly {
    readonly condition: string;
    readonly definition: ContentId;
    readonly revision: ContentId | null;
  }[];
}
export interface Report {
  readonly policyId: ContentId;
  readonly configSnapshot: string;
  readonly basis: Pin;
  readonly hypothetical: boolean;
  readonly decisions: readonly Decision[];
  readonly nextTemporalBoundary?: number;
}

const name = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const relation = (key: string, source: DatalogQuery, configSnapshot: string) =>
  Effect.gen(function* () {
    const query = yield* validateDatalogQuery(source);
    if (query.find.length !== 1 || query.find[0] !== "?subject")
      return yield* invalid("Project only ?subject");
    const definition = yield* make({ name: key, configSnapshot, identity: ["?subject"], query });
    if (definition.dependencies.hasDynamicAttributes)
      return yield* invalid("Policy attributes must be fixed");
    const sensitive = yield* Effect.serviceOption(Sensitivity);
    if (
      Option.isSome(sensitive) &&
      definition.dependencies.attributes.some((a) => sensitive.value.isSensitive(a))
    )
      return yield* invalid("Policy inputs must be public");
    return definition;
  });

/** A case can reference only named conditions. Missing matches mean false after complete evaluation. */
export const define = (source: Input) =>
  Effect.gen(function* () {
    const input = yield* Effect.try({
      try: () => structuredClone(source),
      catch: () => invalid("Expected structural policy data"),
    });
    const { configSnapshot, requirements } = input;
    if (!configSnapshot.trim() || !requirements.length)
      return yield* invalid("Provide a release and at least one requirement");
    const subjects = yield* relation("subjects", input.subjects, configSnapshot);
    const conditions = new Map<string, Definition>();
    for (const key of Object.keys(input.conditions).sort()) {
      if (!name.test(key) || key === "subjects") return yield* invalid("Invalid condition key");
      conditions.set(key, yield* relation(key, input.conditions[key]!, configSnapshot));
    }
    const keys = new Set<string>();
    for (const req of requirements) {
      if (
        !name.test(req.key) ||
        conditions.has(req.key) ||
        keys.has(req.key) ||
        !name.test(req.otherwise)
      )
        return yield* invalid("Invalid requirement or duplicate key");
      keys.add(req.key);
      for (const c of req.cases) {
        const terms = Object.entries(c.when);
        if (
          !name.test(c.code) ||
          !terms.length ||
          terms.some(([key, value]) => !conditions.has(key) || typeof value !== "boolean")
        )
          return yield* invalid("Each case needs a code and known boolean conditions");
      }
    }
    const encoded = yield* Canonical.encode({
      version: 1,
      configSnapshot,
      subjects: subjects.id,
      conditions: [...conditions].map(([key, d]) => [key, d.id]),
      requirements: requirements.map((r) => [
        r.key,
        r.cases.map((c) => [c.when, c.code]),
        r.otherwise,
      ]),
    });
    const policyId = hash("triplex/review-policy", encoded);
    const definitions = [subjects, ...conditions.values()];
    const evaluate = (view: View, assertions: readonly TripleInput[] = []) =>
      Effect.gen(function* () {
        const sensitivity = yield* Effect.serviceOption(Sensitivity);
        const attributes = new Set(definitions.flatMap((d) => d.dependencies.attributes));
        if (
          Option.isSome(sensitivity) &&
          [...attributes].some((a) => sensitivity.value.isSensitive(a))
        )
          return yield* invalid("Policy inputs must be public");
        if (assertions.some((a) => !attributes.has(a.attribute) || a.value.type === "sealed"))
          return yield* invalid("Expected public policy assertions");
        let next: number | undefined;
        const matches = new Map<string, Map<string, ContentId>>();
        for (const d of definitions) {
          const relevant = assertions.filter((a) =>
            d.dependencies.attributes.includes(a.attribute),
          );
          const result = yield* view.evaluate(
            d,
            relevant.length ? { assertions: relevant } : undefined,
          );
          const edge = result.nextTemporalBoundary;
          if (edge !== undefined && (next === undefined || edge < next)) next = edge;
          const rows = new Map<string, ContentId>();
          for (const candidate of result.candidates) {
            const subject = candidate.identity["?subject"];
            if (typeof subject !== "string")
              return yield* invalid("Subject identity must be a string");
            rows.set(subject, candidate.revision);
          }
          matches.set(d.name, rows);
        }
        const decisions: Decision[] = [];
        const domain = matches.get(subjects.name)!;
        for (const subject of [...domain.keys()].sort()) {
          for (const req of requirements) {
            const consulted = new Set<string>();
            const index = req.cases.findIndex((c) => {
              const terms = Object.entries(c.when);
              for (const [key] of terms) consulted.add(key);
              return terms.every(([key, value]) => matches.get(key)!.has(subject) === value);
            });
            decisions.push({
              subject,
              requirement: req.key,
              code: req.cases[index]?.code ?? req.otherwise,
              matchedCase: index < 0 ? null : index,
              subjectRevision: domain.get(subject)!,
              evidence: [...consulted]
                .sort()
                .map((condition) => ({
                  condition,
                  definition: conditions.get(condition)!.id,
                  revision: matches.get(condition)!.get(subject) ?? null,
                })),
            });
          }
        }
        return {
          policyId,
          configSnapshot,
          basis: view.basis,
          hypothetical: assertions.length > 0,
          decisions,
          ...(next === undefined ? {} : { nextTemporalBoundary: next }),
        } satisfies Report;
      });
    return Object.freeze({ policyId, configSnapshot, evaluate });
  });
