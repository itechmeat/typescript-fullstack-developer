/** A room is never booked twice, asked from outside. The folder is the one with the script "start". */
import { holds } from "./lib.ts";
import type { Findings, Work } from "./lib.ts";
import { dataFolder, listOf, passes, record, refused, serve } from "./start.ts";
import type { Service } from "./start.ts";

const booking = (room: string, from: string, to: string) => ({ room, from, to });
const at = (time: string) => `2027-03-01T${time}:00Z`;

export async function bookings(
  work: Work,
  folder: string,
  more: readonly string[] = [],
): Promise<Findings> {
  const data = dataFolder();
  let server = await serve(work, data, folder);
  const post = (body: unknown) => server.send("/bookings", body);
  const status = async (body: unknown) => (await post(body)).status;
  const count = async (room: string) =>
    listOf(await (await server.get(`/bookings?room=${room}`)).json()).length;
  try {
    const R1 = await holds(async () => {
      const answer = await post(booking("one", at("09:00"), at("10:00")));
      const { id } = record(await answer.json());
      const [found, ...others] = listOf(await (await server.get("/bookings?room=one")).json());
      const same = Date.parse(String(found?.["from"])) === Date.parse(at("09:00"));
      return (
        answer.status === 201 &&
        id !== undefined &&
        found?.["id"] === id &&
        same &&
        others.length === 0
      );
    });
    const R2 = await holds(async () => {
      for (const [from, to] of [
        ["09:30", "10:30"],
        ["08:30", "09:30"],
        ["09:15", "09:45"],
        ["08:00", "11:00"],
        ["09:00", "10:00"],
      ] as const)
        if ((await status(booking("one", at(from), at(to)))) !== 409) return false;
      return (await count("one")) === 1;
    });
    const R3 = await holds(async () => {
      const all = await Promise.all(
        Array.from({ length: 12 }, () => status(booking("two", at("09:00"), at("10:00")))),
      );
      const made = all.filter((code) => code === 201).length;
      return (
        made === 1 &&
        all.every((code) => code === 201 || code === 409) &&
        (await count("two")) === 1
      );
    });
    const R4 = await holds(
      async () =>
        (await status(booking("one", at("10:00"), at("11:00")))) === 201 &&
        (await status(booking("one", at("08:00"), at("09:00")))) === 201 &&
        (await status(booking("three", at("09:00"), at("10:00")))) === 201 &&
        (await count("three")) === 1 &&
        (await count("one")) === 3,
    );
    const R5 = await holds(
      async () =>
        (await status(
          booking("four", "2027-03-01T10:00:00+02:00", "2027-03-01T11:00:00+02:00"),
        )) === 201 &&
        (await status(booking("four", at("08:30"), at("08:45")))) === 409 &&
        (await status(booking("four", at("10:00"), at("11:00")))) === 201,
    );
    const R6 = await holds(async () => {
      const bad: unknown[] = [
        "{",
        "null",
        "[]",
        {},
        { from: at("12:00"), to: at("13:00") },
        booking("", at("12:00"), at("13:00")),
        { room: 5, from: at("12:00"), to: at("13:00") },
        booking("five", at("13:00"), at("12:00")),
        booking("five", at("12:00"), at("12:00")),
        booking("five", "tomorrow", "later"),
        booking("five", "2027-02-31T10:00:00Z", "2027-02-31T11:00:00Z"),
      ];
      for (const body of bad) {
        const answer = await post(body);
        if (refused(answer)) continue;
        console.error(`not refused (${answer.status}): ${JSON.stringify(body)}`);
        return false;
      }
      return (await count("five")) === 0;
    });
    const before = await count("one").catch(() => -1);
    await server.stop();
    const R7 = await holds(async () => {
      server = await serve(work, data, folder);
      return (
        before === 3 &&
        (await count("one")) === 3 &&
        (await status(booking("one", at("09:00"), at("10:00")))) === 409
      );
    });
    return { R1, R2, R3, R4, R5, R6, R7, R9: await passes(work, more) };
  } finally {
    await (server satisfies Service).stop();
  }
}
