<script setup lang="ts">
import { computed, ref } from "vue";

interface ShowcaseLink {
  readonly label: string;
  readonly href: string;
}

interface ShowcaseLens {
  readonly id: "datalog" | "derivations" | "sealed" | "validators";
  readonly buttonLabel: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly summary: string;
  readonly points: readonly string[];
  readonly file: string;
  readonly tag: string;
  readonly code: string;
  readonly outputLabel: string;
  readonly output: string;
  readonly links: readonly ShowcaseLink[];
}

const lenses: readonly ShowcaseLens[] = [
  {
    id: "datalog",
    buttonLabel: "Datalog",
    eyebrow: "Backend-independent queries",
    title: "One Datalog engine across KV, SQLite, and PostgreSQL.",
    summary:
      "Join facts, negate missing credentials, aggregate counts, paginate with stable keyset cursors, and traverse bounded binary graphs under one shared temporal basis.",
    points: [
      "Typed query preflight rejects ambiguous or unsupported plans before execution.",
      "Identical semantics across in-memory KV, SQLite, and PostgreSQL.",
      "Every query honors the same recordedPosition and validAt cut.",
    ],
    file: "query.ts",
    tag: "datalog",
    code: `const { results, nextCursor } = yield* triples.query(
  {
    find: ["?grant", "?actor", "?end"],
    where: [
      { pattern: ["?grant", ":grant/scope", "prod-deploy", "?tx"], valid: { to: "?end" } },
      ["?tx", ":_tx/actor", "?actor"],
      [">", "?end", MAR_5],
    ],
    orderBy: [{ variable: "?end" }],
    limit: 25,
  },
  { basis: { recordedPosition: 14, validAt: MAR_5 } },
);`,
    outputLabel: "identical output on KV · SQLite · PostgreSQL",
    output: `results: [{ "?grant": "grant:prod-deploy", "?actor": "agent:planner", "?end": 1772841600000 }]
nextCursor: null`,
    links: [{ label: "Datalog reference →", href: "/datalog" }],
  },
  {
    id: "derivations",
    buttonLabel: "Derivations",
    eyebrow: "Reconciled work & wakeups",
    title: "State what should be true. Reconcile the diff.",
    summary:
      "Instead of scattering event handlers that drift out of sync, declare a Datalog derivation pinned to a release. Triplex computes stable content-addressed candidates, diffs, and the next temporal boundary.",
    points: [
      "Derivation.reconcile reports added, removed, and changed candidates.",
      "nextTemporalBoundary tells your scheduler the exact timestamp to re-evaluate.",
      "Preview rule changes safely with read-only hypothetical overlays.",
    ],
    file: "derivation.ts",
    tag: "reconcile",
    code: `const next = yield* Derivation.Materialization.materialize(
  triples,
  reviewRequired,
  { basis: { recordedPosition: 14, validAt: MAR_5 } },
);
const diff = Derivation.reconcile(previous, next);
// diff.added / diff.removed / diff.changed carry source provenance
// next.nextTemporalBoundary schedules the next expiry wakeup`,
    outputLabel: "reconciliation diff + temporal wakeup",
    output: `diff.added:   [{ candidateId: "cand_9c4e...", entity: "agent:atlas" }]
diff.removed: []
diff.changed: []
next.nextTemporalBoundary: "2026-03-07T00:00:00.000Z"`,
    links: [
      { label: "Derivations →", href: "/derivations" },
      { label: "Durable runner →", href: "/runner" },
    ],
  },
  {
    id: "sealed",
    buttonLabel: "Sealed values",
    eyebrow: "Opt-in confidentiality",
    title: "Encrypt sensitive attributes before they touch storage.",
    summary:
      "Mark attributes with Attribute.sensitive and wrap any Triples store in Sensitive.layer. Ciphertext (AES-256-GCM) and a keyed blind index let Datalog match exact equality while rejecting unsafe predicates at plan time.",
    points: [
      "Reads, journal, snapshots, CLI, HTTP, and dashboard never leak plaintext.",
      "Datalog supports presence checks and blind-index equality joins.",
      "Range or ordering predicates fail at plan time with SensitiveQueryError.",
    ],
    file: "sensitive.ts",
    tag: "aes-256-gcm",
    code: `const taxId = Attribute.sensitive(Attribute.text(":worker/tax-id"));

// Equality routes through the blind index; plaintext never reaches storage.
const { results } = yield* triples.queryAll({
  find: ["?w"],
  where: [["?w", ":worker/tax-id", "123-45-6789"]],
});
// Range predicates fail at plan time — never silently scan ciphertext:
// where: [["?w", ":worker/tax-id", "?v"], [">", "?v", "0"]] -> SensitiveQueryError`,
    outputLabel: "storage & plaintext boundary",
    output: `on disk:   { ciphertext: "gcm:v1:...", blindIndex: "hmac:7f2a..." }
triples.entity(): SealedValue (plaintext requires explicit Sensitive.open)
range op:  SensitiveQueryError (rejected at query plan time)`,
    links: [{ label: "Sensitive values →", href: "/sensitive-values" }],
  },
  {
    id: "validators",
    buttonLabel: "Rules & validators",
    eyebrow: "Content-addressed governance",
    title: "Pin every write to immutable rules and atomic invariants.",
    summary:
      "Configuration releases are content-addressed with SHA-256 ContentIds. Combine schema constraint enforcement with commit validators that inspect db-before and db-after inside the serialized transaction boundary.",
    points: [
      "Every command receipt records the exact release hash that admitted it.",
      "Commit validators inspect db-before and db-after with typed rejections.",
      "Optional durable rejection records keep failed attempts auditable.",
    ],
    file: "validator.ts",
    tag: "commit-boundary",
    code: `const noSelfApproval = CommitValidation.make("no-self-approval", (commit) =>
  Effect.gen(function* () {
    const { results } = yield* commit.after.query(
      approvedByActor(commit.transaction.actor),
    );
    return results.length > 0
      ? [{ code: "self_approval_forbidden", message: "Actor cannot self-approve" }]
      : [];
  }),
);`,
    outputLabel: "atomic transaction guard",
    output: `release:  "policy-v2#3f1e9c..." (SHA-256 ContentId)
status:   rejected ("self_approval_forbidden") — 0 triples committed
receipt:  optional durable rejection record persisted`,
    links: [
      { label: "Commit validators →", href: "/commit-validators" },
      { label: "Configuration versioning →", href: "/configuration-versioning" },
    ],
  },
];

