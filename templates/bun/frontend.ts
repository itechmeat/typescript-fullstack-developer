/// <reference lib="dom" />
/**
 * Template: the browser entry of templates/bun/index.html.
 *
 * Front-end code reads only `process.env.PUBLIC_*` variables, written
 * literally; Bun inlines them when `[serve.static] env = "PUBLIC_*"` is set
 * and the build passes `--env='PUBLIC_*'`. `import.meta.env` does not work
 * in a Bun front end (references/bun/fullstack.md). A variable that is not
 * set at that moment is not inlined and throws `process is not defined`,
 * also with a `??` default: set every one, if only to an empty value.
 *
 * The reference to the DOM library brings DOM types into every file checked
 * together with this one. When server code needs Bun-only options that the
 * DOM declarations hide, check browser code under its own tsconfig.
 *
 * SUBJECT: replace `render` with the application.
 */

/** The answer of /api/health is outside data: checked, not cast. */
const isHealthy = (body: unknown): boolean =>
  typeof body === "object" && body !== null && "ok" in body && body.ok === true;

async function render(target: HTMLElement): Promise<void> {
  const response = await fetch("/api/health", { signal: AbortSignal.timeout(5000) });
  const health: unknown = await response.json();
  target.textContent = isHealthy(health) ? "Server is up" : "Server reports a problem";
}

const status = document.querySelector<HTMLElement>("#status");
if (status !== null) {
  render(status).catch(() => {
    status.textContent = "Server is not reachable";
  });
}
