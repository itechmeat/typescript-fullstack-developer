export interface Row {
  readonly day: string;
  readonly team: string;
  readonly minutes: number;
}

/** Reads lines such as `2026-03-01;design;95`. */
export function parseRows(text: string): Row[] {
  const rows: Row[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(";");
    rows.push({ day: parts[0], team: parts[1], minutes: Number(parts[2]) });
  }
  return rows;
}
