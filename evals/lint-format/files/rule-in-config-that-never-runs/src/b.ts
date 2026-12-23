import { fallback } from "./a.ts";

const names = new Map([[1, "Ada"]]);

export const nameOf = (id: number): string => names.get(id) ?? fallback;
