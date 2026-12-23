# Observability: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## When this topic applies

It applies to a system that runs somewhere else than in front of you: an API
with Hono on Bun, its background work, and a front end in the browsers of
visitors. It is sized for a small team: a few processes, one log store,
nobody whose only job is monitoring.

The shape of an error (codes, causes, results) belongs to the topic
`typescript`. The error response of the API belongs to `hono`. Which events
of sign-in to record belongs to `auth`. This topic says how all of them get
out of the process and stay harmless.

## Workflow

```text
- [ ] 1. Copy templates/observability/server/src; edit SUBJECT in redact.ts and request-event.ts
- [ ] 2. Merge observed-app.ts into the app; delete logUnexpected from errors.ts of the topic hono
- [ ] 3. Start the process as main.ts does: settings, telemetry, logger, crash handlers, app
      and take the lines of the start block of the topic hono (server.ts) out: they use console
- [ ] 4. Replace console calls; add facts to the event instead of lines
- [ ] 5. Wrap jobs, timers and queue handlers in runJob
- [ ] 6. Run log-scan.ts: exit 0, and no console-call left among its warnings
- [ ] 7. Run the program, send a good, a refused and a failing request, run log-lines-check.ts on its output
- [ ] 8. Copy templates/observability/web/src; wire the reporter before the app renders
- [ ] 9. Keep the source maps of the release; try symbolicate.ts once
- [ ] 10. Set two alarms: failed requests, and a job that did not run
- [ ] 11. Traces and metrics only when the event cannot answer a real question
```

## Vocabulary

| Word | Meaning here |
| --- | --- |
| Event | One JSON line about one finished unit of work |
| Wide | Many fields in one event instead of many events |
| Fact | A field that a handler adds to the event of its request |
| Outcome | `ok`, `refused` (the caller's fault), `failed` (ours), `aborted` (the client left) |
| Request id | The id in `X-Request-Id`, on every line of one request |
| Trace, span | The path of one request through several calls; one timed step of it |
| Cardinality | How many different values an attribute can have |
| Release | The version or commit that runs; on every line |
| Redaction | Replacing a secret in what is about to be printed |
| Port, adapter | The interface the code sees; the one file that knows a vendor |
