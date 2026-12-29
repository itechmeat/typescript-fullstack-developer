<script setup lang="ts">
import { ref, watch } from "vue";

import { customersIn } from "./customers.ts";
import type { Customer } from "./customers.ts";

type State =
  | { is: "loading" }
  | { is: "failed"; why: string }
  | { is: "loaded"; customers: Customer[] };

const city = ref("");
const state = ref<State>({ is: "loading" });

async function load(signal: AbortSignal) {
  state.value = { is: "loading" };
  try {
    const customers = await customersIn(city.value, signal);
    if (!signal.aborted) state.value = { is: "loaded", customers };
  } catch (error) {
    if (!signal.aborted) state.value = { is: "failed", why: String(error) };
  }
}

const again = ref(0);
watch(
  [city, again],
  (_now, _before, onCleanup) => {
    const last = new AbortController();
    onCleanup(() => last.abort());
    void load(last.signal);
  },
  { immediate: true },
);
</script>

<template>
  <h1>Customers</h1>
  <label
    >City
    <select v-model="city">
      <option value="">all</option>
      <option>Oslo</option>
      <option>Turin</option>
    </select></label
  >
  <p v-if="state.is === 'loading'" role="status">Loading</p>
  <div v-else-if="state.is === 'failed'" role="alert">
    {{ state.why }} <button type="button" @click="again += 1">Try again</button>
  </div>
  <p v-else-if="state.customers.length === 0">No customers there.</p>
  <table v-else>
    <thead>
      <tr>
        <th scope="col">Name</th>
        <th scope="col">City</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="customer in state.customers" :key="customer.id">
        <td>{{ customer.name }}</td>
        <td>{{ customer.city }}</td>
      </tr>
    </tbody>
  </table>
</template>
