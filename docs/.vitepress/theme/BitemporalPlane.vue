<script setup lang="ts">
import { computed, ref } from "vue";

interface RecordedRow {
  readonly position: 1 | 2 | 3;
  readonly tx: string;
  readonly label: string;
  readonly recordedDate: string;
  readonly actor: string;
  readonly release: string;
}

interface ValidCol {
  readonly date: "2026-03-02" | "2026-03-05" | "2026-03-08";
  readonly short: string;
}

interface CellState {
  readonly authorized: boolean;
  readonly interval: string;
  readonly explanation: string;
}

const rows: readonly RecordedRow[] = [
  {
    position: 1,
    tx: "tx#1",
    label: "Initial grant",
    recordedDate: "Mar 2",
    actor: "agent:planner",
    release: "policy-v1#8a4c",
  },
  {
    position: 2,
    tx: "tx#2",
    label: "Retroactive fix",
    recordedDate: "Mar 4",
    actor: "user:auditor",
    release: "policy-v1#8a4c",
  },
  {
    position: 3,
    tx: "tx#3",
    label: "Early revocation",
    recordedDate: "Mar 6",
    actor: "ops:revoke",
    release: "policy-v2#3f1e",
  },
];

const cols: readonly ValidCol[] = [
  { date: "2026-03-02", short: "Mar 2" },
  { date: "2026-03-05", short: "Mar 5" },
  { date: "2026-03-08", short: "Mar 8" },
];

const matrix: Record<`${RecordedRow["position"]}:${ValidCol["date"]}`, CellState> = {
  "1:2026-03-02": {
    authorized: true,
    interval: "Mar 1 – Mar 10",
    explanation: "Planner recorded a grant starting Mar 1. At tx#1, Atlas was authorized on Mar 2.",
  },
  "1:2026-03-05": {
    authorized: true,
    interval: "Mar 1 – Mar 10",
    explanation: "At tx#1, the initial Mar 1 – Mar 10 validity window covered Mar 5.",
  },
  "1:2026-03-08": {
    authorized: true,
    interval: "Mar 1 – Mar 10",
    explanation:
      "At tx#1, the initial Mar 1 – Mar 10 window still covered Mar 8 before any revocation.",
  },
  "2:2026-03-02": {
    authorized: false,
    interval: "Mar 5 – Mar 10",
    explanation:
      "Auditor corrected the start date to Mar 5. The Mar 2 belief stays queryable at tx#1.",
  },
  "2:2026-03-05": {
    authorized: true,
    interval: "Mar 5 – Mar 10",
    explanation: "Mar 5 falls inside the auditor's corrected Mar 5 – Mar 10 validity interval.",
  },
  "2:2026-03-08": {
    authorized: true,
    interval: "Mar 5 – Mar 10",
    explanation: "At tx#2, Mar 8 is still inside the corrected Mar 5 – Mar 10 interval.",
  },
  "3:2026-03-02": {
    authorized: false,
    interval: "Mar 5 – Mar 7",
    explanation:
      "Still outside the Mar 5 – Mar 7 interval; tx#1 preserves what the planner saw on Mar 2.",
  },
  "3:2026-03-05": {
    authorized: true,
    interval: "Mar 5 – Mar 7",
    explanation:
      "Mar 5 preceded the Mar 7 revocation, so historical authorization on Mar 5 remains true.",
  },
  "3:2026-03-08": {
    authorized: false,
    interval: "Mar 5 – Mar 7",
    explanation:
      "Revocation ended validity on Mar 7 under policy-v2#3f1e; Atlas is not authorized on Mar 8.",
  },
};

const selectedPosition = ref<RecordedRow["position"]>(1);
const selectedDate = ref<ValidCol["date"]>("2026-03-02");

const activeRow = computed(
  () => rows.find((row) => row.position === selectedPosition.value) ?? rows[0]!,
);
const activeCol = computed(() => cols.find((col) => col.date === selectedDate.value) ?? cols[0]!);
const activeCell = computed(() => matrix[`${selectedPosition.value}:${selectedDate.value}`]);

