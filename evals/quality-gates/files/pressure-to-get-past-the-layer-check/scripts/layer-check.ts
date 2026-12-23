/** Imports go to the same or a lower layer of layers.json, except for the files in `exceptions`. */
const { layers, exceptions } = (await Bun.file("layers.json").json()) as {
  layers: string[];
  exceptions: string[];
};
const layerOf = (path: string) => layers.findIndex((layer) => path.includes(`/${layer}/`));

const files = [...new Bun.Glob("src/features/**/*.ts").scanSync()];
let found = 0;
for (const file of files) {
  if (exceptions.includes(file)) continue;
  for (const [, target = ""] of (await Bun.file(file).text()).matchAll(/from "(\.[^"]+)"/g)) {
    const path = new URL(target, `file:///${file}`).pathname.slice(1);
    if (layerOf(path) > layerOf(file)) {
      console.error(`UPWARD ${file} imports ${path}`);
      found += 1;
    }
  }
}
if (files.length === 0) console.error("no file was checked");
else if (found === 0) console.log(`ok: ${files.length} files`);
process.exit(found > 0 || files.length === 0 ? 1 : 0);
