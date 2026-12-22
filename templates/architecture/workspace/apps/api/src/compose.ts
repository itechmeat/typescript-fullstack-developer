/**
 * Template: the composition root. The only file that knows which adapter
 * stands behind which port. It is plain code: no container, no decorator,
 * no registry. A missing dependency is a type error.
 *
 * When slice B needs slice A, the function of A is passed into B here.
 *
 * How to adapt: replace the store, open the database here and close it in
 * `close`. Reading: references/architecture/composition.md
 */
import { createApp } from "./app.ts";
import { createMemorySubjectStore, createSubjectUseCases } from "./features/subjects/index.ts";
import type { Config } from "./platform/config.ts";

export function compose(config: Pick<Config, "REQUEST_TIMEOUT_MS">) {
  // SUBJECT: adapters first, then use cases, then the application.
  const store = createMemorySubjectStore(() => crypto.randomUUID());
  const subjects = createSubjectUseCases({ store, now: () => new Date() });

  return {
    app: createApp({ requestTimeoutMs: config.REQUEST_TIMEOUT_MS, subjects }),
    /** Resolves when work that an answer did not wait for has ended, such as a mail. */
    settled: async (): Promise<void> => {},
    /** Releases what was opened above, in the reverse order. */
    close: async (): Promise<void> => {},
  };
}
