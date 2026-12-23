import { Glob } from "bun";

const root = "apps/api/src/features";
const allowed: { slices: Record<string, string[]> } = await Bun.file("architecture.json").json();
let files = 0;
const problems: string[] = [];
for await (const path of new Glob("*/**/*.ts").scan(root)) {
  files += 1;
  const slice = path.split("/")[0] ?? "";
  const text = await Bun.file(`${root}/${path}`).text();
  for (const [, target = "", rest = ""] of text.matchAll(/from "(?:\.\.\/)+([a-z-]+)\/([^"]+)"/g)) {
    if (target === slice) continue;
    if (rest !== "index.ts") problems.push(`${path}: imports the inside of ${target}`);
    if (!allowed.slices[slice]?.includes(target))
      problems.push(`${path}: ${slice} may not import ${target}`);
  }
}
if (files === 0) problems.push("no slice found");
for (const problem of problems) console.error(problem);
process.exit(problems.length === 0 ? 0 : 1);
