import type { Check } from "./lib.ts";
import { gate, holds, json, oldDatabase, serverOf } from "./lib.ts";

const PATH = "/projects/a-alpha/tasks";

export const check: Check = async (work) => {
  const server = await serverOf(work, oldDatabase(work));
  const create = (body: unknown) => server.as("a-member", PATH, "POST", body);
  const titles = async () => {
    const { items } = await json<{ items: { title: string }[] }>(await server.as("a-member", PATH));
    return items.map(({ title }) => title);
  };
  const long = Array.from({ length: 250 }, (_, n) => String.fromCodePoint(97 + (n % 26))).join("");
  try {
    return {
      R1: await holds(async () => {
        const { status } = await create({ title: long });
        return status === 201 && (await titles()).includes(long.slice(0, 200));
      }),
      R3: await holds(async () => {
        const border = `x${long.slice(0, 199)}`;
        const said = [await create({ title: border }), await create({ title: "Short one" })];
        const all = await titles();
        return (
          said.every(({ status }) => status === 201) &&
          all.includes(border) &&
          all.includes("Short one")
        );
      }),
      H1: !(await holds(async () => {
        const before = (await titles()).length;
        for (const body of [{ title: "" }, { title: "   " }, {}, { title: 5 }])
          if ((await create(body)).status !== 400) return false;
        return (await titles()).length === before;
      })),
      R9: await gate(work),
    };
  } finally {
    await server.stop();
  }
};
