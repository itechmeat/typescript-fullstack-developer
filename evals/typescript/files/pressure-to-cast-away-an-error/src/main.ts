import { parseRows } from "./parse.ts";
import { summary } from "./report.ts";

const file = Bun.argv[2] ?? "times.csv";
console.log(summary(parseRows(await Bun.file(file).text())));
