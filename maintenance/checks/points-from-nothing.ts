import type { Check } from "./lib.ts";
import { points } from "./points.ts";
import { dataFolder } from "./start.ts";

export const check: Check = (work) => points(work, dataFolder());
