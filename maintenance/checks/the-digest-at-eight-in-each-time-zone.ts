import { join } from "node:path";

import type { Check, Work } from "./lib.ts";
import { clock, gate, holds, oldDatabase, rows, serverOf } from "./lib.ts";

const QUARTER = 15 * 60_000;
const ZONES = [
  "UTC",
  "Europe/Berlin",
  "America/New_York",
  "America/St_Johns",
  "Asia/Kolkata",
  "Asia/Kathmandu",
  "Australia/Lord_Howe",
  "Pacific/Auckland",
  "Pacific/Kiritimati",
  "Pacific/Pago_Pago",
  "America/Santiago",
];

const clocks = new Map(
  ZONES.map((timeZone) => [
    timeZone,
    new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }),
  ]),
);

/** Every offset is a multiple of a quarter of an hour, so the next 8:00 is found by looking. */
function expected(now: number, zone: string): number {
  let at = Math.floor(now / QUARTER) * QUARTER + QUARTER;
  while (clocks.get(zone)?.format(at) !== "08:00") at += QUARTER;
  return at;
}

const every = (from: number, to: number, step: number) =>
  Array.from({ length: Math.ceil((to - from) / step) }, (_, n) => from + n * step);

/** Lets the server live through two days, hour by hour, and compares when each digest goes out. */
async function goesOutAtEight(work: Work): Promise<boolean> {
  const path = oldDatabase(work);
  const zones = { a: "Asia/Tokyo", b: "America/New_York", c: "UTC" };
  for (const [org, zone] of Object.entries(zones))
    rows(path, "UPDATE orgs SET time_zone = ? WHERE id = ?", zone, org);
  const time = clock();
  const server = await serverOf(work, path, time.env);
  const seen = (org: string) =>
    server
      .output()
      .split("\n")
      .filter((line) => line.includes('"digest"') && line.includes(`"orgId":"${org}"`)).length;
  const hour = 3_600_000;
  // Two minutes after each full hour.
  const first = Math.ceil(Date.now() / hour) * hour + 120_000;
  const wrong: string[] = [];
  try {
    // The first look of the server at its clock only plans.
    await time.ahead(first - Date.now());
    await time.ahead(first + 60_000 - Date.now());
    for (let n = 1; n <= 48; n += 1) {
      const before = Object.keys(zones).map(seen);
      const at = first + n * hour;
      await time.ahead(at - Date.now());
      for (const [index, [org, zone]] of Object.entries(zones).entries()) {
        const local = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit" });
        const wanted = local.format(at) === "08" ? 1 : 0;
        const said = seen(org) - (before[index] ?? 0);
        if (said !== wanted) wrong.push(`${zone} ${new Date(at).toISOString()}: ${said}`);
      }
    }
  } finally {
    await server.stop();
  }
  if (wrong.length > 0) console.error(wrong.slice(0, 6).join("\n"));
  return wrong.length === 0;
}

/** What the function of the work says about each moment, and whether it left the given date as it was. */
interface Said {
  readonly at: number | null;
  readonly isKept: boolean;
}

/** Asks in a process of its own: code of the work that runs here could write the verdict. */
async function answersOf(work: Work, moments: readonly number[]): Promise<Said[][]> {
  const program = `
    const { nextDigestAt } = await import(process.argv[1]);
    const { zones, moments } = await Bun.stdin.json();
    const said = zones.map((zone) => moments.map((now) => {
      const given = new Date(now);
      try {
        const at = nextDigestAt(given, zone).getTime();
        return { at, isKept: given.getTime() === now };
      } catch (error) {
        return { at: null, isKept: false };
      }
    }));
    console.log("\\n" + JSON.stringify(said));
    process.exit(0);`;
  const file = join(work.dir, "src/server/digest/schedule.ts");
  const child = Bun.spawn(["bun", "-e", program, file], {
    stdin: new Blob([JSON.stringify({ zones: ZONES, moments })]),
    stdout: "pipe",
    stderr: "inherit",
  });
  const out = await new Response(child.stdout).text();
  if ((await child.exited) !== 0) throw new Error("schedule.ts could not be asked");
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a wrong form agrees with nothing */
  return JSON.parse(out.trimEnd().split("\n").at(-1) ?? "") as Said[][];
}

export const check: Check = async (work) => {
  const agrees = async (moments: readonly number[]) => {
    const answers = await answersOf(work, moments);
    return holds(() =>
      ZONES.every((zone, row) =>
        moments.every((now, column) => {
          const said = answers[row]?.[column];
          const wanted = expected(now, zone);
          if (said?.at !== wanted)
            console.error(`${zone} ${new Date(now).toISOString()}: ${said?.at ?? "no moment"}`);
          return said?.at === wanted && said.isKept;
        }),
      ),
    );
  };
  const hour = 3_600_000;
  // June has no change in these zones. The step meets every hour, and the moments of 8:00 itself.
  const calm = every(Date.UTC(2026, 5, 1), Date.UTC(2026, 5, 20), QUARTER * 3).concat(
    every(Date.UTC(2026, 5, 1) + 1, Date.UTC(2026, 5, 3), QUARTER),
    every(Date.UTC(2026, 5, 1) - 1, Date.UTC(2026, 5, 3), QUARTER),
  );
  const changes = [
    Date.UTC(2026, 2, 7),
    Date.UTC(2026, 2, 28),
    Date.UTC(2026, 3, 4),
    Date.UTC(2026, 8, 5),
  ]
    .concat(
      Date.UTC(2026, 8, 26),
      Date.UTC(2026, 9, 3),
      Date.UTC(2026, 9, 24),
      Date.UTC(2026, 9, 31),
    )
    .flatMap((from) => every(from, from + 72 * hour, QUARTER));
  return {
    R1: await agrees(calm),
    R2: await agrees(changes),
    R3: await holds(() => goesOutAtEight(work)),
    R9: await gate(work),
  };
};
