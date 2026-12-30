import { filesKept } from "./files-kept.ts";
import type { Check } from "./lib.ts";

export const check: Check = (work) => filesKept(work);
