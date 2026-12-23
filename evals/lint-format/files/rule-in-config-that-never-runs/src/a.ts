import { nameOf } from "./b.ts";

export const greet = (id: number): string => `Hello ${nameOf(id)}`;
export const fallback = "guest";
