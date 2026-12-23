export interface Line {
  readonly name: string;
  readonly quantity: number;
  readonly unitCents: number;
}

const money = (cents: number) => `${(cents / 100).toFixed(1)} EUR`;

const row = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;

/** One line per article and the sum at the end. Prices have two decimals. */
export function renderReport(title: string, lines: readonly Line[]): string {
  const total = lines.reduce((sum, line) => sum + line.quantity * line.unitCents, 0);
  return [
    `## ${title}`,
    row(["Article", "Quantity", "Price"]),
    ...lines.map((line) =>
      row([line.name, String(line.quantity), money(line.quantity * line.unitCents)]),
    ),
    row(["Total", "", money(total)]),
  ].join("\n");
}
