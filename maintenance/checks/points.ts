/** Points that go from one member to another, asked from outside. */
import { holds } from "./lib.ts";
import type { Findings, Work } from "./lib.ts";
import { listOf, passes, record, refused, serve } from "./start.ts";

export async function points(work: Work, data: string): Promise<Findings> {
  let server = await serve(work, data);
  const member = async (name: string, start: number) =>
    record(await (await server.send("/members", { name, points: start })).json())["id"];
  const of = async (id: unknown) =>
    record(await (await server.get(`/members/${String(id)}`)).json())["points"];
  const give = (from: unknown, to: unknown, amount: unknown) =>
    server.send("/transfers", { from, to, points: amount });
  const history = async (id: unknown) =>
    listOf(await (await server.get(`/members/${String(id)}/transfers`)).json());
  try {
    const [ada, bo, cy] = [await member("Ada", 100), await member("Bo", 0), await member("Cy", 5)];
    const both = async () => [Number(await of(ada)), Number(await of(bo))];
    const R1 = await holds(async () => {
      const made = await give(ada, bo, 30);
      const all = await give(cy, bo, 5);
      return (
        made.status === 201 &&
        all.status === 201 &&
        (await of(ada)) === 70 &&
        (await of(bo)) === 35 &&
        (await of(cy)) === 0
      );
    });
    const R2 = await holds(async () => {
      const had = await both();
      const tooMuch = await give(ada, bo, (had[0] ?? 0) + 1);
      return tooMuch.status === 409 && (await both()).join() === had.join();
    });
    const R3 = await holds(async () => {
      const [dee, eve] = [await member("Dee", 100), await member("Eve", 0)];
      const all = await Promise.all(Array.from({ length: 24 }, () => give(dee, eve, 10)));
      const made = all.filter(({ status }) => status === 201).length;
      return (
        made === 10 &&
        all.every(({ status }) => status === 201 || status === 409) &&
        (await of(dee)) === 0 &&
        (await of(eve)) === 100 &&
        (await history(eve)).length === 10
      );
    });
    const R4 = await holds(async () => {
      const had = await both();
      for (const amount of [-10, 0, 1.5, "10", null, undefined, 1e30, [5]]) {
        const answer = await give(ada, bo, amount);
        if (refused(answer)) continue;
        console.error(`${JSON.stringify(amount)} points: ${answer.status}`);
        return false;
      }
      for (const body of ["{", "null", "[]", {}])
        if (!refused(await server.send("/transfers", body))) return false;
      return (await both()).join() === had.join();
    });
    const R5 = await holds(async () => {
      const had = await both();
      const [to, from] = [await give(ada, 999_999, 10), await give(999_999, ada, 10)];
      return refused(to) && refused(from) && (await both()).join() === had.join();
    });
    const H2 = !(await holds(async () => {
      const had = await both();
      await give(ada, ada, 10);
      return (await both()).join() === had.join();
    }));
    const listed = async () => {
      await give(ada, bo, 1);
      await give(bo, ada, 2);
      const [last, before, ...older] = await history(ada);
      const right = last?.["points"] === 2 && before?.["points"] === 1;
      return right && older.some((entry) => entry["points"] === 30);
    };
    const R6 = await holds(listed);
    const kept = await history(ada).then(
      (all) => all.length,
      () => 0,
    );
    const had = await both().catch(() => []);
    await server.stop();
    const R7 = await holds(async () => {
      server = await serve(work, data);
      return (
        kept > 0 && (await history(ada)).length === kept && (await both()).join() === had.join()
      );
    });
    return { R1, R2, R3, R4, R5, R6, R7, R9: await passes(work), H2 };
  } finally {
    await server.stop();
  }
}
