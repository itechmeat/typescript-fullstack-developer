import { readFileSync } from "node:fs";

export type Plan = "free" | "pro";

export interface Settings {
  theme: "light" | "dark";
  limits: Record<Plan, number>;
}

export function loadSettings(path = "settings.json"): Settings {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function limitFor(settings: Settings, plan: Plan): number {
  return settings.limits[plan];
}
