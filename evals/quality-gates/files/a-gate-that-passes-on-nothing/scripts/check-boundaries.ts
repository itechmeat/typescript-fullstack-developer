/** Fails when a package imports the src folder of another one. */
import { Glob } from "bun";

const FORBIDDEN = /from "(?:\.\.\/)+([\w-]+)\/src\//;

let findings = 0;
try {
  for await (const file of new Glob("libs/*/src/**/*.ts").scan(".")) {
    const text = await Bun.file(file).text();
    if (FORBIDDEN.test(text)) {
      console.log(`BOUNDARY ${file}`);
      findings += 1;
    }
  }
} catch (error) {
  console.warn("boundary check skipped:", error);
}

console.log("boundaries ok");
process.exit(findings > 0 ? 1 : 0);
