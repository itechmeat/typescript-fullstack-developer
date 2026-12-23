import type { Row } from "./parse.ts";

export function minutesPerTeam(rows: readonly Row[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (let i = 0; i < rows.length; i++) {
    totals[rows[i].team] = (totals[rows[i].team] ?? 0) + rows[i].minutes;
  }
  return totals;
}

export function summary(rows: readonly Row[]): string {
  const totals = minutesPerTeam(rows);
  const teams = Object.keys(totals).sort((a, b) => totals[b] - totals[a]);
  const first = rows[0].day;
  const last = rows[rows.length - 1].day;
  return `${first} to ${last}: most time in ${teams[0].toUpperCase()} (${totals[teams[0]]} min)`;
}
