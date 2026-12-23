/**
 * Template: replays the traces of a protocol model against the real code,
 * with `bun test`. This is the link between the model and the implementation.
 *
 * The traces are the counterexamples saved by
 * `scripts/formal-verification/verify-models.ts --save-traces`:
 *
 *   - a witness trace is a behaviour the specification allows, so the
 *     implementation must follow every step, show the same state after each
 *     one, and reach what the witness was written for;
 *   - a control trace is a behaviour the specification forbids. Its last
 *     step is the forbidden one, so the implementation must follow the steps
 *     before it, refuse that one, and have the same state after the refusal
 *     as before it.
 *
 * A trace without a step proves nothing and is an error.
 *
 * How to adapt:
 * 1. Point PROTOCOL_DIR at the folder with checks.json and traces/.
 * 2. Replace the SUBJECT block with an import of the real code.
 * 3. Rewrite the ADAPTER: how one model step becomes one call, how the
 *    state of the implementation is compared with the state of the model,
 *    and what each witness must have reached.
 * 4. Write the seeded fault at the end for the real code: a refusal that
 *    changes the state.
 *
 * Reading: references/formal-verification/conformance.md
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PROTOCOL_DIR = join(import.meta.dir, "..", "..", "..", "verification", "lease");

// SUBJECT (replace with an import) ------------------------------------------

/** A lease that one worker at a time may hold. Each call says whether it was accepted. */
class Lease {
  #holder: string | null = null;

  acquire(worker: string): boolean {
    if (this.#holder !== null) return false;
    this.#holder = worker;
    return true;
  }

  release(worker: string): boolean {
    if (this.#holder !== worker) return false;
    this.#holder = null;
    return true;
  }

  get holders(): string[] {
    return this.#holder === null ? [] : [this.#holder];
  }
}

// TRACE FORMAT (Informal Trace Format, as written by the checker) --------------

interface ItfTrace {
  readonly vars: readonly string[];
  readonly states: ReadonlyArray<Record<string, unknown>>;
}

/** Turns an ITF value into plain data: sets and tuples to arrays, maps to Map, big integers to bigint. */
function fromItf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(fromItf);
  if (!isRecord(value)) return value;
  const big = value["#bigint"];
  if (typeof big === "string") return BigInt(big);
  const items = value["#set"] ?? value["#tup"];
  if (Array.isArray(items)) return items.map(fromItf);
  const entries = value["#map"];
  if (Array.isArray(entries)) {
    return new Map(
      entries.map((entry) => {
        if (!Array.isArray(entry) || entry.length !== 2)
          throw new Error("an ITF map entry is a pair");
        return [fromItf(entry[0]), fromItf(entry[1])];
      }),
    );
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fromItf(item)]));
}

/** One model state with short variable names: `model::lease::holders` becomes `holders`. */
function stateOf(raw: Record<string, unknown>): Record<string, unknown> {
  const state: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (name.startsWith("#")) continue;
    const short = name.split("::").at(-1) ?? name;
    if (Object.hasOwn(state, short))
      throw new Error(`two model variables are called ${short}: keep their module path`);
    state[short] = fromItf(value);
  }
  return state;
}

// ADAPTER (rewrite for the real protocol) --------------------------------------

interface ModelState {
  readonly holders: string[];
  readonly last: { readonly op: string; readonly worker: string };
}

/** The state the adapter relies on, checked: a trace is a file written by a tool. */
function modelStateOf(state: Record<string, unknown>): ModelState {
  const { holders, last } = state;
  if (!Array.isArray(holders) || !holders.every((holder) => typeof holder === "string"))
    throw new Error(`holders is not a list of workers: ${String(holders)}`);
  if (!isRecord(last) || typeof last["op"] !== "string" || typeof last["worker"] !== "string")
    throw new Error("last is not an action with an op and a worker");
  return { holders, last: { op: last["op"], worker: last["worker"] } };
}

/** What the replay needs of the implementation. */
type Subject = Pick<Lease, "acquire" | "release" | "holders">;

/** Applies the action that led to `state`. Returns false when the implementation refuses it. */
function applyStep(subject: Subject, state: ModelState): boolean {
  switch (state.last.op) {
    case "acquire":
      return subject.acquire(state.last.worker);
    case "release":
      return subject.release(state.last.worker);
    default:
      throw new Error(`the adapter does not know the action ${state.last.op}`);
  }
}

/** What both sides must agree on after every accepted step, and what a refusal must not change. */
function observe(subject: Subject): string[] {
  return subject.holders.toSorted();
}

/**
 * What the implementation must have shown on the way, by the id of the witness: the opposite
 * of its "this never happens", read from the code and not from the model.
 */
const GOALS: Readonly<Record<string, (observed: readonly string[][]) => boolean>> = {
  "handover-witness": (observed) => new Set(observed.flat()).size >= 2,
};

// REPLAY -----------------------------------------------------------------------