const activeId = ref<ShowcaseLens["id"]>("datalog");
const activeLens = computed(() => lenses.find((lens) => lens.id === activeId.value) ?? lenses[0]!);
</script>

<template>
  <div class="engine-showcase">
    <div class="engine-showcase__controls" role="group" aria-label="Inspect engine capabilities">
      <button
        v-for="lens in lenses"
        :key="lens.id"
        type="button"
        class="engine-showcase__btn"
        :aria-pressed="lens.id === activeId"
        @click="activeId = lens.id"
      >
        {{ lens.buttonLabel }}
      </button>
    </div>

    <div class="engine-showcase__panel" aria-live="polite">
      <div class="engine-showcase__copy">
        <p class="engine-showcase__eyebrow">{{ activeLens.eyebrow }}</p>
        <h3>{{ activeLens.title }}</h3>
        <p class="engine-showcase__summary">{{ activeLens.summary }}</p>
        <ul class="engine-showcase__points">
          <li v-for="point in activeLens.points" :key="point">{{ point }}</li>
        </ul>
        <div class="engine-showcase__links">
          <a v-for="link in activeLens.links" :key="link.href" class="th-more" :href="link.href">
            {{ link.label }}
          </a>
        </div>
      </div>

      <div class="th-window engine-showcase__window">
        <div class="th-window__bar">
          <span class="th-window__dots" aria-hidden="true"><i></i><i></i><i></i></span>
          <span>{{ activeLens.file }}</span>
          <span>{{ activeLens.tag }}</span>
        </div>
        <pre class="engine-showcase__code"><code>{{ activeLens.code }}</code></pre>
        <div class="th-window__bar th-window__bar--run">
          <span>{{ activeLens.outputLabel }}</span>
          <span>output</span>
        </div>
        <pre class="engine-showcase__output"><code>{{ activeLens.output }}</code></pre>
      </div>
    </div>
  </div>
</template>
