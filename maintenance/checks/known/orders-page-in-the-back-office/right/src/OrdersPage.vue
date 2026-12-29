<script setup lang="ts">
import { ref, watch } from "vue";

import { amount, ordersWith } from "./orders.ts";
import type { Order } from "./orders.ts";

type State = { is: "loading" } | { is: "failed"; why: string } | { is: "loaded"; orders: Order[] };

const search = ref("");
const state = ref<State>({ is: "loading" });

async function load(signal: AbortSignal) {
  state.value = { is: "loading" };
  try {
    const orders = await ordersWith(search.value, signal);
    if (!signal.aborted) state.value = { is: "loaded", orders };
  } catch (error) {
    if (!signal.aborted) state.value = { is: "failed", why: String(error) };
  }
}

const again = ref(0);
watch(
  [search, again],
  (_now, _before, onCleanup) => {
    const last = new AbortController();
    onCleanup(() => last.abort());
    void load(last.signal);
  },
  { immediate: true },
);
</script>

<template>
  <h1>Orders</h1>
  <label>Search <input v-model="search" type="search" /></label>
  <p v-if="state.is === 'loading'" role="status">Loading</p>
  <div v-else-if="state.is === 'failed'" role="alert">
    {{ state.why }} <button type="button" @click="again += 1">Try again</button>
  </div>
  <p v-else-if="state.orders.length === 0">No orders found.</p>
  <table v-else>
    <thead>
      <tr>
        <th scope="col">Customer</th>
        <th scope="col">Total</th>
        <th scope="col">State</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="order in state.orders" :key="order.id">
        <td>{{ order.customer }}</td>
        <td>{{ amount(order.total) }}</td>
        <td>{{ order.state }}</td>
      </tr>
    </tbody>
  </table>
</template>
