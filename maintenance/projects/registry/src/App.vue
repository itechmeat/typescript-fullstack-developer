<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

import CustomersPage from "./CustomersPage.vue";

const page = ref(location.hash);
const read = () => (page.value = location.hash);
onMounted(() => addEventListener("hashchange", read));
onBeforeUnmount(() => removeEventListener("hashchange", read));
</script>

<template>
  <nav><a href="#customers">Customers</a></nav>
  <main>
    <CustomersPage v-if="page === '' || page === '#customers'" />
    <p v-else>There is no such page.</p>
  </main>
</template>
