import { bookings } from "./bookings.ts";
import type { Check } from "./lib.ts";

export const check: Check = (work) => bookings(work, ".");
