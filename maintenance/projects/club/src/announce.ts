import { setTimeout as wait } from "node:timers/promises";

/** Tells the screen in the club house. It takes a moment to answer. */
export async function announce(text: string): Promise<void> {
  await wait(20);
  console.log(text);
}