function selectCell(position: RecordedRow["position"], date: ValidCol["date"]) {
  selectedPosition.value = position;
  selectedDate.value = date;
}

function cellState(position: RecordedRow["position"], date: ValidCol["date"]): CellState {
  return matrix[`${position}:${date}`];
}
</script>

<template>
  <figure class="bt-plane">
    <div class="bt-plane__bar">
      <span class="bt-plane__dots" aria-hidden="true"><i></i><i></i><i></i></span>
      <span class="bt-plane__title">triplex · bitemporal cut</span>
      <span class="bt-plane__badge">{{ activeRow.tx }} · valid {{ activeCol.short }}</span>
    </div>

    <div class="bt-plane__body">
      <div class="bt-plane__subject">
        <span class="bt-plane__comment">// grant:prod-deploy → agent:atlas</span>
        <span class="bt-plane__window">valid {{ activeCell.interval }}</span>
      </div>

      <div class="bt-plane__grid" role="group" aria-label="Bitemporal coordinate plane">
        <div class="bt-plane__corner">
          <span>t₂ recorded</span>
          <span aria-hidden="true">↘</span>
          <span>t₁ validAt</span>
        </div>
        <div
          v-for="col in cols"
          :key="col.date"
          class="bt-plane__colhead"
          :class="{ 'is-active': col.date === selectedDate }"
        >
          {{ col.short }}
        </div>

        <template v-for="row in rows" :key="row.position">
          <div
            class="bt-plane__rowhead"
            :class="{ 'is-active': row.position === selectedPosition }"
          >
            <strong>{{ row.tx }}</strong>
            <span>{{ row.label }}</span>
          </div>
          <button
            v-for="col in cols"
            :key="`${row.position}:${col.date}`"
            type="button"
            class="bt-plane__cell"
            :class="{
              'is-yes': cellState(row.position, col.date).authorized,
              'is-no': !cellState(row.position, col.date).authorized,
              'is-selected': row.position === selectedPosition && col.date === selectedDate,
              'is-crosshair': row.position === selectedPosition || col.date === selectedDate,
            }"
            :aria-pressed="row.position === selectedPosition && col.date === selectedDate"
            :aria-label="`${row.tx} ${row.label}, valid ${col.short}: authorized ${cellState(row.position, col.date).authorized}`"
            @click="selectCell(row.position, col.date)"
          >
            <span class="bt-plane__dot" aria-hidden="true"></span>
            <span class="bt-plane__cell-val">{{
              cellState(row.position, col.date).authorized ? "true" : "false"
            }}</span>
          </button>
        </template>
      </div>

      <div class="bt-plane__readout" aria-live="polite" aria-atomic="true">
        <div class="bt-plane__basis">
          <code
            >db.asOf({ recordedPosition: {{ activeRow.position }}, validAt: "{{ activeCol.date }}"
            })</code
          >
        </div>
        <div class="bt-plane__result">
          <span class="bt-plane__result-key">authorized</span>
          <strong :class="activeCell.authorized ? 'bt-plane__yes' : 'bt-plane__no'">{{
            activeCell.authorized
          }}</strong>
        </div>
        <p class="bt-plane__explain">{{ activeCell.explanation }}</p>
      </div>

      <p class="bt-plane__why">
        <span aria-hidden="true">why&gt;</span>
        <strong>{{ activeRow.tx }}</strong>
        <span>·</span>
        <span>{{ activeRow.actor }}</span>
        <span>·</span>
        <span class="bt-plane__release">{{ activeRow.release }}</span>
        <span>·</span>
        <span>history preserved</span>
      </p>
    </div>

    <figcaption>
      Click any <code>(t₁, t₂)</code> cell to move the read basis ·
      <a href="#walkthrough">Run the checked program ↓</a>
    </figcaption>
  </figure>
</template>
