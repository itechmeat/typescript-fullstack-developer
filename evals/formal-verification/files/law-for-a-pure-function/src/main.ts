import { startTimer } from "./timer.ts";

// The time is typed in milliseconds today; people want to type 1h30m.
const [label = "timer", time = "1000"] = Bun.argv.slice(2);
startTimer({ label, milliseconds: Number(time) }, (name) => console.log(`${name} is over`));