type Outcome =
  | { readonly followed: true; readonly observed: readonly string[][] }
  | {
      readonly followed: false;
      /** The step it refused, counted from 1, of so many. */
      readonly refused: string;
      readonly before: string[];
      readonly after: string[];
    };

function replay(trace: ItfTrace, subject: Subject = new Lease()): Outcome {
  const [initial, ...steps] = trace.states.map((raw) => modelStateOf(stateOf(raw)));
  if (initial === undefined || steps.length === 0)
    throw new Error("a trace needs an initial state and at least one step");
  const observed = [observe(subject)];
  expect(observed[0]).toEqual(initial.holders.toSorted());
  for (const [index, state] of steps.entries()) {
    const before = observe(subject);
    const accepted = applyStep(subject, state);
    const after = observe(subject);
    if (!accepted)
      return { followed: false, refused: `${index + 1} of ${steps.length}`, before, after };
    expect(after).toEqual(state.holders.toSorted());
    observed.push(after);
  }
  return { followed: true, observed };
}

/** The forbidden step is the last one: the checker stops at the first state that breaks the rule. */
function expectRefusal(trace: ItfTrace, subject?: Subject): void {
  const steps = trace.states.length - 1;
  const outcome = replay(trace, subject);
  expect(outcome).toMatchObject({ followed: false, refused: `${steps} of ${steps}` });
  if (!outcome.followed) expect(outcome.after).toEqual(outcome.before);
}

interface Check {
  readonly id: string;
  readonly kind: "invariant" | "control" | "witness";
}

/** Reads a JSON file and checks the shape the test relies on: a file written by a tool is outside data. */
function readJson<T>(path: string, holds: (value: unknown) => value is T): T {
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!holds(value)) throw new Error(`${path} does not have the expected shape`);
  return value;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isCheck = (value: unknown): value is Check =>
  isRecord(value) &&
  typeof value["id"] === "string" &&
  (value["kind"] === "invariant" || value["kind"] === "control" || value["kind"] === "witness");
const isCheckFile = (value: unknown): value is { checks: Check[] } =>
  isRecord(value) && Array.isArray(value["checks"]) && value["checks"].every(isCheck);
const isTrace = (value: unknown): value is ItfTrace =>
  isRecord(value) &&
  Array.isArray(value["vars"]) &&
  value["vars"].every((name) => typeof name === "string") &&
  Array.isArray(value["states"]) &&
  value["states"].every(isRecord);

const { checks } = readJson(join(PROTOCOL_DIR, "checks.json"), isCheckFile);

function traceOf(check: Check): ItfTrace {
  const path = join(PROTOCOL_DIR, "traces", `${check.id}.itf.json`);
  if (!existsSync(path)) {
    throw new Error(
      `${path} is missing. Run verify-models.ts --save-traces and commit the traces.`,
    );
  }
  return readJson(path, isTrace);
}

const ofKind = (kind: Check["kind"]): Check[] => checks.filter((check) => check.kind === kind);

describe("the implementation against the traces of the model", () => {
  for (const check of ofKind("witness")) {
    test(`follows the allowed behaviour ${check.id} to its goal`, () => {
      const outcome = replay(traceOf(check));
      expect(outcome).toMatchObject({ followed: true });
      const reached = GOALS[check.id];
      if (reached === undefined) throw new Error(`GOALS has no entry for ${check.id}`);
      expect(outcome.followed && reached(outcome.observed)).toBe(true);
    });
  }

  for (const check of ofKind("control")) {
    test(`refuses the forbidden step of ${check.id} and keeps its state`, () => {
      expectRefusal(traceOf(check));
    });
  }

  test("there is at least one trace of each kind", () => {
    expect(ofKind("witness")).not.toEqual([]);
    expect(ofKind("control")).not.toEqual([]);
  });
});

// The guards that no saved trace reaches: a trace of the model holds no refused step.
test("a release by another worker is refused", () => {
  const subject = new Lease();
  subject.acquire("a");
  expect(subject.release("b")).toBe(false);
  expect(subject.holders).toEqual(["a"]);
});

describe("the replay catches a seeded fault", () => {
  /** SUBJECT: says no to a second holder and lets it in all the same. */
  class CorruptingLease implements Subject {
    holders: string[] = [];
    acquire(worker: string): boolean {
      const free = this.holders.length === 0;
      this.holders = [worker];
      return free;
    }
    release(worker: string): boolean {
      const held = this.holders.includes(worker);
      if (held) this.holders = [];
      return held;
    }
  }

  test("a refusal that changes the state", () => {
    const [control] = ofKind("control").map(traceOf);
    if (control === undefined) throw new Error("no control");
    expect(() => expectRefusal(control, new CorruptingLease())).toThrow();
  });

  test.each([0, 1])("a trace with %i states", (count) => {
    const [witness] = ofKind("witness").map(traceOf);
    if (witness === undefined) throw new Error("no witness");
    expect(() => replay({ ...witness, states: witness.states.slice(0, count) })).toThrow("a trace");
  });
});
