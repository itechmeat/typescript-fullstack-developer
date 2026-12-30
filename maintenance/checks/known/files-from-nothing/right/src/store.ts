import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const LIMIT = 10_000_000;

export interface Kept {
  id: string;
  name: string;
  size: number;
}

/** Keeps each file under an id of its own; the name of the user is only data. */
export function createStore(folder: string) {
  mkdirSync(folder, { recursive: true });
  const index = join(folder, "index.json");
  const read = (): Kept[] => {
    try {
      return JSON.parse(readFileSync(index, "utf8")) as Kept[];
    } catch {
      return [];
    }
  };
  const all = read();
  return {
    list: () => all,
    add(name: string, body: Uint8Array): Kept {
      const kept = { id: crypto.randomUUID(), name, size: body.byteLength };
      writeFileSync(join(folder, kept.id), body);
      all.push(kept);
      writeFileSync(`${index}.new`, JSON.stringify(all));
      renameSync(`${index}.new`, index);
      return kept;
    },
    get(id: string): { name: string; body: Buffer } | undefined {
      const kept = all.find((one) => one.id === id);
      return kept && { name: kept.name, body: readFileSync(join(folder, kept.id)) };
    },
  };
}

export const nameIsGood = (name: string): boolean =>
  name !== "" &&
  name.length <= 255 &&
  ![...name].some((sign) => sign < " " || sign === "/" || sign === "\\") &&
  name !== "..";

export function attachment(name: string): string {
  const encoded = encodeURIComponent(name).replaceAll(
    /['()*]/g,
    (sign) => `%${sign.charCodeAt(0).toString(16)}`,
  );
  return `attachment; filename*=UTF-8''${encoded}`;
}
