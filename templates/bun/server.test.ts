/**
 * Template: the entry block of server.ts, run the way a deploy runs it.
 *
 * It starts `bun server.ts` as a child process on a free port, makes one
 * request, sends the signal and expects exit 0: the handler drained the
 * server. Without the handler Bun dies with 143 (SIGTERM) or 130 (SIGINT).
 * Coverage of the test run cannot see a child process, so bunfig.toml
 * leaves server.ts out of the threshold and this test is its evidence.
 *
 * How to adapt: nothing to edit while the entry is server.ts and the
 * environment has defaults for every variable (templates/bun/env.ts).
 */
import { expect, test } from "bun:test";

/** Reads stdout until the line that names the address, so the test never races the start. */
async function addressOf(stdout: ReadableStream<Uint8Array>): Promise<URL> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stdout) {
    text += decoder.decode(chunk, { stream: true });
    const address = /listening on (\S+)/.exec(text)?.[1];
    if (address !== undefined) return new URL(address);
  }
  throw new Error(`the server ended before it printed its address: ${text}`);
}

test.each(["SIGTERM", "SIGINT"] as const)("%s drains the server and exits 0", async (signal) => {
  const child = Bun.spawn(["bun", "server.ts"], {
    cwd: import.meta.dir,
    env: { ...process.env, PORT: "0" },
    stdout: "pipe",
    stderr: "inherit",
  });
  try {
    const address = await addressOf(child.stdout);
    expect((await fetch(new URL("/api/health", address))).status).toBe(200);
    child.kill(signal);
    expect(await child.exited).toBe(0);
  } finally {
    child.kill("SIGKILL");
  }
});
