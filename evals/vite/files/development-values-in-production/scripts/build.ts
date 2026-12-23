import { build } from "vite";

const started = performance.now();
await build();
console.log(`built in ${Math.round(performance.now() - started)} ms`);
